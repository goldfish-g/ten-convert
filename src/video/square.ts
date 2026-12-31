// Gives the pixels of an MP4's H.264 video the shape of a square, without encoding it again.
//
// The file says their shape in up to three places: the size the track is shown at (tkhd), the
// pasp box, and the VUI of the SPS in the avcC record. The numbers there are written over, so
// the file keeps its length and everything else in it its place.

interface Box {
	type: string;
	// Where what it holds starts, after its header, and where the box ends.
	body: number;
	end: number;
}

function typeAt(view: DataView, at: number): string {
	return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}

function* boxesIn(view: DataView, from: number, to: number): Generator<Box> {
	while (from + 8 <= to) {
		let size = view.getUint32(from);
		let header = 8;
		if (size === 1 && from + 16 <= to) {
			size = Number(view.getBigUint64(from + 8));
			header = 16;
		} else if (size === 0) {
			size = to - from;
		}
		if (size < header || from + size > to)
			return;
		yield { type: typeAt(view, from + 4), body: from + header, end: from + size };
		from += size;
	}
}

function boxAt(view: DataView, within: Box, ...path: string[]): Box | null {
	let box = within;
	for (const type of path) {
		const next = [...boxesIn(view, box.body, box.end)].find(child => child.type === type);
		if (next === undefined)
			return null;
		box = next;
	}
	return box;
}

// Where the moov box is in the file, and its bytes, read past the media data.
async function readMovie(file: Blob): Promise<{ start: number; bytes: Uint8Array<ArrayBuffer> } | null> {
	for (let at = 0; at + 8 <= file.size;) {
		const head = new DataView(await file.slice(at, at + 16).arrayBuffer());
		let size = head.getUint32(0);
		if (size === 1 && head.byteLength === 16)
			size = Number(head.getBigUint64(8));
		else if (size === 0)
			size = file.size - at;
		if (size < 8)
			return null;
		if (typeAt(head, 4) === 'moov')
			return { start: at, bytes: new Uint8Array(await file.slice(at, at + size).arrayBuffer()) };
		at += size;
	}
	return null;
}

// Where each bit of a NAL unit is, as byte * 8 + bit: the bytes put in so that nothing in it
// looks like a start code (the 3 of 0 0 3) aren't part of what it says.
function bitPlaces(bytes: Uint8Array): number[] {
	const places: number[] = [];
	let zeros = 0;
	for (let at = 0; at < bytes.length; at++) {
		if (zeros >= 2 && bytes[at] === 3) {
			zeros = 0;
			continue;
		}
		zeros = bytes[at] === 0 ? zeros + 1 : 0;
		for (let bit = 0; bit < 8; bit++)
			places.push(at * 8 + bit);
	}
	return places;
}

class Bits {
	at = 0;
	private readonly bytes: Uint8Array;
	private readonly places: number[];

	constructor(bytes: Uint8Array, places: number[]) {
		this.bytes = bytes;
		this.places = places;
	}

	read(count: number): number {
		let value = 0;
		for (; count > 0; count--) {
			if (this.at >= this.places.length)
				throw new Error('The SPS is cut short.');
			const place = this.places[this.at++];
			value = value * 2 + ((this.bytes[place >> 3] >> (7 - (place & 7))) & 1);
		}
		return value;
	}

	// ue(v) and se(v) of ISO/IEC 14496-10, 9.1.
	unsigned(): number {
		let zeros = 0;
		while (this.read(1) === 0)
			zeros++;
		return 2 ** zeros - 1 + this.read(zeros);
	}

	signed(): number {
		const value = this.unsigned();
		return value % 2 === 1 ? (value + 1) / 2 : -value / 2;
	}

	write(at: number, count: number, value: number): void {
		for (let i = 0; i < count; i++) {
			const place = this.places[at + i];
			const mask = 1 << (7 - (place & 7));
			if ((value >> (count - 1 - i)) & 1)
				this.bytes[place >> 3] |= mask;
			else
				this.bytes[place >> 3] &= ~mask;
		}
	}
}

const PROFILES_WITH_CHROMA = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);
const SHAPE_SQUARE = 1;
const SHAPE_IN_NUMBERS = 255;
// Written for both numbers: equal, and without a zero byte, which could make a start code.
const EQUAL = 0x0101;

