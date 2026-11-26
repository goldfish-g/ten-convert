// Splits HLSL into tokens for comparing versions of a shader.
//
// Whitespace and comments are left out: they don't change what a shader does, and
// TombEngine reformatted its shaders between versions. Each token keeps where it is
// in the text, so an edit can be cut from one text and placed into another.

export interface Token {
	text: string;
	// Compared instead of the text: numbers by value, so 0.5f, .5f and 0.50 are the same.
	key: string;
	start: number;
	end: number;
}

const OPERATORS = [
	'<<=', '>>=', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=',
	'&=', '|=', '^=', '<<', '>>', '::', '->', '##',
];

const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/y;
const NUMBER = /(?:0[xX][0-9a-fA-F]+[uUlL]*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fFhHuUlL]*)/y;

function numberKey(text: string): string {
	if (/^0[xX]/.test(text))
		return 'n' + parseInt(text, 16);

	const digits = text.replace(/[fFhHuUlL]+$/, '');
	const isFloat = /[.eE]/.test(digits) || /[fFhH]$/.test(text);
	return 'n' + Number(digits) + (isFloat ? 'f' : '');
}

export function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	const n = source.length;

	while (i < n) {
		const c = source[i];

		// Whitespace, and backslash line continuations.
		if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f' || c === '\v' ||
			(c === '\\' && (source[i + 1] === '\n' || source[i + 1] === '\r'))) {
			i++;
			continue;
		}

		// Comments.
		if (c === '/' && source[i + 1] === '/') {
			while (i < n && source[i] !== '\n')
				i++;
			continue;
		}
		if (c === '/' && source[i + 1] === '*') {
			const close = source.indexOf('*/', i + 2);
			i = (close < 0) ? n : close + 2;
			continue;
		}

		const start = i;
		let text: string;
		let key: string | null = null;

		if (c === '"') {
			let j = i + 1;
			while (j < n && source[j] !== '"' && source[j] !== '\n')
				j += (source[j] === '\\') ? 2 : 1;
			text = source.slice(i, Math.min(j + 1, n));
		} else {
			IDENTIFIER.lastIndex = i;
			NUMBER.lastIndex = i;
			const identifier = IDENTIFIER.exec(source);
			const number = (identifier === null) ? NUMBER.exec(source) : null;

			if (identifier !== null) {
				text = identifier[0];
			} else if (number !== null && number[0].length > 0 && number[0] !== '.') {
				text = number[0];
				key = numberKey(text);
			} else {
				text = OPERATORS.find(op => source.startsWith(op, i)) ?? c;
			}
		}

		i += text.length;
		tokens.push({ text, key: key ?? text, start, end: i });
	}

	return tokens;
}

// The text with whitespace and comments taken out, for telling apart shaders that differ
// only in those.
export function normalizedText(source: string): string {
	return tokenize(source).map(token => token.key).join(' ');
}
