// The video transcoder in WebAssembly (tools/video/tenvideo.c): FFmpeg's H.264 and HEVC
// decoders and scaler, and x264. Timestamps here are in microseconds.

export interface TenVideoModule {
	HEAPU8: Uint8Array;
	_malloc(size: number): number;
	_free(pointer: number): void;
	_tv_decoder_open(hevc: number, record: number, recordSize: number): number;
	_tv_decoder_send(decoder: number, data: number, size: number, timestamp: number, duration: number, key: number): number;
	_tv_decoder_receive(decoder: number): number;
	_tv_decoder_close(decoder: number): void;
	_tv_frame_width(decoder: number): number;
	_tv_frame_height(decoder: number): number;
	_tv_frame_timestamp(decoder: number): number;
	_tv_frame_duration(decoder: number): number;
	_tv_frame_primaries(decoder: number): number;
	_tv_frame_transfer(decoder: number): number;
	_tv_frame_matrix(decoder: number): number;
	_tv_picture_open(width: number, height: number): number;
	_tv_picture_scale(picture: number, decoder: number): number;
	_tv_picture_close(picture: number): void;
	_tv_encoder_open(width: number, height: number, frameRate: number, quality: number, maxKbps: number,
		keyInterval: number, preset: number, primaries: number, transfer: number, matrix: number): number;
	_tv_encoder_encode(encoder: number, decoder: number): number;
	_tv_encoder_flush(encoder: number): number;
	_tv_encoder_close(encoder: number): void;
	_tv_encoder_record(encoder: number): number;
	_tv_encoder_record_size(encoder: number): number;
	_tv_packet_data(encoder: number): number;
	_tv_packet_timestamp(encoder: number): number;
	_tv_packet_key(encoder: number): number;
}

// A packet the encoder made, in decode order; timestamp is the presentation time.
export interface TenVideoPacket {
	data: Uint8Array;
	timestamp: number;
	key: boolean;
}

// The colours of the source, as ISO/IEC 23091-2 numbers them (2: unspecified).
export interface FrameColours {
	primaries: number;
	transfer: number;
	matrix: number;
}

export interface EncoderSettings {
	width: number;
	height: number;
	frameRate: number;
	// x264's constant rate factor: lower is better.
	quality: number;
	maxKbps: number;
	// Seconds between key frames at most.
	keyInterval: number;
	// x264's preset: ultrafast ... placebo.
	preset: string;
}

// Memory of the module that grows as packets need it, as one block.
class Buffer {
	pointer = 0;
	capacity = 0;
	private readonly module: TenVideoModule;

	constructor(module: TenVideoModule) {
		this.module = module;
	}

	put(bytes: Uint8Array): number {
		if (bytes.length > this.capacity) {
			this.module._free(this.pointer);
			this.capacity = Math.max(bytes.length, this.capacity * 2, 1 << 16);
			this.pointer = this.module._malloc(this.capacity);
		}
		this.module.HEAPU8.set(bytes, this.pointer);
		return this.pointer;
	}

	free(): void {
		this.module._free(this.pointer);
		this.pointer = 0;
		this.capacity = 0;
	}
}

export class TenVideoDecoder {
	private readonly module: TenVideoModule;
	private readonly handle: number;
	private readonly buffer: Buffer;

	// record: the track's avcC or hvcC.
	constructor(module: TenVideoModule, hevc: boolean, record: Uint8Array) {
		this.module = module;
		this.buffer = new Buffer(module);
		const pointer = record.length > 0 ? this.buffer.put(record) : 0;
		this.handle = module._tv_decoder_open(hevc ? 1 : 0, pointer, record.length);
		if (this.handle === 0)
			throw new Error(`The ${hevc ? 'HEVC' : 'H.264'} decoder couldn't open this video.`);
	}

	get pointer(): number {
		return this.handle;
	}

	// False when the packet is damaged, which the decoder skips.
	send(data: Uint8Array, timestamp: number, duration: number, key: boolean): boolean {
		const pointer = this.buffer.put(data);
		return this.module._tv_decoder_send(this.handle, pointer, data.length, timestamp, duration, key ? 1 : 0) >= 0;
	}

