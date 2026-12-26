// A level file's container: a 16-byte header ("TEN", the version it was made for, two
// hashes), then compressed blocks. From TombEngine 1.11 on, a block is its uncompressed
// and compressed sizes (int64 each), then its chunk count and chunks, each its sizes
// (uint32 each) and an LZ4 block; in 1.10, its sizes (int32 each) and one LZ4 block.
// Levels of 1.10 and later have three blocks: textures and sounds, then rooms and objects,
// then what a level starts with (items, cameras, event sets...).
// Up to TombEngine 1.5 the header was 12 bytes (no level hash), followed by the sizes (int32
// each) of one zlib stream holding everything (from-1.5.ts).

import { LevelDataError } from './bytes.ts';
import { compressBlock, decompressBlock } from './lz4.ts';

export const HEADER_SIZE = 16;

// Chunks written: LZ4 compresses each on its own.
const CHUNK_SIZE = 4 << 20;

export type LevelVersion = [number, number, number, number];

export interface Block {
	// Where it starts in the file (its sizes), and its size there, sizes included.
	offset: number;
	size: number;
	uncompressedSize: number;
	// Its sizes' bytes: 16 in chunks (1.11 on), 8 as one LZ4 block (1.10) or zlib stream (1.6 - 1.9).
	sizesSize: 16 | 8;
	zlib: boolean;
}

export interface LevelContainer {
	header: Uint8Array;
	version: LevelVersion;
	blocks: Block[];
	// Up to 1.5: its one block is all the level, after a 12-byte header.
	single: boolean;
}

async function readBytes(file: Blob, start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
	return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

// The blocks of a level, if their sizes chain from the header to the end of the file.
async function chainBlocks(file: Blob, sizesSize: 16 | 8, zlibVersion: boolean): Promise<Block[] | null> {
	const blocks: Block[] = [];
	let offset = HEADER_SIZE;
	while (offset < file.size) {
		const sizes = new DataView((await readBytes(file, offset, offset + sizesSize)).buffer);
		if (sizes.byteLength < sizesSize)
			return null;
		const uncompressedSize = sizesSize === 16 ? Number(sizes.getBigInt64(0, true)) : sizes.getInt32(0, true);
		const compressedSize = sizesSize === 16 ? Number(sizes.getBigInt64(8, true)) : sizes.getInt32(4, true);
		if (uncompressedSize <= 0 || compressedSize <= 0 || offset + sizesSize + compressedSize > file.size)
			return null;
		// Levels of 1.9 and earlier hold zlib streams, which start with their compression method
		// (8) and a header check (an LZ4 block's first bytes may pass that, so the version decides).
		const start = sizesSize === 8 && zlibVersion ? await readBytes(file, offset + 8, offset + 10) : new Uint8Array(0);
		const zlib = start.length === 2 && (start[0] & 0x0f) === 8 && ((start[0] << 8) | start[1]) % 31 === 0;
		if (sizesSize === 8 && zlibVersion && !zlib)
			return null;
		blocks.push({ offset, size: sizesSize + compressedSize, uncompressedSize, sizesSize, zlib });
		offset += sizesSize + compressedSize;
	}
	return blocks;
}

// The one zlib stream of a level of 1.5 or earlier, if its sizes fit the file.
async function singleBlock(file: Blob): Promise<Block | null> {
	const OLD_HEADER_SIZE = 12;
	const bytes = await readBytes(file, OLD_HEADER_SIZE, OLD_HEADER_SIZE + 10);
	if (bytes.length < 10)
		return null;
	const view = new DataView(bytes.buffer);
	const uncompressedSize = view.getInt32(0, true);
	const compressedSize = view.getInt32(4, true);
	const zlib = (bytes[8] & 0x0f) === 8 && ((bytes[8] << 8) | bytes[9]) % 31 === 0;
	if (uncompressedSize <= 0 || compressedSize <= 0 || OLD_HEADER_SIZE + 8 + compressedSize !== file.size || !zlib)
		return null;
	return { offset: OLD_HEADER_SIZE, size: 8 + compressedSize, uncompressedSize, sizesSize: 8, zlib: true };
}

// Bytes a level starts with that kindFromHead looks at: its header, and the sizes and first bytes
// of its first block.
export const HEAD_SIZE = 64;

// What openContainer would find, from a level's first bytes and its size: the three blocks of 1.6
// and later, or the one of 1.5 and earlier. Null where they don't tell. Only the first of the
// blocks is seen, so whether the others fit shows when the level is read.
export function kindFromHead(head: Uint8Array, fileSize: number): 'blocks' | 'single' | null {
	if (head.length < HEAD_SIZE || head[0] !== 0x54 || head[1] !== 0x45 || head[2] !== 0x4e)
		return null;
	const view = new DataView(head.buffer, head.byteOffset, head.length);
	const isZlib = (at: number) => (head[at] & 0x0f) === 8 && ((head[at] << 8) | head[at + 1]) % 31 === 0;

	// The one block ends where the file does.
	if (view.getInt32(12, true) > 0 && view.getInt32(16, true) > 0 && 12 + 8 + view.getInt32(16, true) === fileSize && isZlib(20))
		return 'single';

	const fits = (sizesSize: number, uncompressed: number, compressed: number) =>
		uncompressed > 0 && compressed > 0 && HEADER_SIZE + sizesSize + compressed < fileSize;
	if (fits(16, Number(view.getBigInt64(16, true)), Number(view.getBigInt64(24, true))))
		return 'blocks';
	const zlibVersion = head[4] === 1 && head[5] <= 9;
	if (fits(8, view.getInt32(16, true), view.getInt32(20, true)) && (!zlibVersion || isZlib(24)))
		return 'blocks';
	return null;
}

// Reads the header and finds the blocks of a level, by their layout rather than the version
// the header gives (some levels say 1.11 in a 1.10 container, some 1.6 in a 1.5 one).
export async function openContainer(file: Blob): Promise<LevelContainer> {
	const header = await readBytes(file, 0, HEADER_SIZE);
	if (header.length < HEADER_SIZE || header[0] !== 0x54 || header[1] !== 0x45 || header[2] !== 0x4e)
		throw new LevelDataError('This is not a TombEngine level.');
	const version: LevelVersion = [header[4], header[5], header[6], header[7]];

	const zlibVersion = version[0] === 1 && version[1] <= 9;
	const blocks = (await chainBlocks(file, 16, zlibVersion)) ?? (await chainBlocks(file, 8, zlibVersion));
	if (blocks !== null)
		return { header, version, blocks, single: false };

	const single = await singleBlock(file);
	if (single === null)
		throw new LevelDataError("The level's blocks don't fit the file: its layout is none TombEngine had.");
	return { header, version, blocks: [single], single: true };
}

export async function readBlock(file: Blob, block: Block): Promise<Uint8Array> {
	const data = await readBytes(file, block.offset + block.sizesSize, block.offset + block.size);
	const view = new DataView(data.buffer);
	const output = new Uint8Array(block.uncompressedSize);

	if (block.zlib) {
		const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
		let written = 0;
		for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
			if (written + chunk.length > output.length)
				throw new LevelDataError('A block of the level holds more than its size says.');
			output.set(chunk, written);
			written += chunk.length;
		}
		if (written !== output.length)
			throw new LevelDataError("A block of the level holds less than its size says.");
		return output;
	}
	if (block.sizesSize === 8) {
		if (decompressBlock(data, output) !== output.length)
			throw new LevelDataError("A block of the level holds less than its size says.");
		return output;
	}

	const chunkCount = view.getUint32(0, true);
	let at = 4;
	let written = 0;
	for (let i = 0; i < chunkCount; i++) {
		const uncompressed = view.getUint32(at, true);
		const compressed = view.getUint32(at + 4, true);
		at += 8;
		if (at + compressed > data.length || written + uncompressed > output.length)
			throw new LevelDataError('A chunk of the level runs past its block.');
		const made = decompressBlock(data.subarray(at, at + compressed), output.subarray(written, written + uncompressed));
		if (made !== uncompressed)
			throw new LevelDataError('A chunk of the level is damaged.');
		at += compressed;
		written += uncompressed;
	}
	if (written !== output.length)
		throw new LevelDataError("A block of the level holds less than its size says.");
	return output;
}

