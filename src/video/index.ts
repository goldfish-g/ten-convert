// A game's videos, made playable in every browser: H.264 in MP4, at most 1280x720 (or
// 720x1280), the sound copied as it is. Games ship 1080p, 1440p and even 8K videos, some
// in HEVC, which most browsers can't play, and some in Matroska, which Safari can't.
//
// A video already H.264 of that size in MP4 is kept as it is, one in another container is
// rewritten as MP4 without decoding it, and any other is decoded, scaled and encoded again.
//
// Some videos ask for their pixels to be stretched (1280x720 stored, 1920x720 shown). The
// Windows engine doesn't: VLC hands it the frames as stored, without the shape of their pixels
// (vout_display_New and vmem.c). Browsers do, so these are encoded again with square pixels,
// at the size stored.

import {
	ALL_FORMATS, BlobSource, Conversion, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource,
	Input, Mp4OutputFormat, Output, StreamTarget,
	type InputAudioTrack, type InputVideoTrack, type StreamTargetChunk,
} from 'mediabunny';
import { TenVideoDecoder, TenVideoEncoder, type TenVideoModule } from './tenvideo.ts';

// The largest size videos keep: 720p.
export const MAX_LONG_SIDE = 1280;
export const MAX_SHORT_SIDE = 720;

// Encoder settings: x264's quality factor and preset, the peak bitrate per pixel and frame
// (at 30 frames a second; higher rates get less per frame), seconds between key frames.
const QUALITY = 23;
const PRESET = 'veryfast';
const PEAK_BITS_PER_PIXEL = 0.12;
const KEY_INTERVAL = 5;

// Bitrate per pixel and frame (at 30 frames a second) when the browser encodes: hardware
// encoders target a bitrate rather than a quality. A video smaller than the source would be
// doesn't need more than most of the source's bitrate, which already did at a larger size.
const BROWSER_BITS_PER_PIXEL = 0.07;
const BROWSER_SHARE_OF_SOURCE = 0.8;
const BROWSER_MIN_BITRATE = 600_000;

// Sound codecs MP4 carries that every browser plays.
const PLAYABLE_AUDIO = new Set(['aac', 'mp3']);
// H.264 profiles every browser plays: Baseline, Main, Extended, High (8 bits, 4:2:0).
const PLAYABLE_AVC_PROFILES = new Set([66, 77, 88, 100]);

export type VideoAction = 'keep' | 'remux' | 'transcode' | 'unsupported';