// Reads up to the shape of the pixels (aspect_ratio_idc). False when the SPS doesn't say it.
function findShape(bits: Bits): boolean {
	bits.read(8); // The NAL unit's header
	const profile = bits.read(8);
	bits.read(16); // Constraints and level
	bits.unsigned(); // Its number
	if (PROFILES_WITH_CHROMA.has(profile)) {
		const chroma = bits.unsigned();
		if (chroma === 3)
			bits.read(1);
		bits.unsigned(); // Bits of luma and of chroma
		bits.unsigned();
		bits.read(1);
		if (bits.read(1) === 1) {
			for (let list = 0; list < (chroma === 3 ? 12 : 8); list++) {
				if (bits.read(1) === 0)
					continue;
				let last = 8;
				let next = 8;
				for (let i = 0; i < (list < 6 ? 16 : 64); i++) {
					if (next !== 0)
						next = (last + bits.signed() + 256) % 256;
					last = next === 0 ? last : next;
				}
			}
		}
	}
	bits.unsigned(); // Bits of the frame number
	const order = bits.unsigned();
	if (order === 0) {
		bits.unsigned();
	} else if (order === 1) {
		bits.read(1);
		bits.signed();
		bits.signed();
		for (let count = bits.unsigned(); count > 0; count--)
			bits.signed();
	}
	bits.unsigned(); // Reference frames
	bits.read(1);
	bits.unsigned(); // Width and height
	bits.unsigned();
	if (bits.read(1) === 0)
		bits.read(1);
	bits.read(1);
	if (bits.read(1) === 1) { // Cropping
		for (let i = 0; i < 4; i++)
			bits.unsigned();
	}
	return bits.read(1) === 1 && bits.read(1) === 1;
}

const hasStartCode = (bytes: Uint8Array) =>
	bytes.some((byte, at) => at >= 2 && byte <= 2 && bytes[at - 1] === 0 && bytes[at - 2] === 0);

// Makes an SPS (its NAL unit) say square pixels, where it says a shape. False when that can't be
// done without moving anything.
export function squareSps(sps: Uint8Array): boolean {
	const places = bitPlaces(sps);
	const bits = new Bits(sps, places);
	try {
		if (!findShape(bits))
			return true;
		const at = bits.at;
		if (bits.read(8) === SHAPE_IN_NUMBERS) {
			bits.read(32);
			bits.write(at + 8, 16, EQUAL);
			bits.write(at + 24, 16, EQUAL);
		} else {
			bits.write(at, 8, SHAPE_SQUARE);
		}
	} catch {
		return false;
	}
	const now = bitPlaces(sps);
	return !hasStartCode(sps) && now.length === places.length && now.every((place, i) => place === places[i]);
}

// The file with square pixels, or null when it isn't laid out as expected.
export async function squarePixels(file: Blob): Promise<Blob | null> {
	const movie = await readMovie(file);
	if (movie === null)
		return null;
	const { start, bytes } = movie;
	const view = new DataView(bytes.buffer);
	const [moov] = boxesIn(view, 0, bytes.length);

	let found = false;
	for (const track of boxesIn(view, moov.body, moov.end)) {
		if (track.type !== 'trak')
			continue;
		const header = boxAt(view, track, 'tkhd');
		const table = boxAt(view, track, 'mdia', 'minf', 'stbl', 'stsd');
		if (header === null || table === null)
			continue;
		// After the version and the count.
		for (const entry of boxesIn(view, table.body + 8, table.end)) {
			if (entry.type !== 'avc1' && entry.type !== 'avc3')
				continue;
			// The size it is stored at, which becomes the size shown (whole numbers and 16 bits of fraction).
			view.setUint32(header.end - 8, view.getUint16(entry.body + 24) * 65536);
			view.setUint32(header.end - 4, view.getUint16(entry.body + 26) * 65536);
			for (const box of boxesIn(view, entry.body + 78, entry.end)) {
				if (box.type === 'pasp') {
					view.setUint32(box.body, 1);
					view.setUint32(box.body + 4, 1);
				} else if (box.type === 'avcC') {
					let at = box.body + 6;
					for (let count = bytes[box.body + 5] & 31; count > 0; count--) {
						const length = view.getUint16(at);
						if (at + 2 + length > box.end || !squareSps(bytes.subarray(at + 2, at + 2 + length)))
							return null;
						at += 2 + length;
					}
					found = true;
				}
			}
		}
	}
	return found ? new Blob([file.slice(0, start), bytes, file.slice(start + bytes.length)], { type: 'video/mp4' }) : null;
}
