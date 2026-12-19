// What the shader porter knows of TombEngine's shaders (tools/make-shader-pack.sh):
// every shader file of the engine with its earlier versions, and a hash of every shader
// file TombEngine ever shipped.

import { align, hunks } from './diff.ts';
import { tokenize } from './tokenize.ts';

export interface Lineage {
	// The file's name in the engine, and its text there: what a port goes into.
	name: string;
	target: string;
	// Earlier versions, oldest first, as [name of the file then, text].
	versions: [string, string][];
}

export interface ShaderPack {
	format: number;
	engine: string;
	commit: string;
	lineages: Lineage[];
	// sha256 of each stock file without whitespace, first 16 hex digits.
	stock: string[];
}

export async function loadShaderPack(gzipped: Uint8Array): Promise<ShaderPack> {
	const stream = new Blob([gzipped as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
	const pack = JSON.parse(await new Response(stream).text()) as ShaderPack;
	if (pack.format !== 1)
		throw new Error(`Unsupported shader pack format ${pack.format}.`);
	return pack;
}

// The hash stock files are listed under: whitespace doesn't count.
export async function stockHash(text: string): Promise<string> {
	const bytes = new TextEncoder().encode(text.replace(/[ \t\r\n\f\v]/g, ''));
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	return Array.from(digest.subarray(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface Base {
	lineage: Lineage;
	// The stock version the file differs least from.
	text: string;
	// Tokens of the file that differ from it.
	distance: number;
}

// How many tokens tell a from b.
export function tokenDistance(aKeys: string[], bKeys: string[]): number {
	let distance = 0;
	for (const hunk of hunks(align(aKeys, bKeys), aKeys.length, bKeys.length))
		distance += (hunk.aEnd - hunk.aStart) + (hunk.bEnd - hunk.bStart);
	return distance;
}

// The stock version a shader file of a game was made from: the version it differs least
// from, of the file its name belongs to (under any of the names that file had: a game
// may ship a version under a name it got later).
export function findBase(pack: ShaderPack, fileName: string, text: string): Base | null {
	const name = fileName.toLowerCase();
	const keys = tokenize(text).map(token => token.key);

	let best: Base | null = null;
	const distances = new Map<string, number>();

	for (const lineage of pack.lineages) {
		if (!lineage.versions.some(([versionName]) => versionName.toLowerCase() === name))
			continue;

		for (const [, versionText] of lineage.versions) {
			let distance = distances.get(versionText);
			if (distance === undefined) {
				distance = tokenDistance(tokenize(versionText).map(token => token.key), keys);
				distances.set(versionText, distance);
			}

			if (best === null || distance < best.distance)
				best = { lineage, text: versionText, distance };
		}
	}

	return best;
}
