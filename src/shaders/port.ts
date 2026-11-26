// Ports a game's shaders to the engine's.
//
// Games ship the HLSL shaders of the TombEngine version they were made with. The web
// engine is one version, whose shaders read different constant buffers and inputs, so a
// game's shaders can't simply be compiled for it. Most games ship the stock shaders of
// their version: those are replaced by the engine's own. Some builders edited a few
// lines (a light colour, the strength of shadows, a ripple). Those edits are found by
// comparing the game's file with the stock version it was made from, and made again in
// the engine's version of the file:
//
// - where the engine's version still has the edited tokens and their neighbours, as a
//   three-way merge would, but token by token, so code reformatted or moved around an
//   edit doesn't stop it;
// - else where the edited tokens, with a few around them, occur once in the engine's file;
// - an edit the engine's file already has (the builder took it from a later version) is
//   left as it is;
// - an edit whose code TombEngine has rewritten since can't be made faithfully: the
//   engine's code stays, and the report says what was lost.

import { align, hunks, type Hunk } from './diff.ts';
import { findBase, stockHash, type ShaderPack } from './history.ts';
import { tokenize, type Token } from './tokenize.ts';

export type EditStatus = 'applied' | 'already' | 'lost';

export interface PortedEdit {
	status: EditStatus;
	// Line in the game's file, the stock text and the game's.
	line: number;
	before: string;
	after: string;
}

export interface PortedText {
	text: string;
	edits: PortedEdit[];
}

// Tokens of context tried around an edit that has to be searched for, most first.
const SEARCH_CONTEXTS = [4, 3, 2, 1];

function keysOf(tokens: Token[]): string[] {
	return tokens.map(token => token.key);
}

function spanText(source: string, tokens: Token[], start: number, end: number): string {
	return (start < end) ? source.slice(tokens[start].start, tokens[end - 1].end) : '';
}

function lineOf(source: string, offset: number): number {
	let line = 1;
	for (let i = 0; i < offset; i++) {
		if (source.charCodeAt(i) === 10)
			line++;
	}
	return line;
}

function occurrences(haystack: string[], needle: string[]): number[] {
	const result: number[] = [];
	if (needle.length === 0)
		return result;

	for (let i = 0; i + needle.length <= haystack.length; i++) {
		let found = true;
		for (let k = 0; k < needle.length; k++) {
			if (haystack[i + k] !== needle[k]) {
				found = false;
				break;
			}
		}
		if (found)
			result.push(i);
	}
	return result;
}

function sameKeys(a: string[], aStart: number, aEnd: number, b: string[], bStart: number, bEnd: number): boolean {
	if (aEnd - aStart !== bEnd - bStart)
		return false;
	for (let k = 0; k < aEnd - aStart; k++) {
		if (a[aStart + k] !== b[bStart + k])
			return false;
	}
	return true;
}

// Where in the target the base tokens of a hunk are: [start, end) of target tokens, or null.
function locate(hunk: Hunk, baseKeys: string[], baseToTarget: Int32Array, targetKeys: string[]): [number, number] | null {
	const { aStart, aEnd } = hunk;

	// As a three-way merge: the edited tokens and their neighbours unchanged in the target.
	const left = aStart - 1;
	const right = aEnd;
	const start = (left < 0) ? 0 : (baseToTarget[left] >= 0 ? baseToTarget[left] + 1 : -1);
	const end = (right >= baseKeys.length) ? targetKeys.length : baseToTarget[right];
	if (start >= 0 && end >= 0 && end - start === aEnd - aStart) {
		let mapped = true;
		for (let k = aStart; k < aEnd && mapped; k++)
			mapped = (baseToTarget[k] === start + (k - aStart));
		if (mapped)
			return [start, end];
	}

	// Else the edited tokens with the ones around them, where they are once in the target.
	for (const context of SEARCH_CONTEXTS) {
		const before = Math.min(context, aStart);
		const after = Math.min(context, baseKeys.length - aEnd);
		if (before + after === 0 && aEnd === aStart)
			continue;

		const pattern = baseKeys.slice(aStart - before, aEnd + after);
		const found = occurrences(targetKeys, pattern);
		if (found.length === 1)
			return [found[0] + before, found[0] + before + (aEnd - aStart)];
		if (found.length > 1)
			return null; // Ambiguous: less context won't help.
	}

	return null;
}