export interface VideoPlan {
	action: VideoAction;
	// Why, for the notes; also the source as found.
	reason: string;
	// width and height: as browsers show it (pixels made square), before rotation; coded: as stored.
	source: {
		container: string; codec: string; width: number; height: number; coded: [number, number];
		frameRate: number; duration: number; bitrate: number;
	};
	// The size encoded, square pixels, before rotation (transcode only).
	width: number;
	height: number;
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

const fits = (width: number, height: number) =>
	Math.max(width, height) <= MAX_LONG_SIDE && Math.min(width, height) <= MAX_SHORT_SIDE;

// The size a video is scaled to: its own when it fits, else the largest that does.
export function targetSize(width: number, height: number): [number, number] {
	const long = Math.max(width, height);
	const short = Math.min(width, height);
	const scale = Math.min(1, MAX_LONG_SIDE / long, MAX_SHORT_SIDE / short);
	return scale === 1 ? [even(width), even(height)] : [even(width * scale), even(height * scale)];
}

function avcProfile(codecString: string | null): number | null {
	const match = codecString?.match(/^avc[13]\.([0-9a-f]{2})/i);
	return match ? parseInt(match[1], 16) : null;
}

// What a video needs, from its container's metadata (the packets aren't read).
export async function planVideo(input: Input, fileSize: number): Promise<VideoPlan> {
	const format = await input.getFormat();
	const video = await input.getPrimaryVideoTrack();
	const audio = await input.getPrimaryAudioTrack();
	const source: VideoPlan['source'] = {
		container: format.name, codec: 'none', width: 0, height: 0, coded: [0, 0], frameRate: 0, duration: 0, bitrate: 0,
	};
	const plan = (action: VideoAction, reason: string, width = 0, height = 0): VideoPlan =>
		({ action, reason, source, width, height });
	if (video === null)
		return plan('unsupported', 'it has no video track');

	// The size before rotation, as the frames are coded and scaled.
	const rotated = video.rotation % 180 !== 0;
	source.codec = video.codec ?? 'unknown';
	source.width = rotated ? video.displayHeight : video.displayWidth;
	source.height = rotated ? video.displayWidth : video.displayHeight;
	source.coded = [video.codedWidth, video.codedHeight];
	source.frameRate = (await video.computePacketStats(120)).averagePacketRate;
	source.duration = await input.computeDuration();
	source.bitrate = source.duration > 0 ? fileSize * 8 / source.duration : 0;

	if (audio !== null && !PLAYABLE_AUDIO.has(audio.codec ?? ''))
		return plan('unsupported', `its sound is ${audio.codec ?? 'of an unknown codec'}`);
	if (video.codec !== 'avc' && video.codec !== 'hevc')
		return plan('unsupported', `its video is ${video.codec ?? 'of an unknown codec'}`);

	// A pixel more or less is rounding, or a video cut a little off square.
	const stretched = Math.abs(source.width - source.coded[0]) > 1 || Math.abs(source.height - source.coded[1]) > 1;
	const [width, height] = stretched ? targetSize(source.coded[0], source.coded[1]) : targetSize(source.width, source.height);
	const profile = avcProfile(await video.getCodecParameterString());
	if (video.codec === 'hevc')
		return plan('transcode', 'HEVC', width, height);
	if (profile === null || !PLAYABLE_AVC_PROFILES.has(profile))
		return plan('transcode', `H.264 profile ${profile ?? 'unknown'}`, width, height);
	if (!fits(...source.coded))
		return plan('transcode', `${source.coded[0]}x${source.coded[1]}`, width, height);
	if (stretched)
		return plan('transcode', `${source.coded[0]}x${source.coded[1]} stretched to ${source.width}x${source.height}`, width, height);
	if (!(format.name === 'MP4' || format.name === 'mp4'))
		return plan('remux', format.name, width, height);
	return plan('keep', 'H.264 in MP4 within 720p', width, height);
}

export function openVideo(blob: Blob): Input {
	return new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
}

// Writes made by the MP4 writer, as a Blob: appended in parts, earlier bytes replaced where
// the writer goes back (the size of the media data, at the end). Large parts stay Blobs,
// which browsers may keep on disk.
class BlobBuilder {
	private blob = new Blob([]);
	private pending: Uint8Array[] = [];
	private pendingSize = 0;

	readonly writable = new WritableStream<StreamTargetChunk>({ write: chunk => this.write(chunk.data, chunk.position) });

	private get size(): number {
		return this.blob.size + this.pendingSize;
	}

	private commit(): void {
		if (this.pending.length === 0)
			return;
		this.blob = new Blob([this.blob, ...this.pending as BlobPart[]]);
		this.pending = [];
		this.pendingSize = 0;
	}

	private write(data: Uint8Array, position: number): void {
		const copy = data.slice();
		if (position === this.size) {
			this.pending.push(copy);
			this.pendingSize += copy.length;
			if (this.pendingSize >= 8 << 20)
				this.commit();
			return;
		}
		this.commit();
		const gap = Math.max(0, position - this.blob.size);
		this.blob = new Blob([
			this.blob.slice(0, Math.min(position, this.blob.size)), new Uint8Array(gap) as BlobPart, copy as BlobPart,
			this.blob.slice(position + copy.length),
		]);
	}

	finish(): Blob {
		this.commit();
		return this.blob;
	}
}

export interface VideoOptions {
	// Whether the browser's own codecs (WebCodecs) may convert videos they can, which is far
	// faster: phones encode in hardware. Default true.
	webCodecs?: boolean;
	// The WebAssembly transcoder, loaded only when a video needs it.
	tenVideo(): Promise<TenVideoModule>;
	// Share of the video done, 0..1.
	onProgress?(fraction: number): void;
}

const bytes = (source: AllowSharedBufferSource | undefined): Uint8Array =>
	source === undefined ? new Uint8Array(0)
		: source instanceof Uint8Array ? source
			: ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
				: new Uint8Array(source);

// Adds the sound to the output alongside the video: packets up to a time at each call, as
// MP4 interleaves them.
class AudioCopy {
	private readonly track: InputAudioTrack | null;
	private readonly source: EncodedAudioPacketSource | null = null;
	private readonly packets: AsyncGenerator<EncodedPacket> | null = null;
	private next: EncodedPacket | null = null;
	private done: boolean;
	private first = true;

