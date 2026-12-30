// What a game needs that not every device or page has, told from its files, so that nobody has
// to try a game to find out. This file loads nothing of the converter.

import type { Script } from './newer-engine.ts';

export interface GameNeeds {
	// It has online play: its scripts load the network library, which is a Windows file. In the
	// browser it stands for a PC without a network, and the game plays alone.
	online: boolean;
	// The bytes of its largest level once unpacked, which tell how much memory the game takes.
	largestLevel: number;
}

// Scripts the engine runs by itself; the game flow names those of the levels.
const START_SCRIPTS = /^scripts\/(?:gameflow|systemstrings|strings|settings)\.lua$/i;
const NETWORK_LIBRARY = /^(?:socket|mime|ltn12|ssl)(?:\/|$)/;

const withoutComments = (script: string) => script.replace(/--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*/g, '');
// Engine.Timer, Engine/Timer and Scripts\Engine\Timer.lua are the same script.
const nameOf = (path: string) => path.replace(/[\\/.]+/g, '/').replace(/\/lua$/i, '').replace(/^\/?(?:.*\/)?scripts\//i, '').toLowerCase();

// The scripts a game loads, by name, from its game flow through its levels' scripts to all they
// require: a game may bring scripts it doesn't use. And the names they require.
async function loadedScripts(scripts: readonly Script[]): Promise<{ texts: Map<string, string>, required: Set<string> }> {
	const known = new Map(scripts.map(script => [nameOf(script.path), script]));
	const texts = new Map<string, string>();
	const required = new Set<string>();
	const waiting = scripts.filter(({ path }) => START_SCRIPTS.test(path)).map(({ path }) => nameOf(path));
	for (let name = waiting.pop(); name !== undefined; name = waiting.pop()) {
		const script = known.get(name);
		if (script === undefined || texts.has(name))
			continue;
		const text = withoutComments(await script.text());
		texts.set(name, text);
		for (const [, , path] of text.matchAll(/(["'])([^"'\n]+\.lua)\1/gi))
			waiting.push(nameOf(path));
		for (const [, , module] of text.matchAll(/\brequire\b[\s(,]*(["'])([^"'\n]+)\1/g)) {
			required.add(nameOf(module));
			waiting.push(nameOf(module));
		}
	}
	return { texts, required };
}

export async function hasOnlinePlay(scripts: readonly Script[]): Promise<boolean> {
	return [...(await loadedScripts(scripts)).required].some(name => NETWORK_LIBRARY.test(name));
}

// The bytes of a level once unpacked, from its first ones and its size alone, as a whole level is
// hundreds of megabytes: its first block says how large it is, and the others unpack to about
// three times their size. Of the levels over 100 MB of 90 games, 145 of 149 are told within a
// fifth, the largest within a tenth.
const HEAD = 32;
const UNPACKING = 3.1;

export function unpackedSize(head: Uint8Array, size: number): number {
	if (head.length < HEAD || head[0] !== 0x54 || head[1] !== 0x45 || head[2] !== 0x4e)
		return 0;
	const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
	const sizesAt = (offset: number) => [view.getInt32(offset, true), view.getInt32(offset + 4, true)];
	// Up to 1.5 all of a level is one stream behind a shorter header, whatever version it says. Later the sizes
	// of the first block are 32 bits each, and 64 from 1.11 on.
	const single = sizesAt(12);
	const [unpacked, packed] = single[1] + 20 === size ? single :
		head[4] * 256 + head[5] >= 0x010b ? [Number(view.getBigInt64(16, true)), Number(view.getBigInt64(24, true))] : sizesAt(16);
	if (unpacked <= 0 || packed <= 0 || packed > size)
		return Math.round(size * UNPACKING);
	return Math.round(unpacked + Math.max(0, size - packed - HEAD) * UNPACKING);
}