// Makes the edits that turn base into author again in target.
export function portEdits(base: string, author: string, target: string): PortedText {
	const baseTokens = tokenize(base);
	const authorTokens = tokenize(author);
	const targetTokens = tokenize(target);
	const baseKeys = keysOf(baseTokens);
	const authorKeys = keysOf(authorTokens);
	const targetKeys = keysOf(targetTokens);

	const baseToAuthor = align(baseKeys, authorKeys);
	const baseToTarget = align(baseKeys, targetKeys);

	const edits: PortedEdit[] = [];
	const replacements: { start: number; end: number; hunk: Hunk }[] = [];

	for (const hunk of hunks(baseToAuthor, baseKeys.length, authorKeys.length)) {
		const edit: PortedEdit = {
			status: 'lost',
			line: lineOf(author, authorTokens[Math.min(hunk.bStart, authorTokens.length - 1)]?.start ?? 0),
			before: spanText(base, baseTokens, hunk.aStart, hunk.aEnd),
			after: spanText(author, authorTokens, hunk.bStart, hunk.bEnd),
		};
		edits.push(edit);

		const place = locate(hunk, baseKeys, baseToTarget, targetKeys);
		if (place !== null) {
			const [start, end] = place;
			if (sameKeys(targetKeys, start, end, authorKeys, hunk.bStart, hunk.bEnd)) {
				edit.status = 'already';
			} else if (replacements.some(other => start < other.end && other.start < end ||
			                                      (start === end && start === other.start))) {
				edit.status = 'lost';
			} else {
				edit.status = 'applied';
				replacements.push({ start, end, hunk });
			}
			continue;
		}

		// Not where the stock code was: maybe the engine's file has the edit already.
		const inserted = authorKeys.slice(Math.max(0, hunk.bStart - 1), Math.min(authorKeys.length, hunk.bEnd + 1));
		if (hunk.bEnd > hunk.bStart && occurrences(targetKeys, inserted).length === 1)
			edit.status = 'already';
	}

	// Into the target text, last first so offsets stay right.
	let text = target;
	replacements.sort((x, y) => y.start - x.start);
	for (const { start, end, hunk } of replacements) {
		const insertion = spanText(author, authorTokens, hunk.bStart, hunk.bEnd);
		if (start < end) {
			text = text.slice(0, targetTokens[start].start) + insertion + text.slice(targetTokens[end - 1].end);
		} else {
			// A pure insertion: after the token before it, spaced as in the game's file.
			const at = (start > 0) ? targetTokens[start - 1].end : 0;
			const spacing = author.slice(hunk.bStart > 0 ? authorTokens[hunk.bStart - 1].end : 0, authorTokens[hunk.bStart].start);
			text = text.slice(0, at) + spacing + insertion + text.slice(at);
		}
	}

	return { text, edits };
}

export type FileStatus =
	| 'stock'     // a stock file of some version, or one differing only in whitespace and comments
	| 'ported'    // edited: every edit made in the engine's file (or there already)
	| 'partial'   // edited: some edits couldn't be made
	| 'lost'      // edited: none of the edits could be made
	| 'unused';   // no shader of that name in any version the engine's shaders come from

export interface FileReport {
	file: string;
	status: FileStatus;
	// The engine's file the edits went into.
	target?: string;
	// Tokens the game's file differs from its stock version by.
	distance?: number;
	edits?: PortedEdit[];
	// Why edits were dropped after porting.
	reason?: string;
}

export interface PortedShaders {
	// The engine's shader files that carry a game's edits, by name; the others stay the engine's.
	files: Map<string, string>;
	reports: FileReport[];
}

// Ports a game's shader folder (file name to text) to the engine's shaders.
export async function portShaders(pack: ShaderPack, game: Map<string, string>): Promise<PortedShaders> {
	const stock = new Set(pack.stock);
	const files = new Map<string, string>();
	const reports: FileReport[] = [];

	for (const [file, rawText] of [...game].sort((x, y) => x[0].localeCompare(y[0]))) {
		const text = rawText.replace(/\r\n?/g, '\n');
		if (stock.has(await stockHash(text))) {
			reports.push({ file, status: 'stock' });
			continue;
		}

		const base = findBase(pack, file, text);
		if (base === null) {
			reports.push({ file, status: 'unused' });
			continue;
		}

		// Edits go on top of edits of another file of the game ported into the same one.
		const target = base.lineage.name;
		const ported = portEdits(base.text, text, files.get(target) ?? base.lineage.target);
		const edits = ported.edits;
		const applied = edits.filter(edit => edit.status === 'applied').length;
		const lost = edits.filter(edit => edit.status === 'lost').length;

		if (edits.length === 0) {
			reports.push({ file, status: 'stock', target, distance: base.distance });
			continue;
		}

		if (applied > 0)
			files.set(target, ported.text);

		const status: FileStatus = (lost === 0) ? 'ported' : (lost === edits.length ? 'lost' : 'partial');
		reports.push({ file, status, target, distance: base.distance, edits });
	}

	return { files, reports };
}