// A block as a level file holds it, sizes first.
export function writeBlock(data: Uint8Array): Uint8Array<ArrayBuffer> {
	const chunks: Uint8Array[] = [];
	for (let start = 0; start < data.length; start += CHUNK_SIZE)
		chunks.push(compressBlock(data.subarray(start, Math.min(start + CHUNK_SIZE, data.length))));

	const compressedSize = 4 + chunks.reduce((sum, chunk) => sum + 8 + chunk.length, 0);
	const block = new Uint8Array(16 + compressedSize);
	const view = new DataView(block.buffer);
	view.setBigInt64(0, BigInt(data.length), true);
	view.setBigInt64(8, BigInt(compressedSize), true);
	view.setUint32(16, chunks.length, true);

	let at = 20;
	for (let i = 0; i < chunks.length; i++) {
		const uncompressed = Math.min(CHUNK_SIZE, data.length - i * CHUNK_SIZE);
		view.setUint32(at, uncompressed, true);
		view.setUint32(at + 4, chunks[i].length, true);
		block.set(chunks[i], at + 8);
		at += 8 + chunks[i].length;
	}
	return block;
}

// A block as it is, in the layout of 1.11 and later: copied, or, from a 1.10 container, its
// LZ4 block made the one chunk of the block (not decompressed).
export function copyBlock(file: Blob, block: Block): Blob {
	if (block.zlib)
		throw new LevelDataError('A zlib block must be compressed again to be copied.');
	const data = file.slice(block.offset + block.sizesSize, block.offset + block.size);
	if (block.sizesSize === 16)
		return file.slice(block.offset, block.offset + block.size);

	const sizes = new Uint8Array(16 + 12);
	const view = new DataView(sizes.buffer);
	view.setBigInt64(0, BigInt(block.uncompressedSize), true);
	view.setBigInt64(8, BigInt(4 + 8 + data.size), true);
	view.setUint32(16, 1, true);
	view.setUint32(20, block.uncompressedSize, true);
	view.setUint32(24, data.size, true);
	return new Blob([sizes, data]);
}
