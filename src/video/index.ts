// A game's videos, made playable in every browser. Games ship 1080p, 1440p and even 8K videos,
// some in HEVC, which many browsers can't play, and some in Matroska, which Safari can't.
//
// A video stays as its author sent it where it can: H.264 of at most 1920x1080 (or 1080x1920)
// in MP4 as it is, in another container with its packets put into MP4, nothing decoded. The
// browser has to show each of these once (VideoOptions.shows). So has HEVC, which some play.
// Any other video is decoded, scaled to 720p and encoded again as H.264, its sound copied.
//
// Some videos ask for their pixels to be stretched (1280x720 stored, 1920x720 shown). The
// Windows engine doesn't: VLC hands it the frames as stored, without the shape of their pixels
// (vout_display_New and vmem.c). Browsers do, so such a file is made to say that its pixels
// are square (square.ts).

import {
	ALL_FORMATS, BlobSource, canEncodeVideo, Conversion, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink,
	EncodedVideoPacketSource, Input, Mp4OutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource,
	type InputAudioTrack, type InputVideoTrack, type StreamTargetChunk,
} from 'mediabunny';
import { squarePixels } from './square.ts';
import { TenVideoDecoder, TenVideoEncoder, TenVideoPicture, type FrameColours, type TenVideoModule, type TenVideoPacket } from './tenvideo.ts';

// The largest size a video is kept in, and the largest it is encoded in.
const KEPT = { long: 1920, short: 1080 };
const ENCODED = { long: 1280, short: 720 };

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

// What is done with a video: nothing, its marks set to square pixels, its packets put into MP4,
// or all of it encoded again.
export type VideoAction = 'keep' | 'square' | 'remux' | 'transcode' | 'unsupported';

export interface VideoPlan {
	action: VideoAction;
	// Why, for the notes; also the source as found.
	reason: string;
	// width and height: as browsers show it (pixels made square), before rotation; coded: as stored.
	source: {
		container: string; codec: string; width: number; height: number; coded: [number, number]; rotation: InputVideoTrack['rotation'];
		frameRate: number; duration: number; bitrate: number;
	};
	// The size it has in the package, square pixels, before rotation.
	width: number;
	height: number;
	// Only some browsers play it (HEVC): it is encoded again unless this one shows it.
	unsure?: true;
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

const within = (limit: { long: number; short: number }, width: number, height: number) =>
	Math.max(width, height) <= limit.long && Math.min(width, height) <= limit.short;

// The size a video is encoded in: its own when it fits, else the largest that does.
export function targetSize(width: number, height: number): [number, number] {
	const scale = Math.min(1, ENCODED.long / Math.max(width, height), ENCODED.short / Math.min(width, height));
	return [even(width * scale), even(height * scale)];
}

// The plan to encode a video again that would otherwise be kept.
export function encoded(plan: VideoPlan, reason: string): VideoPlan {
	const [width, height] = targetSize(plan.width, plan.height);
	return { action: 'transcode', reason, source: plan.source, width, height };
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
		container: format.name, codec: 'none', width: 0, height: 0, coded: [0, 0], rotation: 0, frameRate: 0, duration: 0, bitrate: 0,
	};
	const plan = (action: VideoAction, reason: string, width = 0, height = 0): VideoPlan =>
		({ action, reason, source, width, height });
	if (video === null)
		return plan('unsupported', 'it has no video track');

	// The size before rotation, as the frames are coded and scaled.
	const rotated = video.rotation % 180 !== 0;
	source.codec = video.codec ?? 'unknown';
	source.rotation = video.rotation;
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
	const [width, height] = stretched ? source.coded : [source.width, source.height];
	const encode = (reason: string) => encoded(plan('transcode', reason, width, height), reason);
	const size = `${source.coded[0]}x${source.coded[1]}`;
	if (video.codec === 'avc') {
		const profile = avcProfile(await video.getCodecParameterString());
		if (profile === null || !PLAYABLE_AVC_PROFILES.has(profile))
			return encode(`H.264 profile ${profile ?? 'unknown'}`);
	}
	if (!within(KEPT, ...source.coded))
		return encode(video.codec === 'hevc' ? `HEVC, ${size}` : size);

