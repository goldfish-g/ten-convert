// A small zip reader for the tests, reading a file-backed Blob as the page's archive
// reader does (trx-suite src/lib/archive): the directory up front, each file when asked.
// Stored and deflated files, ZIP64.

import { openAsBlob } from 'node:fs';
import type { GameFile } from '../src/game.ts';

async function view(blob: Blob, start: number, end: number): Promise<DataView> {
	return new DataView(await blob.slice(start, end).arrayBuffer());
}

export async function readZip(path: string): Promise<GameFile[]> {
	const blob = await openAsBlob(path);
	const tailStart = Math.max(0, blob.size - 22 - 65535);
	const tail = await view(blob, tailStart, blob.size);
	let end = -1;
	for (let at = tail.byteLength - 22; at >= 0; at--) {
		if (tail.getUint32(at, true) === 0x06054b50) {
			end = at;
			break;
		}
	}
	if (end < 0)
		throw new Error(`${path}: not a zip archive`);

	let count = tail.getUint16(end + 10, true);
	let size = tail.getUint32(end + 12, true);
	let offset = tail.getUint32(end + 16, true);
	if (end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50) {
		const at = Number(tail.getBigUint64(end - 20 + 8, true));
		const zip64 = await view(blob, at, at + 56);
		count = Number(zip64.getBigUint64(32, true));
		size = Number(zip64.getBigUint64(40, true));
		offset = Number(zip64.getBigUint64(48, true));
	}

	const directory = await view(blob, offset, offset + size);
	const files: GameFile[] = [];
	let at = 0;
	for (let i = 0; i < count; i++) {
		const flags = directory.getUint16(at + 8, true);
		const method = directory.getUint16(at + 10, true);
		let compressed = directory.getUint32(at + 20, true);
		let length = directory.getUint32(at + 24, true);
		const nameLength = directory.getUint16(at + 28, true);
		const extraLength = directory.getUint16(at + 30, true);
		const commentLength = directory.getUint16(at + 32, true);
		let local = directory.getUint32(at + 42, true);
		const name = new TextDecoder((flags & 0x800) ? 'utf-8' : 'latin1')
			.decode(new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength));

		let extra = at + 46 + nameLength;
		const extraEnd = extra + extraLength;
		while (extra + 4 <= extraEnd) {
			const id = directory.getUint16(extra, true);
			const fieldLength = directory.getUint16(extra + 2, true);
			if (id === 1) {
				let field = extra + 4;
				const next = () => { const value = Number(directory.getBigUint64(field, true)); field += 8; return value; };
				if (length === 0xffffffff) length = next();
				if (compressed === 0xffffffff) compressed = next();
				if (local === 0xffffffff) local = next();
			}
			extra += 4 + fieldLength;
		}
		at = extraEnd + commentLength;
		if (name.endsWith('/'))
			continue;

		const entry = { local, compressed, method };
		// The file's bytes as the archive holds them.
		const packed = async () => {
			const header = await view(blob, entry.local, entry.local + 30);
			const start = entry.local + 30 + header.getUint16(26, true) + header.getUint16(28, true);
			if (entry.method !== 0 && entry.method !== 8)
				throw new Error(`${name}: zip method ${entry.method} isn't read by the tests`);
			return blob.slice(start, start + entry.compressed);
		};
		files.push({
			path: name.replace(/\\/g, '/'),
			size: length,
			read: async () => {
				const data = await packed();
				if (entry.method === 0)
					return data;
				return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
			},
			head: async bytes => {
				const data = await packed();
				if (entry.method === 0)
					return data.slice(0, bytes);
				const chunks: Uint8Array<ArrayBuffer>[] = [];
				let read = 0;
				for await (const chunk of data.stream().pipeThrough(new DecompressionStream('deflate-raw')) as unknown as AsyncIterable<Uint8Array<ArrayBuffer>>) {
					chunks.push(chunk);
					read += chunk.length;
					if (read >= bytes)
						break;
				}
				return new Blob(chunks).slice(0, bytes);
			},
		});
	}
	return files;
}
