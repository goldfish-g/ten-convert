// The normal maps of levels made for TombEngine 1.0, filled in as later Tomb Editors make them.
//
// All textures of the rooms share one picture, and their normal maps another laid out like it.
// Where a texture has no normal map, Tomb Editor for 1.0 left that picture empty (0, 0, 0, 0);
// since 1.1 it holds the flat normal there (128, 128, 255, 255). 1.0 read normal maps for
// moving lights only, so little of it showed. The engine now also reads them for ambient
// occlusion (1.4), which takes an empty place's normal to lie along the surface, half of what
// is around it to be inside the wall, and darkens all of it: rooms came out half as bright.

import { ByteReader, ByteWriter, LevelDataError } from './bytes.ts';

const CUBE_COUNT_MAX = 1024 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FLAT_NORMAL = [128, 128, 255, 255];
const PIXEL_SIZE = 4;

interface Png {
	width: number;
	height: number;
	// The chunks before the pixels' and after them, as they are.
	before: Uint8Array;
	after: Uint8Array;
	pixels: Uint8Array<ArrayBuffer>[];
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
	for (let k = 0; k < 8; k++)
		n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
	return n;
});

function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of data)
		crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

// A PNG of 8 bits a channel with alpha, not interlaced (what Tomb Editor writes); null for others.
function openPng(file: Uint8Array): Png | null {
	if (file.length < 33 || PNG_SIGNATURE.some((byte, i) => file[i] !== byte))
		return null;
	const view = new DataView(file.buffer, file.byteOffset, file.length);
	const [depth, colorType, , , interlace] = file.subarray(24, 29);
	if (depth !== 8 || colorType !== 6 || interlace !== 0)
		return null;

	const pixels: Uint8Array<ArrayBuffer>[] = [];
	let first = 0;
	let last = 0;
	for (let at = 8; at + 12 <= file.length;) {
		const end = at + 12 + view.getUint32(at);
		if (end > file.length)
			return null;
		if (String.fromCharCode(...file.subarray(at + 4, at + 8)) === 'IDAT') {
			first ||= at;
			last = end;
			pixels.push(file.slice(at + 8, end - 4));
		}
		at = end;
	}
	if (pixels.length === 0)
		return null;
	return { width: view.getUint32(16), height: view.getUint32(20), before: file.subarray(0, first), after: file.subarray(last), pixels };
}

// What a filter (PNG's 0 to 4) takes a byte to be from those to its left, above and above left.
function predicted(filter: number, left: number, above: number, aboveLeft: number): number {
	switch (filter) {
		case 0: return 0;
		case 1: return left;
		case 2: return above;
		case 3: return (left + above) >> 1;
		case 4: {
			const estimate = left + above - aboveLeft;
			const [toLeft, toAbove, toAboveLeft] = [Math.abs(estimate - left), Math.abs(estimate - above), Math.abs(estimate - aboveLeft)];
			return toLeft <= toAbove && toLeft <= toAboveLeft ? left : toAbove <= toAboveLeft ? above : aboveLeft;
		}
		default: throw new LevelDataError(`A normal map has filter ${filter}.`);
	}
}

// The rows of a picture, each with its filter, one at a time: whole ones take 64 MB and more.
async function* readRows(png: Png): AsyncGenerator<{ filter: number, row: Uint8Array }> {
	const line = new Uint8Array(1 + png.width * PIXEL_SIZE);
	let above = new Uint8Array(png.width * PIXEL_SIZE);
	let filled = 0;
	const stream = new Blob(png.pixels).stream().pipeThrough(new DecompressionStream('deflate'));
	for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
		for (let at = 0; at < chunk.length;) {
			const part = chunk.subarray(at, at + line.length - filled);
			line.set(part, filled);
			filled += part.length;
			at += part.length;
			if (filled < line.length)
				continue;

			const row = line.slice(1);
			for (let i = 0; i < row.length; i++)
				row[i] += predicted(line[0], i < PIXEL_SIZE ? 0 : row[i - PIXEL_SIZE], above[i], i < PIXEL_SIZE ? 0 : above[i - PIXEL_SIZE]);
			yield { filter: line[0], row };
			above = row;
			filled = 0;
		}
	}
}

function isEmpty(row: Uint8Array, at: number): boolean {
	return (row[at] | row[at + 1] | row[at + 2] | row[at + 3]) === 0;
}

async function hasEmptyPixels(png: Png): Promise<boolean> {
	for await (const { row } of readRows(png)) {
		for (let at = 0; at < row.length; at += PIXEL_SIZE) {
			if (isEmpty(row, at))
				return true;
		}
	}
	return false;
}

// The rows with their empty pixels filled, filtered as they were.
async function* fillRows(png: Png): AsyncGenerator<Uint8Array<ArrayBuffer>> {
	let above = new Uint8Array(png.width * PIXEL_SIZE);
	for await (const { filter, row } of readRows(png)) {
		const filled = row.slice();
		for (let at = 0; at < filled.length; at += PIXEL_SIZE) {
			if (isEmpty(filled, at))
				filled.set(FLAT_NORMAL, at);
		}

		const line = new Uint8Array(1 + filled.length);
		line[0] = filter;
		for (let i = 0; i < filled.length; i++)
			line[1 + i] = filled[i] - predicted(filter, i < PIXEL_SIZE ? 0 : filled[i - PIXEL_SIZE], above[i], i < PIXEL_SIZE ? 0 : above[i - PIXEL_SIZE]);
		yield line;
		above = filled;
	}
}

// A normal map with its empty places flat; null when it has none, or isn't a PNG Tomb Editor writes.
async function fillNormalMap(file: Uint8Array): Promise<Uint8Array | null> {
	const png = openPng(file);
	if (png === null || !(await hasEmptyPixels(png)))
		return null;

	const lines = fillRows(png);
	const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
		async pull(controller) {
			const next = await lines.next();
			if (next.done)
				controller.close();
			else
				controller.enqueue(next.value);
		},
	});
	const packed = new Uint8Array(await new Response(source.pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

	const out = new Uint8Array(png.before.length + 12 + packed.length + png.after.length);
	const view = new DataView(out.buffer);
	const at = png.before.length;
	out.set(png.before);
	view.setUint32(at, packed.length);
	out.set([0x49, 0x44, 0x41, 0x54], at + 4); // IDAT.
	out.set(packed, at + 8);
	view.setUint32(at + 8 + packed.length, crc32(out.subarray(at + 4, at + 8 + packed.length)));
	out.set(png.after, at + 12 + packed.length);
	return out;
}

// The first block of a level of 1.5 or earlier (textures of rooms, moveables, statics and
// animated textures, then the rest) with its normal maps filled in, and how many needed it.
export async function fillNormalMaps(data: Uint8Array): Promise<{ data: Uint8Array, filled: number }> {
	const r = new ByteReader(data);
	const w = new ByteWriter(data.length + 4096);
	let mark = 0;
	let filled = 0;
	for (let list = 0; list < 4; list++) {
		const textureCount = r.count();
		for (let i = 0; i < textureCount; i++) {
			r.skip(8); // Width, height.
			r.skip(r.count(CUBE_COUNT_MAX)); // Color map.
			if (r.uint8() === 0)
				continue;
			const start = r.position;
			const map = await fillNormalMap(r.slice(r.count(CUBE_COUNT_MAX)));
			if (map === null)
				continue;
			w.bytes(data.subarray(mark, start));
			w.int32(map.length);
			w.bytes(map);
			mark = r.position;
			filled++;
		}
	}
	if (filled === 0)
		return { data, filled };
	w.bytes(data.subarray(mark));
	return { data: w.result(), filled };
}