	const inMp4 = format.name === 'MP4' || format.name === 'mp4';
	if (stretched) {
		// Only the marks of H.264 in MP4 are known.
		const reason = `${size} stretched to ${source.width}x${source.height}`;
		return inMp4 && video.codec === 'avc' ? plan('square', reason, width, height) : encode(reason);
	}
	const kept = inMp4 ? plan('keep', `${video.codec === 'hevc' ? 'HEVC' : 'H.264'} in MP4 within 1080p`, width, height)
		: plan('remux', format.name, width, height);
	return video.codec === 'hevc' ? { ...kept, unsure: true } : kept;
}

export function openVideo(blob: Blob): Input {
	return new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
}

// The bitrate an encoded video is estimated at until it is encoded: at most, as Chromium's own
// encoder makes 4.2 Mbit/s of 1440p with 60 frames a second.
const ESTIMATED_BITRATE = 4_500_000;

// The size an encoded video is estimated at, from its length in seconds and the size it was sent in.
export const encodedSize = (duration: number, sent: number) => Math.min(sent, Math.round(duration * ESTIMATED_BITRATE / 8));

// The size a video has in the package at most, told from its first bytes alone where they say that
// it is encoded again: for those who tell what a game takes without having all of it.
export async function sizeFromHead(head: Blob, size: number): Promise<number> {
	let input: ReturnType<typeof openVideo> | undefined;
	try {
		input = openVideo(head);
		const video = await input.getPrimaryVideoTrack();
		const duration = await input.getDurationFromMetadata();
		return video !== null && duration !== null && !within(KEPT, video.codedWidth, video.codedHeight) ? encodedSize(duration, size) : size;
	} catch {
		return size;
	} finally {
		input?.dispose();
	}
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
	// Whether the browser shows this video, at this size as shown (shows.ts, in the page). Without
	// it H.264 is taken to be shown, and HEVC not.
	shows?(video: Blob, width: number, height: number): Promise<boolean>;
	// Share of the video done, 0..1.
	onProgress?(fraction: number): void;
}

const bytes = (source: AllowSharedBufferSource | undefined): Uint8Array =>
	source === undefined ? new Uint8Array(0)
		: source instanceof Uint8Array ? source
			: ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
				: new Uint8Array(source);

interface OpenVideo {
	input: Input;
	video: InputVideoTrack;
	audio: InputAudioTrack | null;
}

const newOutput = (builder: BlobBuilder) =>
	new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(builder.writable) });

// Whether a packet of sound holds nothing but zeros, as some recorders write at the end. It is no
// sound: AAC ends each packet, and MP3 begins it, with bits that are set. Most players pass it
// over, but Chromium stops the video there, which then doesn't repeat either.
const isEmpty = (packet: EncodedPacket) => packet.data.every(byte => byte === 0);

async function hasEmptySound({ audio }: OpenVideo): Promise<boolean> {
	if (audio !== null) {
		for await (const packet of new EncodedPacketSink(audio).packets()) {
			if (isEmpty(packet))
				return true;
		}
	}
	return false;
}

// Adds the sound to the output alongside the video: packets up to a time at each call, as
// MP4 interleaves them. Empty ones are left out.
class AudioCopy {
	private readonly track: InputAudioTrack | null;
	private readonly source: EncodedAudioPacketSource | null = null;
	private readonly packets: AsyncGenerator<EncodedPacket> | null = null;
	private next: EncodedPacket | null = null;
	private done: boolean;
	private first = true;

	constructor(track: InputAudioTrack | null) {
		this.track = track;
		this.done = track === null;
		if (track === null)
			return;

		this.source = new EncodedAudioPacketSource(track.codec!);
		this.packets = new EncodedPacketSink(track).packets();
	}

	addTo(output: Output): void {
		if (this.source !== null)
			output.addAudioTrack(this.source);
	}

