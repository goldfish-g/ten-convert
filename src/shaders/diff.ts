// Lines up two token sequences: which tokens of one are the same tokens in the other.
//
// Patience diff: tokens that occur once in both sides are lined up first (the longest run
// of them in the same order), then the stretches between them, recursively. Stretches
// with no such anchor are lined up by longest common subsequence. Plain longest common
// subsequence would match the semicolons and brackets of unrelated code; anchoring on
// rare tokens keeps the matches meaningful.

export interface Hunk {
	aStart: number;
	aEnd: number;
	bStart: number;
	bEnd: number;
}

// Above this many cells, a stretch without anchors counts as changed throughout.
const LCS_CELLS_MAX = 4_000_000;

function lcs(a: string[], aLo: number, aHi: number, b: string[], bLo: number, bHi: number, match: Int32Array): void {
	const n = aHi - aLo;
	const m = bHi - bLo;
	if (n === 0 || m === 0 || n * m > LCS_CELLS_MAX)
		return;

	// Lengths of common subsequences of the suffixes.
	const lengths = new Uint32Array((n + 1) * (m + 1));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			lengths[i * (m + 1) + j] = (a[aLo + i] === b[bLo + j])
				? lengths[(i + 1) * (m + 1) + j + 1] + 1
				: Math.max(lengths[(i + 1) * (m + 1) + j], lengths[i * (m + 1) + j + 1]);
		}
	}

	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (a[aLo + i] === b[bLo + j]) {
			match[aLo + i] = bLo + j;
			i++;
			j++;
		} else if (lengths[(i + 1) * (m + 1) + j] >= lengths[i * (m + 1) + j + 1]) {
			i++;
		} else {
			j++;
		}
	}
}

// Longest increasing run of b positions, for pairs given in a order.
function longestIncreasing(pairs: [number, number][]): [number, number][] {
	const tails: number[] = [];
	const previous = new Int32Array(pairs.length).fill(-1);
	for (let k = 0; k < pairs.length; k++) {
		let lo = 0;
		let hi = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (pairs[tails[mid]][1] < pairs[k][1])
				lo = mid + 1;
			else
				hi = mid;
		}
		if (lo > 0)
			previous[k] = tails[lo - 1];
		tails[lo] = k;
	}

	const result: [number, number][] = [];
	for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = previous[k])
		result.push(pairs[k]);
	return result.reverse();
}

function patience(a: string[], aLo: number, aHi: number, b: string[], bLo: number, bHi: number, match: Int32Array): void {
	while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo])
		match[aLo++] = bLo++;
	while (aLo < aHi && bLo < bHi && a[aHi - 1] === b[bHi - 1])
		match[--aHi] = --bHi;
	if (aLo === aHi || bLo === bHi)
		return;

	const counts = new Map<string, { a: number; b: number; ia: number; ib: number }>();
	for (let i = aLo; i < aHi; i++) {
		const entry = counts.get(a[i]);
		if (entry)
			entry.a++;
		else
			counts.set(a[i], { a: 1, b: 0, ia: i, ib: -1 });
	}
	for (let j = bLo; j < bHi; j++) {
		const entry = counts.get(b[j]);
		if (entry) {
			entry.b++;
			entry.ib = j;
		}
	}

	const pairs: [number, number][] = [];
	for (const entry of counts.values()) {
		if (entry.a === 1 && entry.b === 1)
			pairs.push([entry.ia, entry.ib]);
	}

	if (pairs.length === 0) {
		lcs(a, aLo, aHi, b, bLo, bHi, match);
		return;
	}

	pairs.sort((x, y) => x[0] - y[0]);
	let i = aLo;
	let j = bLo;
	for (const [ia, ib] of longestIncreasing(pairs)) {
		patience(a, i, ia, b, j, ib, match);
		match[ia] = ib;
		i = ia + 1;
		j = ib + 1;
	}
	patience(a, i, aHi, b, j, bHi, match);
}

// For each element of a, the element of b it is, or -1.
export function align(a: string[], b: string[]): Int32Array {
	const match = new Int32Array(a.length).fill(-1);
	patience(a, 0, a.length, b, 0, b.length, match);
	return match;
}

// The stretches that differ between a and b, given how they line up.
export function hunks(match: Int32Array, aLength: number, bLength: number): Hunk[] {
	const result: Hunk[] = [];
	let i = 0;
	let j = 0;
	while (i < aLength || j < bLength) {
		if (i < aLength && match[i] === j) {
			i++;
			j++;
			continue;
		}

		let i2 = i;
		while (i2 < aLength && match[i2] < 0)
			i2++;
		const j2 = (i2 < aLength) ? match[i2] : bLength;
		result.push({ aStart: i, aEnd: i2, bStart: j, bEnd: j2 });
		i = i2;
		j = j2;
	}

	return result;
}
