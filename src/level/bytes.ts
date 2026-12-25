// Reading and writing a level's data as TombEngine does: little-endian, counts as int32,
// strings as an unsigned LEB128 byte count and their bytes (kept as bytes, as names may be
// in any encoding and are only copied).

// The largest count the engine accepts where it reads one (ReadCount's default).
const COUNT_MAX = 1024 * 1024;

export class LevelDataError extends Error {}

export class ByteReader {
	readonly bytes: Uint8Array;
	readonly view: DataView;
	position = 0;

	constructor(bytes: Uint8Array) {
		this.bytes = bytes;
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	get remaining(): number {
		return this.bytes.length - this.position;
	}

	private need(byteCount: number): number {
		const at = this.position;
		if (byteCount < 0 || at + byteCount > this.bytes.length)
			throw new LevelDataError(`The level's data ends early (${byteCount} bytes wanted at ${at} of ${this.bytes.length}).`);
		this.position = at + byteCount;
		return at;
	}

	uint8(): number { return this.view.getUint8(this.need(1)); }
	int16(): number { return this.view.getInt16(this.need(2), true); }
	uint16(): number { return this.view.getUint16(this.need(2), true); }
	int32(): number { return this.view.getInt32(this.need(4), true); }
	uint32(): number { return this.view.getUint32(this.need(4), true); }
	float(): number { return this.view.getFloat32(this.need(4), true); }

	// A count as ReadCount reads it: an int32 from 0 to max.
	count(max = COUNT_MAX): number {
		const at = this.position;
		const value = this.int32();
		if (value < 0 || value > max)
			throw new LevelDataError(`A count of ${value} at ${at} is out of range: the level's layout isn't the one expected.`);
		return value;
	}

	vector(size: number): number[] {
		const values = new Array<number>(size);
		for (let i = 0; i < size; i++)
			values[i] = this.float();
		return values;
	}

	skip(byteCount: number): void {
		this.need(byteCount);
	}

	slice(byteCount: number): Uint8Array {
		const at = this.need(byteCount);
		return this.bytes.subarray(at, at + byteCount);
	}

	leb128(): number {
		let result = 0;
		let scale = 1;
		for (;;) {
			const byte = this.uint8();
			result += (byte & 0x7f) * scale;
			if ((byte & 0x80) === 0)
				return result;
			scale *= 128;
		}
	}

	// A string's bytes, length prefix not included.
	string(): Uint8Array {
		return this.slice(this.leb128());
	}

	skipString(): void {
		this.skip(this.leb128());
	}
}

// Bytes written one value after another, into a buffer that grows.
export class ByteWriter {
	private buffer: Uint8Array;
	private view: DataView;
	length = 0;

	constructor(capacity = 1 << 16) {
		this.buffer = new Uint8Array(capacity);
		this.view = new DataView(this.buffer.buffer);
	}

	private reserve(byteCount: number): number {
		const at = this.length;
		const needed = at + byteCount;
		if (needed > this.buffer.length) {
			let capacity = this.buffer.length * 2;
			while (capacity < needed)
				capacity *= 2;
			const grown = new Uint8Array(capacity);
			grown.set(this.buffer.subarray(0, at));
			this.buffer = grown;
			this.view = new DataView(grown.buffer);
		}
		this.length = needed;
		return at;
	}

	// reserve() may replace the buffer, so it runs before the buffer is used.
	uint8(value: number): void { const at = this.reserve(1); this.view.setUint8(at, value); }
	int16(value: number): void { const at = this.reserve(2); this.view.setInt16(at, value, true); }
	int32(value: number): void { const at = this.reserve(4); this.view.setInt32(at, value, true); }
	uint32(value: number): void { const at = this.reserve(4); this.view.setUint32(at, value, true); }
	float(value: number): void { const at = this.reserve(4); this.view.setFloat32(at, value, true); }

	// Changes a value written before.
	setInt32(at: number, value: number): void { this.view.setInt32(at, value, true); }

	vector(values: ArrayLike<number>): void {
		for (let i = 0; i < values.length; i++)
			this.float(values[i]);
	}

	bytes(values: Uint8Array): void {
		const at = this.reserve(values.length);
		this.buffer.set(values, at);
	}

	leb128(value: number): void {
		do {
			let byte = value % 128;
			value = Math.floor(value / 128);
			if (value > 0)
				byte |= 0x80;
			this.uint8(byte);
		} while (value > 0);
	}

	string(value: Uint8Array | string): void {
		const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
		this.leb128(bytes.length);
		this.bytes(bytes);
	}

	// What was written (a view of the buffer, valid until the next write).
	result(): Uint8Array {
		return this.buffer.subarray(0, this.length);
	}
}