	end(): void {
		this.module._tv_decoder_send(this.handle, 0, 0, 0, 0, 0);
	}

	// Takes the next frame, which the frame* getters then describe. False when none.
	receive(): boolean {
		for (;;) {
			const result = this.module._tv_decoder_receive(this.handle);
			if (result >= 0)
				return result === 1;
			// A damaged frame: the decoder goes on with the next.
		}
	}

	get frameWidth(): number { return this.module._tv_frame_width(this.handle); }
	get frameHeight(): number { return this.module._tv_frame_height(this.handle); }
	get frameTimestamp(): number { return this.module._tv_frame_timestamp(this.handle); }
	get frameDuration(): number { return this.module._tv_frame_duration(this.handle); }
	get frameColours(): FrameColours {
		return {
			primaries: this.module._tv_frame_primaries(this.handle),
			transfer: this.module._tv_frame_transfer(this.handle),
			matrix: this.module._tv_frame_matrix(this.handle),
		};
	}

	close(): void {
		this.module._tv_decoder_close(this.handle);
		this.buffer.free();
	}
}

// The decoder's frames in one size, for an encoder outside.
export class TenVideoPicture {
	private readonly module: TenVideoModule;
	private readonly handle: number;
	private readonly size: number;

	// width and height are even.
	constructor(module: TenVideoModule, width: number, height: number) {
		this.module = module;
		this.size = width * height * 3 / 2;
		this.handle = module._tv_picture_open(width, height);
		if (this.handle === 0)
			throw new Error(`There is no memory for pictures of ${width}x${height}.`);
	}

	// The decoder's frame as I420 without gaps, in the limited range. The next one takes its place.
	scale(decoder: TenVideoDecoder): Uint8Array {
		const data = this.module._tv_picture_scale(this.handle, decoder.pointer);
		if (data === 0)
			throw new Error('A frame could not be scaled.');
		return this.module.HEAPU8.subarray(data, data + this.size);
	}

	close(): void {
		this.module._tv_picture_close(this.handle);
	}
}

export class TenVideoEncoder {
	private readonly module: TenVideoModule;
	private readonly handle: number;
	// The stream's avcC, which the MP4 track needs.
	readonly record: Uint8Array;

	constructor(module: TenVideoModule, settings: EncoderSettings, colours: FrameColours) {
		this.module = module;
		const preset = new TextEncoder().encode(settings.preset + '\0');
		const presetPointer = module._malloc(preset.length);
		module.HEAPU8.set(preset, presetPointer);
		this.handle = module._tv_encoder_open(settings.width, settings.height, settings.frameRate, settings.quality,
			settings.maxKbps, settings.keyInterval, presetPointer, colours.primaries, colours.transfer, colours.matrix);
		module._free(presetPointer);
		if (this.handle === 0)
			throw new Error(`The H.264 encoder couldn't open for ${settings.width}x${settings.height}.`);

		const record = module._tv_encoder_record(this.handle);
		this.record = module.HEAPU8.slice(record, record + module._tv_encoder_record_size(this.handle));
	}

	// The codec string of the stream, as MP4 tracks and browsers name it.
	get codec(): string {
		const hex = (value: number) => value.toString(16).padStart(2, '0');
		return `avc1.${hex(this.record[1])}${hex(this.record[2])}${hex(this.record[3])}`;
	}

	// Scales and encodes the decoder's frame; a packet once the encoder gives one.
	encode(decoder: TenVideoDecoder): TenVideoPacket | null {
		return this.packet(this.module._tv_encoder_encode(this.handle, decoder.pointer));
	}

	// The packets the encoder still holds, one a call; null once all are out.
	flush(): TenVideoPacket | null {
		return this.packet(this.module._tv_encoder_flush(this.handle));
	}

	private packet(size: number): TenVideoPacket | null {
		if (size < 0)
			throw new Error('The H.264 encoder failed.');
		if (size === 0)
			return null;

		const data = this.module._tv_packet_data(this.handle);
		return {
			data: this.module.HEAPU8.slice(data, data + size),
			timestamp: this.module._tv_packet_timestamp(this.handle),
			key: this.module._tv_packet_key(this.handle) !== 0,
		};
	}

	close(): void {
		this.module._tv_encoder_close(this.handle);
	}
}
