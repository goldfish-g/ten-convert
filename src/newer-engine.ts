// Games made for a TombEngine newer than the web engine. Neither the author's program nor the
// levels tell: builds between two releases call themselves by the release before. Their scripts
// do: they call what the web engine hasn't (3988 and 3989 on TRCustoms, whose TombEngine calls
// itself 2.0.2). This file loads nothing of the converter, for an app that keeps games an
// earlier version converted.
//
// Only what stops the game before it begins counts: a function called, or a table looked into,
// that is missing, in the scripts the engine runs first, and there outside of functions,
// conditions and loops. A game that merely asks whether something is there, or does without a
// new setting (which the engine passes over with a warning), plays.

import { compareVersions } from './changes.ts';
import { unknownLevelField } from './own-engine.ts';
import { SCRIPT_NAMES, SETTINGS_SECTIONS } from './script-names.ts';

export const NEWER_ENGINE = 'This game was made for a newer TombEngine than the one in Tombs Nexus.';

// The scripts the engine runs before anything else (FlowHandler::LoadFlowScript).
const START_SCRIPTS = /^scripts\/(?:gameflow|systemstrings|strings|settings)\.lua$/i;

const MODULES = new Set(['Collision', 'Effects', 'Flow', 'Input', 'Inventory', 'Logic', 'Objects', 'Properties', 'Sound', 'Strings', 'Types', 'Util', 'View']);
// Lua's own names, and what a script needs no definition for.
const LUA_NAMES = new Set(('_G _VERSION arg assert bit32 collectgarbage coroutine debug dofile error getmetatable io ipairs load loadfile ' +
	'loadstring math next os package pairs pcall print rawequal rawget rawlen rawset require select self setmetatable string table ' +
	'tonumber tostring type unpack utf8 warn xpcall').split(' '));
const KEYWORDS = new Set(('and break do else elseif end false for function goto if in local nil not or repeat return then true until while').split(' '));

interface Token {
	kind: 'name' | 'keyword' | 'string' | 'other';
	text: string;
	// Whether it is the first of its line.
	first: boolean;
}