	constructor(output: Output, track: InputAudioTrack | null) {
		this.track = track;
		this.done = track === null;
		if (track === null)
			return;

		this.source = new EncodedAudioPacketSource(track.codec!);
		output.addAudioTrack(this.source);
		this.packets = new EncodedPacketSink(track).packets();
	}

	async until(time: number): Promise<void> {
		while (!this.done) {
			if (this.next === null) {
				const result = await this.packets!.next();
				if (result.done) {
					this.done = true;
					break;
				}
				this.next = result.value;
			}
			if (this.next.timestamp > time)
				break;
			if (this.first) {
				await this.source!.add(this.next, { decoderConfig: (await this.track!.getDecoderConfig())! });
				this.first = false;
			} else {
				await this.source!.add(this.next);
			}
			this.next = null;
		}
	}
}

// Rewrites the video's packets into MP4, decoding nothing.
async function remux(input: Input, video: InputVideoTrack, audio: InputAudioTrack | null, onProgress: (time: number) => void): Promise<Blob> {
	const builder = new BlobBuilder();
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(builder.writable) });
	const videoSource = new EncodedVideoPacketSource(video.codec!);
	output.addVideoTrack(videoSource, { rotation: video.rotation });
	const audioCopy = new AudioCopy(output, audio);
	await output.start();

	const config = (await video.getDecoderConfig())!;
	let first = true;
	for await (const packet of new EncodedPacketSink(video).packets()) {
		await videoSource.add(packet, first ? { decoderConfig: config } : undefined);
		first = false;
		await audioCopy.until(packet.timestamp);
		onProgress(packet.timestamp);
	}
	await audioCopy.until(Infinity);
	await output.finalize();
	return builder.finish();
}

// Decodes, scales and encodes the video in WebAssembly; the sound is copied.
async function transcodeInWasm(module: TenVideoModule, plan: VideoPlan, input: Input, video: InputVideoTrack,
	audio: InputAudioTrack | null, onProgress: (time: number) => void): Promise<Blob> {
	const builder = new BlobBuilder();
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(builder.writable) });
	const videoSource = new EncodedVideoPacketSource('avc');
	output.addVideoTrack(videoSource, { rotation: video.rotation, frameRate: plan.source.frameRate || undefined });
	const audioCopy = new AudioCopy(output, audio);
	await output.start();

	const config = (await video.getDecoderConfig())!;
	const decoder = new TenVideoDecoder(module, video.codec === 'hevc', bytes(config.description));
	let encoder: TenVideoEncoder | null = null;
	const frameRate = plan.source.frameRate > 0 && Number.isFinite(plan.source.frameRate) ? plan.source.frameRate : 30;
	const pixels = plan.width * plan.height;
	const maxKbps = Math.round(pixels * PEAK_BITS_PER_PIXEL * 30 * Math.sqrt(frameRate / 30) / 1000);

	// Durations of the frames by timestamp (microseconds), for the packets that carry them.
	const durations = new Map<number, number>();
	let latest = 0;
	let first = true;
	const add = async (packet: { data: Uint8Array; timestamp: number; key: boolean }) => {
		const duration = durations.get(packet.timestamp) ?? 1e6 / frameRate;
		durations.delete(packet.timestamp);
		const encoded = new EncodedPacket(packet.data, packet.key ? 'key' : 'delta', packet.timestamp / 1e6, duration / 1e6);
		if (first) {
			await videoSource.add(encoded, {
				decoderConfig: { codec: encoder!.codec, codedWidth: plan.width, codedHeight: plan.height, description: encoder!.record },
			});
			first = false;
		} else {
			await videoSource.add(encoded);
		}
		latest = Math.max(latest, packet.timestamp / 1e6);
		await audioCopy.until(latest);
	};
	const takeFrames = async () => {
		while (decoder.receive()) {
			const timestamp = decoder.frameTimestamp;
			if (!Number.isFinite(timestamp))
				continue;
			if (encoder === null) {
				encoder = new TenVideoEncoder(module, {
					width: plan.width, height: plan.height, frameRate, quality: QUALITY, maxKbps,
					keyInterval: KEY_INTERVAL, preset: PRESET,
				}, decoder.frameColours);
			}
			const duration = decoder.frameDuration;
			durations.set(timestamp, duration > 0 ? duration : 1e6 / frameRate);
			const packet = encoder.encode(decoder);
			if (packet !== null)
				await add(packet);
			onProgress(timestamp / 1e6);
		}
	};

	try {
		for await (const packet of new EncodedPacketSink(video).packets()) {
			decoder.send(packet.data, Math.round(packet.timestamp * 1e6), Math.round(packet.duration * 1e6), packet.type === 'key');
			await takeFrames();
		}
		decoder.end();
		await takeFrames();
		if (encoder === null)
			throw new Error('No frame of the video could be decoded.');
		for (let packet = (encoder as TenVideoEncoder).flush(); packet !== null; packet = (encoder as TenVideoEncoder).flush())
			await add(packet);
	} finally {
		decoder.close();
		(encoder as TenVideoEncoder | null)?.close();
	}
	await audioCopy.until(Infinity);
	await output.finalize();
	return builder.finish();
}

