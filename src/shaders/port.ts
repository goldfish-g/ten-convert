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
// - a line the builder took out that adds what a function gives (a shine, a noise) is taken out
//   where the engine's file does the same with that function, however it is written there;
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

// A statement that changes a value by what a function gives, and nothing else, as in
// "output.xyz += DoSpecularSun(normal, l, sheen);". Without it a shader is still whole: the
// value was there before.
interface Contribution {
	start: number;
	end: number;
	// The operator and the function, which say what it does. The names of the value and of what
	// the function is given change from version to version.
	key: string;
}

const COMPOUND_ASSIGNMENTS = new Set(['+=', '-=', '*=', '/=']);

// The contribution that starts at a token, if one does.
function contributionAt(keys: string[], start: number): Contribution | null {
	if (start > 0 && ![';', '{', '}'].includes(keys[start - 1]))
		return null;

	let i = start;
	while (i < keys.length && (keys[i] === '.' || /^[A-Za-z_]\w*$/.test(keys[i])))
		i++;
	if (i === start || !COMPOUND_ASSIGNMENTS.has(keys[i]) || !/^[A-Za-z_]\w*$/.test(keys[i + 1] ?? '') || keys[i + 2] !== '(')
		return null;

	const key = keys[i] + keys[i + 1];
	let depth = 0;
	for (i += 2; i < keys.length; i++) {
		if (keys[i] === '(')
			depth++;
		else if (keys[i] === ')' && --depth === 0)
			break;
	}
	return (keys[i + 1] === ';') ? { start, end: i + 2, key } : null;
}

function contributions(keys: string[], start = 0, end = keys.length): Contribution[] {
	const result: Contribution[] = [];
	for (let i = start; i < end; i++) {
		const found = contributionAt(keys, i);
		if (found !== null && found.end <= end)
			result.push(found);
	}
	return result;
}

// The contributions a hunk takes out of the base, or null when it does anything else.
//
// Where a line taken out is like the one before it, what is missing can be told apart in more
// than one way: "x += A(l); x += B(l);" and "x += A(l);" differ by the second line as well as by
// "); x += B(l". So the hunk is moved along as far as the tokens it leaves behind are the same.
function removedContributions({ aStart, aEnd, bStart, bEnd }: Hunk, baseKeys: string[]): Contribution[] | null {
	if (bStart !== bEnd)
		return null;

	let start = aStart;
	while (start > 0 && baseKeys[start - 1] === baseKeys[start - 1 + aEnd - aStart])
		start--;
	for (let end = start + aEnd - aStart; ; start++, end++) {
		const removed = contributions(baseKeys, start, end);
		if (removed.length > 0 && removed.reduce((sum, statement) => sum + statement.end - statement.start, 0) === end - start)
			return removed;
		if (end >= baseKeys.length || baseKeys[start] !== baseKeys[end])
			return null;
	}
}

// The target's statements that do what those do in the base, or null when it can't be told which
// they are.
function locateRemoved(removed: Contribution[], baseKeys: string[], targetKeys: string[]): [number, number][] | null {
	const inBase = contributions(baseKeys);
	const inTarget = contributions(targetKeys);
	const places: [number, number][] = [];
	for (const { key } of removed) {
		const found = inTarget.filter(other => other.key === key);
		if (found.length !== 1 || inBase.filter(other => other.key === key).length !== 1)
			return null;
		places.push([found[0].start, found[0].end]);
	}
	return places;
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

		// Rewritten since: a line that was taken out can still be told by what it does.
		const removed = removedContributions(hunk, baseKeys);
		if (removed !== null) {
			edit.before = spanText(base, baseTokens, removed[0].start, removed[removed.length - 1].end);
			const places = locateRemoved(removed, baseKeys, targetKeys);
			if (places !== null && !places.some(([start, end]) => replacements.some(other => start < other.end && other.start < end))) {
				edit.status = 'applied';
				for (const [start, end] of places)
					replacements.push({ start, end, hunk });
				continue;
			}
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