function tokensOf(script: string): Token[] {
	const tokens: Token[] = [];
	const pattern = /--\[(=*)\[[\s\S]*?(?:\]\1\]|$)|--[^\n]*|\[(=*)\[[\s\S]*?(?:\]\2\]|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|[A-Za-z_]\w*|\d[\w.]*|\.\.\.?|[=~<>]=|::|\n|[^\s]/g;
	let first = true;
	for (const [text] of script.matchAll(pattern)) {
		if (text === '\n') {
			first = true;
			continue;
		}
		if (text.startsWith('--'))
			continue;
		const kind = /^["']|^\[=*\[/.test(text) ? 'string' : !/^[A-Za-z_]/.test(text) ? 'other' : KEYWORDS.has(text) ? 'keyword' : 'name';
		tokens.push({ kind, text, first });
		first = false;
	}
	return tokens;
}

// What a script calls or looks into for sure when it runs, as chains of names: TEN.Flow.Level(),
// ControlMode.DEFAULT.
function surelyUsed(tokens: Token[]): { chain: string[], called: boolean }[] {
	const used: { chain: string[], called: boolean }[] = [];
	const blocks: string[] = [];
	// Past an "and" or "or", what follows in the statement may be left out.
	let maybe = false;
	for (let i = 0; i < tokens.length; i++) {
		const { kind, text, first } = tokens[i];
		const before = tokens[i - 1];
		if (first && before !== undefined && (before.kind !== 'other' || /^[)\]}]$/.test(before.text)) && !/^(?:and|or|not)$/.test(before.text))
			maybe = maybe && /^(?:and|or|\.\.|[-+*/%^=~<>.:,)\]}]|[=~<>]=)$/.test(text);
		if (kind === 'keyword') {
			if (text === 'and' || text === 'or')
				maybe = true;
			else if (text === 'function' || text === 'if' || text === 'repeat')
				blocks.push(text);
			else if (text === 'for' || text === 'while')
				blocks.push('loop');
			// A loop's own "do" opens nothing more.
			else if (text === 'do')
				blocks.at(-1) === 'loop' ? blocks[blocks.length - 1] = 'body' : blocks.push('do');
			else if (text === 'end' || text === 'until')
				blocks.pop();
			continue;
		}
		if (kind !== 'name' || (before?.kind === 'other' && /^(?:\.|:|::)$/.test(before.text)))
			continue;
		const chain = [text];
		while (tokens[i + 1]?.text === '.' && tokens[i + 2]?.kind === 'name') {
			chain.push(tokens[i + 2].text);
			i += 2;
		}
		const next = tokens[i + 1];
		if (!maybe && blocks.every(block => block === 'do'))
			used.push({ chain, called: next !== undefined && (next.kind === 'string' || /^[(:[{]$/.test(next.text)) });
	}
	return used;
}

// Whether a script may give a name its value: x = , local a, x, function x(), _G["x"].
function mayDefine(tokens: Token[], name: string): boolean {
	return tokens.some((token, i) => {
		if (token.kind === 'string')
			return token.text.slice(1, -1) === name;
		if (token.kind !== 'name' || token.text !== name)
			return false;
		let from = i;
		while (tokens[from - 1]?.text === '.' || tokens[from - 1]?.text === ',')
			from -= 2;
		if (/^(?:local|function|for)$/.test(tokens[from - 1]?.text ?? ''))
			return true;
		let to = i;
		while (tokens[to + 1]?.text === ',' && tokens[to + 2]?.kind === 'name')
			to += 2;
		return tokens[to + 1]?.text === '=';
	});
}

export interface Script {
	// Path from the game's root.
	path: string;
	text(): Promise<string>;
}

// Whether a game can't start in the web engine because its scripts call what only a newer one has.
// By the TombEngine versions of its levels, where they are known: what a game made before 2.0
// calls and 2.0 hasn't is gone, not new (scripts.ts).
export async function needsNewerEngine(levels: readonly string[] | undefined, scripts: Script[]): Promise<boolean> {
	if (levels?.every(version => compareVersions(version, '2.0') < 0))
		return false;
	if (await missingCommand(scripts) !== null)
		return true;
	// A field its levels have there, and in no release so far, stops the engine as well.
	const gameflow = scripts.find(({ path }) => /^scripts\/gameflow\.lua$/i.test(path));
	return gameflow !== undefined && unknownLevelField(await gameflow.text()) !== null;
}

// The first name a game's scripts miss in the web engine (EnableMultiplayer), or null.
export async function missingCommand(scripts: Script[]): Promise<string | null> {
	const missing = new Set<string>();
	for (const script of scripts.filter(({ path }) => START_SCRIPTS.test(path))) {
		const text = await script.text();
		const settings = new Set([...text.matchAll(/\b(\w+)\s*=\s*(?:TEN\s*\.\s*)?Flow\s*\.\s*(?:Settings\b|GetSettings\b)/g)].map(match => match[1]));
		for (const { chain: [...chain], called } of surelyUsed(tokensOf(text))) {
			if (chain[0] === 'TEN')
				chain.shift();
			const [name, member] = chain;
			if (name === undefined || LUA_NAMES.has(name))
				continue;
			if (settings.has(name)) {
				if (chain.length > 2 && !SETTINGS_SECTIONS.has(member))
					missing.add(member);
			} else if (MODULES.has(name)) {
				if ((chain.length > 2 || (chain.length === 2 && called)) && !SCRIPT_NAMES.has(member))
					missing.add(member);
			// All of TombEngine's begin with a capital; others are the author's own.
			} else if (/^[A-Z]/.test(name) && (chain.length > 1 || called) && !SCRIPT_NAMES.has(name)) {
				missing.add(name);
			}
		}
	}
	if (missing.size === 0)
		return null;
	// A name of the game's own, given its value in any of its scripts.
	const all = await Promise.all(scripts.filter(({ path }) => /\.lua$/i.test(path)).map(async ({ text }) => tokensOf(await text())));
	return [...missing].find(name => !all.some(tokens => mayDefine(tokens, name))) ?? null;
}