	async until(time: number): Promise<void> {
		while (!this.done) {
			if (this.next === null) {
				const result = await this.packets!.next();
				if (result.done) {
					this.done = true;
					break;
				}
				if (isEmpty(result.value))
					continue;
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
async function remux({ video, audio }: OpenVideo, onProgress: (time: number) => void): Promise<Blob> {
	const builder = new BlobBuilder();
	const output = newOutput(builder);
	const videoSource = new EncodedVideoPacketSource(video.codec!);
	output.addVideoTrack(videoSource, { rotation: video.rotation });
	const sound = new AudioCopy(audio);
	sound.addTo(output);
	await output.start();

	const config = (await video.getDecoderConfig())!;
	let first = true;
	for await (const packet of new EncodedPacketSink(video).packets()) {
		await videoSource.add(packet, first ? { decoderConfig: config } : undefined);
		first = false;
		await sound.until(packet.timestamp);
		onProgress(packet.timestamp);
	}
	await sound.until(Infinity);
	await output.finalize();
	return builder.finish();
}

const frameRateOf = ({ source: { frameRate } }: VideoPlan) => frameRate > 0 && Number.isFinite(frameRate) ? frameRate : 30;

// What the browser's encoder is given: codec, bitrate and seconds between key frames.
const browserEncoding = (plan: VideoPlan) => ({
	codec: 'avc' as const,
	bitrate: Math.round(Math.min(plan.width * plan.height * BROWSER_BITS_PER_PIXEL * 30 * Math.sqrt(frameRateOf(plan) / 30),
		Math.max(plan.source.bitrate * BROWSER_SHARE_OF_SOURCE, BROWSER_MIN_BITRATE))),
	keyFrameInterval: KEY_INTERVAL,
});

// Scales the frame the decoder holds, encodes it and adds it to the output. Times are in
// microseconds, and frames come in the order they are shown.
interface FrameEncoder {
	add(timestamp: number, duration: number): Promise<void>;
	// Adds what the encoder still holds.
	finish(): Promise<void>;
	close(): void;
}

// x264 in WebAssembly.
class OwnEncoder implements FrameEncoder {
	private readonly source = new EncodedVideoPacketSource('avc');
	private readonly module: TenVideoModule;
	private readonly plan: VideoPlan;
	private readonly decoder: TenVideoDecoder;
	private readonly sound: AudioCopy;
	private encoder: TenVideoEncoder | null = null;
	// Durations of the frames by timestamp, for the packets that carry them.
	private readonly durations = new Map<number, number>();
	private latest = 0;
	private first = true;

	constructor(module: TenVideoModule, plan: VideoPlan, decoder: TenVideoDecoder, output: Output, sound: AudioCopy) {
		this.module = module;
		this.plan = plan;
		this.decoder = decoder;
		this.sound = sound;
		output.addVideoTrack(this.source, { rotation: plan.source.rotation, frameRate: plan.source.frameRate || undefined });
	}

	async add(timestamp: number, duration: number): Promise<void> {
		if (this.encoder === null) {
			const { width, height } = this.plan;
			const frameRate = frameRateOf(this.plan);
			this.encoder = new TenVideoEncoder(this.module, {
				width, height, frameRate, quality: QUALITY, keyInterval: KEY_INTERVAL, preset: PRESET,
				maxKbps: Math.round(width * height * PEAK_BITS_PER_PIXEL * 30 * Math.sqrt(frameRate / 30) / 1000),
			}, this.decoder.frameColours);
		}
		this.durations.set(timestamp, duration);
		const packet = this.encoder.encode(this.decoder);
		if (packet !== null)
			await this.write(packet);
	}

	async finish(): Promise<void> {
		for (let packet = this.encoder!.flush(); packet !== null; packet = this.encoder!.flush())
			await this.write(packet);
	}

	close(): void {
		this.encoder?.close();
	}

	private async write({ data, timestamp, key }: TenVideoPacket): Promise<void> {
		const duration = this.durations.get(timestamp) ?? 1e6 / frameRateOf(this.plan);
		this.durations.delete(timestamp);
		const packet = new EncodedPacket(data, key ? 'key' : 'delta', timestamp / 1e6, duration / 1e6);
		await this.source.add(packet, this.first ? {
			decoderConfig: {
				codec: this.encoder!.codec, codedWidth: this.plan.width, codedHeight: this.plan.height, description: this.encoder!.record,
			},
		} : undefined);
		this.first = false;
		this.latest = Math.max(this.latest, timestamp / 1e6);
		await this.sound.until(this.latest);
	}
}

// Colours as WebCodecs names them, by their numbers in ISO/IEC 23091-2. Others are left out.
const PRIMARIES: Record<number, string> = { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020', 12: 'smpte432' };
const TRANSFERS: Record<number, string> = { 1: 'bt709', 6: 'smpte170m', 13: 'iec61966-2-1', 16: 'pq', 18: 'hlg' };
const MATRICES: Record<number, string> = { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020-ncl' };

const colourSpaceOf = ({ primaries, transfer, matrix }: FrameColours) => ({
	primaries: PRIMARIES[primaries], transfer: TRANSFERS[transfer], matrix: MATRICES[matrix], fullRange: false,
}) as VideoColorSpaceInit;

// The browser's encoder.
class BrowserEncoder implements FrameEncoder {
	private readonly source: VideoSampleSource;
	private readonly picture: TenVideoPicture;
	private readonly plan: VideoPlan;
	private readonly decoder: TenVideoDecoder;
	private readonly sound: AudioCopy;

	constructor(module: TenVideoModule, plan: VideoPlan, decoder: TenVideoDecoder, output: Output, sound: AudioCopy) {
		this.source = new VideoSampleSource(browserEncoding(plan));
		this.picture = new TenVideoPicture(module, plan.width, plan.height);
		this.plan = plan;
		this.decoder = decoder;
		this.sound = sound;
		output.addVideoTrack(this.source, { rotation: plan.source.rotation, frameRate: plan.source.frameRate || undefined });
	}

	async add(timestamp: number, duration: number): Promise<void> {
		const sample = new VideoSample(this.picture.scale(this.decoder), {
			format: 'I420', codedWidth: this.plan.width, codedHeight: this.plan.height,
			timestamp: timestamp / 1e6, duration: duration / 1e6, colorSpace: colourSpaceOf(this.decoder.frameColours),
		});
		try {
			await this.source.add(sample);
		} finally {
			sample.close();
		}
		await this.sound.until(timestamp / 1e6);
	}

	// Finishing the output does it.
	async finish(): Promise<void> {}

	close(): void {
		this.picture.close();
	}
}

// Decodes the video in WebAssembly, and encodes it there or with the browser's encoder; the
// sound is copied.
async function transcodeInWasm(module: TenVideoModule, Encoder: typeof OwnEncoder | typeof BrowserEncoder, plan: VideoPlan,
	{ video, audio }: OpenVideo, onProgress: (time: number) => void): Promise<Blob> {
	const builder = new BlobBuilder();
	const output = newOutput(builder);
	const config = (await video.getDecoderConfig())!;
	const decoder = new TenVideoDecoder(module, video.codec === 'hevc', bytes(config.description));
	let encoder: FrameEncoder | null = null;
	try {
		// The video's track first, as in the source.
		const sound = new AudioCopy(audio);
		encoder = new Encoder(module, plan, decoder, output, sound);
		sound.addTo(output);
		await output.start();

		let frames = 0;
		const takeFrames = async () => {
			while (decoder.receive()) {
				const timestamp = decoder.frameTimestamp;
				if (!Number.isFinite(timestamp))
					continue;
				const duration = decoder.frameDuration;
				await encoder!.add(timestamp, duration > 0 ? duration : 1e6 / frameRateOf(plan));
				frames++;
				onProgress(timestamp / 1e6);
			}
		};
		for await (const packet of new EncodedPacketSink(video).packets()) {
			decoder.send(packet.data, Math.round(packet.timestamp * 1e6), Math.round(packet.duration * 1e6), packet.type === 'key');
			await takeFrames();
		}
		decoder.end();
		await takeFrames();
		if (frames === 0)
			throw new Error('No frame of the video could be decoded.');
		await encoder.finish();
		await sound.until(Infinity);
		await output.finalize();
		return builder.finish();
	} catch (error) {
		// Ends the browser's encoder too.
		await output.cancel().catch(() => {});
		throw error;
	} finally {
		decoder.close();
		encoder?.close();
	}
}

// Decodes, scales and encodes the video with the browser's own codecs; the sound is copied.
// Null when the browser can't decode or encode it.
async function transcodeInBrowser(plan: VideoPlan, { input, video }: OpenVideo, onProgress: (fraction: number) => void): Promise<Blob | null> {
	if (typeof VideoDecoder === 'undefined')
		return null;

	// Conversion sizes videos as shown, after rotation.
	const rotated = video.rotation % 180 !== 0;
	const builder = new BlobBuilder();
	const conversion = await Conversion.init({
		input, output: newOutput(builder), tracks: 'primary', showWarnings: false,
		video: {
			...browserEncoding(plan), width: rotated ? plan.height : plan.width, height: rotated ? plan.width : plan.height,
			fit: 'fill', forceTranscode: true,
		},
	});
	if (!conversion.isValid || conversion.discardedTracks.some(discarded => discarded.track.type === 'video'))
		return null;

	conversion.onProgress = onProgress;
	await conversion.execute();
	const made = await builder.finish();
	// It copies the sound as it is.
	return withOpen(made, async open => await hasEmptySound(open) ? remux(open, () => {}) : made);
}

export interface ConvertedVideo {
	blob: Blob;
	// What made it: nothing encoded, the browser's codecs, its encoder behind the decoder in
	// WebAssembly, or WebAssembly alone.
	by: 'copy' | 'browser' | 'browser encoder' | 'webassembly';
	// Why the browser did less than it could have.
	browserFailure?: string;
}

async function withOpen<T>(blob: Blob, use: (video: OpenVideo) => Promise<T>): Promise<T> {
	const input = openVideo(blob);
	try {
		return await use({ input, video: (await input.getPrimaryVideoTrack())!, audio: await input.getPrimaryAudioTrack() });
	} finally {
		input.dispose();
	}
}

// The video as a plan other than to encode it keeps it. Null when its marks can't be set.
export async function keptVideo(blob: Blob, plan: VideoPlan, onTime: (time: number) => void = () => {}): Promise<Blob | null> {
	switch (plan.action) {
		case 'keep':
			return blob;
		case 'square':
			return squarePixels(blob);
		case 'remux':
			return withOpen(blob, open => remux(open, onTime));
		default:
			throw new Error(`A video to ${plan.action} isn't kept.`);
	}
}

// Whether the browser shows a video kept by this plan.
export async function isShown(kept: Blob, { width, height, source, unsure }: VideoPlan, { shows }: Pick<VideoOptions, 'shows'>): Promise<boolean> {
	if (shows === undefined)
		return unsure !== true;
	return source.rotation % 180 === 0 ? shows(kept, width, height) : shows(kept, height, width);
}

// The video made playable as the plan says (not for 'unsupported'). One that would be kept but
// that the browser doesn't show is encoded again.
export async function convertVideo(blob: Blob, plan: VideoPlan, options: VideoOptions): Promise<ConvertedVideo> {
	const { duration } = plan.source;
	const onTime = (time: number) => options.onProgress?.(duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0);
	if (plan.action !== 'transcode') {
		const kept = await keptVideo(blob, plan, onTime);
		if (kept !== null && await isShown(kept, plan, options))
			return { blob: kept, by: 'copy' };
		plan = encoded(plan, 'not shown by this browser');
	}

	const failures: string[] = [];
	if ((options.webCodecs ?? true) && typeof VideoEncoder !== 'undefined') {
		// The browser's codecs may fail on the way (a size its hardware doesn't take, say): the next
		// way does it again from the start.
		try {
			const result = await withOpen(blob, open => transcodeInBrowser(plan, open, fraction => options.onProgress?.(fraction)));
			if (result !== null)
				return { blob: result, by: 'browser' };
			failures.push('its codecs: not supported');
		} catch (error) {
			failures.push(`its codecs: ${error}`);
		}
		try {
			const { codec, bitrate } = browserEncoding(plan);
			if (await canEncodeVideo(codec, { width: plan.width, height: plan.height, bitrate })) {
				const module = await options.tenVideo();
				const result = await withOpen(blob, open => transcodeInWasm(module, BrowserEncoder, plan, open, onTime));
				return { blob: result, by: 'browser encoder', browserFailure: failures.join('; ') };
			}
			failures.push('its encoder: not supported');
		} catch (error) {
			failures.push(`its encoder: ${error}`);
		}
	} else if (options.webCodecs ?? true) {
		failures.push('no WebCodecs');
	}

	const module = await options.tenVideo();
	const result = await withOpen(blob, open => transcodeInWasm(module, OwnEncoder, plan, open, onTime));
	return { blob: result, by: 'webassembly', browserFailure: failures.join('; ') || undefined };
}
