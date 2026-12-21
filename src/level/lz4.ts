// LZ4 blocks, as TombEngine's levels hold their data in since 1.10: decompression, and a
// greedy compressor (one hash table, as LZ4's fast mode) writing blocks any LZ4 reads.

import { LevelDataError } from './bytes.ts';

const MIN_MATCH = 4;
const LAST_LITERALS = 5; // A block ends with at least this many literals,
const MATCH_FIND_LIMIT = 12; // and no match starts this close to its end.
const MAX_OFFSET = 65535;
const HASH_BITS = 16;

// Decompresses a block into output (sized to the block's uncompressed size), returning
// the bytes written.
export function decompressBlock(input: Uint8Array, output: Uint8Array): number {
	let ip = 0;
	let op = 0;
	while (ip < input.length) {
		const token = input[ip++];

		let literals = token >>> 4;
		if (literals === 15) {
			let byte;
			do {
				byte = input[ip++];
				literals += byte;
			} while (byte === 255);
		}
		if (ip + literals > input.length || op + literals > output.length)
			throw new LevelDataError('An LZ4 block of the level is damaged.');
		output.set(input.subarray(ip, ip + literals), op);
		ip += literals;
		op += literals;
		if (ip >= input.length)
			break; // The last sequence has literals only.

		const offset = input[ip] | (input[ip + 1] << 8);
		ip += 2;
		let length = token & 15;
		if (length === 15) {
			let byte;
			do {
				byte = input[ip++];
				length += byte;
			} while (byte === 255);
		}
		length += MIN_MATCH;

		let from = op - offset;
		if (offset === 0 || from < 0 || op + length > output.length)
			throw new LevelDataError('An LZ4 block of the level is damaged.');
		if (offset >= length) {
			output.copyWithin(op, from, from + length);
			op += length;
		} else {
			// Overlapping: the match repeats bytes it is writing.
			for (let i = 0; i < length; i++)
				output[op++] = output[from++];
		}
	}
	return op;
}

function writeLength(output: Uint8Array, op: number, length: number): number {
	while (length >= 255) {
		output[op++] = 255;
		length -= 255;
	}
	output[op++] = length;
	return op;
}

// Largest compressed size of a block of this many bytes.
export function compressBound(size: number): number {
	return size + Math.floor(size / 255) + 16;
}

const hashTable = new Int32Array(1 << HASH_BITS);

// Compresses a block (input up to a few megabytes) into an LZ4 block.
export function compressBlock(input: Uint8Array): Uint8Array {
	const output = new Uint8Array(compressBound(input.length));
	const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
	const length = input.length;
	hashTable.fill(-1);

	let anchor = 0;
	let op = 0;
	let ip = 0;
	let misses = 0;
	const matchLimit = length - MATCH_FIND_LIMIT;
	const matchEndLimit = length - LAST_LITERALS;

	while (ip < matchLimit) {
		const sequence = view.getUint32(ip, true);
		const hash = Math.imul(sequence, 2654435761) >>> (32 - HASH_BITS);
		const candidate = hashTable[hash];
		hashTable[hash] = ip;

		if (candidate < 0 || ip - candidate > MAX_OFFSET || view.getUint32(candidate, true) !== sequence) {
			// Skip faster through data that doesn't compress, as LZ4 does.
			ip += 1 + (misses++ >> 6);
			continue;
		}
		misses = 0;

		let matchLength = MIN_MATCH;
		while (ip + matchLength < matchEndLimit && input[candidate + matchLength] === input[ip + matchLength])
			matchLength++;

		// Sequence: token, literal length, literals, offset, match length.
		const literals = ip - anchor;
		const tokenAt = op++;
		let token = 0;
		if (literals >= 15) {
			token = 15 << 4;
			op = writeLength(output, op, literals - 15);
		} else {
			token = literals << 4;
		}
		output.set(input.subarray(anchor, ip), op);
		op += literals;

		const offset = ip - candidate;
		output[op++] = offset & 255;
		output[op++] = offset >>> 8;

		const extra = matchLength - MIN_MATCH;
		if (extra >= 15) {
			token |= 15;
			op = writeLength(output, op, extra - 15);
		} else {
			token |= extra;
		}
		output[tokenAt] = token;

		ip += matchLength;
		anchor = ip;
	}

	// The last literals.
	const literals = length - anchor;
	if (literals >= 15) {
		output[op++] = 15 << 4;
		op = writeLength(output, op, literals - 15);
	} else {
		output[op++] = literals << 4;
	}
	output.set(input.subarray(anchor, length), op);
	op += literals;

	return output.slice(0, op);
}