// Decodes, scales and encodes the video with the browser's own codecs; the sound is copied.
// Null when the browser can't decode or encode it.
async function transcodeInBrowser(plan: VideoPlan, input: Input, video: InputVideoTrack,
	onProgress: (fraction: number) => void): Promise<Blob | null> {
	if (typeof VideoDecoder === 'undefined' || typeof VideoEncoder === 'undefined')
		return null;

	const frameRate = plan.source.frameRate > 0 && Number.isFinite(plan.source.frameRate) ? plan.source.frameRate : 30;
	const bitrate = Math.round(Math.min(plan.width * plan.height * BROWSER_BITS_PER_PIXEL * 30 * Math.sqrt(frameRate / 30),
		Math.max(plan.source.bitrate * BROWSER_SHARE_OF_SOURCE, BROWSER_MIN_BITRATE)));
	// Conversion sizes videos as shown, after rotation.
	const rotated = video.rotation % 180 !== 0;
	const builder = new BlobBuilder();
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(builder.writable) });
	const conversion = await Conversion.init({
		input, output, tracks: 'primary', showWarnings: false,
		video: {
			width: rotated ? plan.height : plan.width, height: rotated ? plan.width : plan.height, fit: 'fill',
			codec: 'avc', bitrate, keyFrameInterval: KEY_INTERVAL, forceTranscode: true,
		},
	});
	if (!conversion.isValid || conversion.discardedTracks.some(discarded => discarded.track.type === 'video'))
		return null;

	conversion.onProgress = onProgress;
	await conversion.execute();
	return builder.finish();
}

export interface ConvertedVideo {
	blob: Blob;
	// What made it: packets copied, the browser's codecs or WebAssembly.
	by: 'copy' | 'browser' | 'webassembly';
	// Why the browser's codecs didn't, when WebAssembly did.
	browserFailure?: string;
}

// The video made playable as the plan says (not for 'keep' or 'unsupported').
export async function convertVideo(blob: Blob, plan: VideoPlan, options: VideoOptions): Promise<ConvertedVideo> {
	const duration = plan.source.duration;
	const onTime = (time: number) => options.onProgress?.(duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0);
	const open = async () => {
		const input = openVideo(blob);
		return { input, video: (await input.getPrimaryVideoTrack())!, audio: await input.getPrimaryAudioTrack() };
	};

	if (plan.action === 'remux') {
		const { input, video, audio } = await open();
		try {
			return { blob: await remux(input, video, audio, onTime), by: 'copy' };
		} finally {
			input.dispose();
		}
	}
	if (plan.action !== 'transcode')
		throw new Error(`A video to ${plan.action} isn't converted.`);

	let browserFailure: string | undefined;
	if (options.webCodecs ?? true) {
		const { input, video } = await open();
		try {
			const result = await transcodeInBrowser(plan, input, video, fraction => options.onProgress?.(fraction));
			if (result !== null)
				return { blob: result, by: 'browser' };
			browserFailure = typeof VideoEncoder === 'undefined' ? 'no WebCodecs' : 'not supported';
		} catch (error) {
			browserFailure = String(error);
			// The browser's codecs failed on the way (a size its hardware doesn't take, say):
			// WebAssembly does it again from the start.
		} finally {
			input.dispose();
		}
	}

	const { input, video, audio } = await open();
	try {
		const result = await transcodeInWasm(await options.tenVideo(), plan, input, video, audio, onTime);
		return { blob: result, by: 'webassembly', browserFailure };
	} finally {
		input.dispose();
	}
}
