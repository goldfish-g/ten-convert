// What the numbers in a level mean to the engine: every place in TombEngine's source that reads
// the number of a thing (its OCB, TriggerFlags in the source), the states of the objects'
// animations, and the objects' own numbers. A new version of TombEngine that gives one of them
// another meaning doesn't say so, and games made before then play otherwise; here it shows.
//
//   node test/object-numbers.ts <TombEngine repository>             what has changed since object-numbers.txt
//   node test/object-numbers.ts <TombEngine repository> <commit>    what has changed since a commit
//   node test/object-numbers.ts <TombEngine repository> --write     writes object-numbers.txt anew
//
// With every new version of the web engine: look at each difference, and where a number of older
// levels would mean something else, either write it anew (src/level/old-numbers.ts) or have the
// engine do as before (MadeFor). `test/level-numbers.ts` says which games use it. Then write the
// list anew. test/unit.test.ts compares as well, where the engine's source is at hand.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

// What an engine's source says, by what it is about: a file, an enumeration or the objects.
export type EngineNumbers = Map<string, string[]>;

const LIST = new URL('object-numbers.txt', import.meta.url);
const SOURCES = /^TombEngine\/(?:Game|Objects)\/.*\.(?:cpp|h)$/;
const OBJECTS = 'the numbers of the objects';

// What the web engine does for older levels is no change of TombEngine's.
const OWN_FILE = /\/old_\w+\.(?:cpp|h)$/;
const OWN_LINE = /\bMadeFor\b/;
// Saving and loading keep a number whatever it means.
const NO_MEANING = /\/savegame\.cpp$/;

const withoutComments = (source: string) => source.replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
const plain = (code: string) => code.replace(/->/g, '.').replace(/\s+/g, ' ').trim();

// The names of an enumeration with their values, where these are plain numbers or go by another name.
function enumerators(body: string): string[] {
	const values = new Map<string, number>();
	const names: string[] = [];
	let next: number | null = 0;
	let after = '';
	for (const entry of body.split(',').map(plain).filter(entry => /^\w+(?: ?=|$)/.test(entry))) {
		const [, name, expression] = /^(\w+)(?: ?= ?(.*))?$/.exec(entry)!;
		if (expression !== undefined) {
			const sum = /^(-?\w+)(?: ?([+-]) ?(\d+))?$/.exec(expression);
			const first: number | undefined = sum === null ? undefined : values.get(sum[1]) ?? Number(sum[1]);
			next = first === undefined || Number.isNaN(first) ? null : first + Number(`${sum![2] ?? '+'}${sum![3] ?? 0}`);
			after = expression;
		}
		names.push(`${name} = ${next ?? after}`);
		if (next !== null)
			values.set(name, next++);
		else
			after = `after ${name}`;
	}
	return names;
}

// Reads what an engine's source says; files are its paths, read gives one of them.
export function engineNumbers(files: readonly string[], read: (path: string) => string): EngineNumbers {
	const numbers: EngineNumbers = new Map();
	const add = (about: string, lines: string[]) => {
		if (lines.length > 0)
			numbers.set(about, [...numbers.get(about) ?? [], ...lines]);
	};
	for (const path of files.filter(path => SOURCES.test(path) && !OWN_FILE.test(path)).sort()) {
		const source = withoutComments(read(path));
		if (!NO_MEANING.test(path))
			add(basename(path), source.split('\n').filter(line => /TriggerFlags\b/.test(line) && !OWN_LINE.test(line)).map(plain));
		const isObjectList = path.endsWith('/game_object_ids.h');
		if (!isObjectList && !path.includes('/Objects/') && !path.endsWith('/lara_struct.h'))
			continue;
		for (const [, name, body] of source.matchAll(/\benum\s+(?:class\s+)?(\w+)[^{;]*\{([^}]*)\}/g))
			add(isObjectList ? OBJECTS : `${basename(path)}, ${name}`, enumerators(body));
	}
	if ((numbers.get(OBJECTS)?.length ?? 0) < 500 || numbers.size < 100)
		throw new Error('The numbers are not where they were in TombEngine\'s source.');
	return numbers;
}

// The source as it lies in a repository's folder, or as it was at a commit.
export function numbersOfRepository(root: string, commit?: string): EngineNumbers {
	if (commit === undefined)
		return engineNumbers(readdirSync(join(root, 'TombEngine'), { recursive: true, encoding: 'utf8' }).map(path => `TombEngine/${path.replaceAll('\\', '/')}`),
			path => readFileSync(join(root, path), 'utf8'));
	const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
	return engineNumbers(git('ls-tree', '-r', '--name-only', commit, 'TombEngine').split('\n'), path => git('show', `${commit}:${path}`));
}

export function keptNumbers(): EngineNumbers {
	const numbers: EngineNumbers = new Map();
	let lines: string[] = [];
	for (const line of readFileSync(LIST, 'utf8').split('\n').slice(1)) {
		if (line.startsWith('\t'))
			lines.push(line.slice(1));
		else if (line !== '')
			numbers.set(line, lines = []);
	}
	return numbers;
}

// What of one list isn't in another, line by line: '-' only before, '+' only now.
export function numberChanges(before: EngineNumbers, now: EngineNumbers): string[] {
	const changes: string[] = [];
	for (const about of new Set([...before.keys(), ...now.keys()])) {
		const left = [...now.get(about) ?? []];
		const gone = (before.get(about) ?? []).filter(line => {
			const at = left.indexOf(line);
			if (at >= 0)
				left.splice(at, 1);
			return at < 0;
		});
		if (gone.length > 0 || left.length > 0)
			changes.push(about, ...gone.map(line => `\t- ${line}`), ...left.map(line => `\t+ ${line}`));
	}
	return changes;
}

// Where the engine's source lies: TOMBENGINE says it, or it is beside the app this is part of.
export function engineAtHand(): string | null {
	const root = process.env.TOMBENGINE ?? join(import.meta.dirname, '../../../TombEngine');
	return existsSync(join(root, 'TombEngine/Objects/game_object_ids.h')) ? root : null;
}

if (import.meta.main) {
	const [root, option] = process.argv.slice(2);
	if (root === undefined) {
		console.error('usage: node test/object-numbers.ts <TombEngine repository> [<commit> | --write]');
		process.exit(2);
	}
	const now = numbersOfRepository(root);
	if (option === '--write') {
		const version = ['MAJOR_VERSION', 'MINOR_VERSION', 'BUILD_NUMBER'].map(part => new RegExp(`TEN_${part}\\s+(\\d+)`).exec(readFileSync(join(root, 'TombEngine/version.h'), 'utf8'))![1]).join('.');
		writeFileSync(LIST, `Written by object-numbers.ts from TombEngine ${version}: where it reads the numbers of things, the states of its objects, and the objects' own numbers.\n` +
			[...now].map(([about, lines]) => `${about}\n${lines.map(line => `\t${line}\n`).join('')}`).join(''));
		console.log(`TombEngine ${version}: ${[...now.values()].reduce((sum, lines) => sum + lines.length, 0)} lines about ${now.size} things`);
	} else {
		const changes = numberChanges(option === undefined ? keptNumbers() : numbersOfRepository(root, option), now);
		console.log(changes.length > 0 ? changes.join('\n') : 'The engine reads every number as before.');
		process.exit(changes.length > 0 ? 1 : 0);
	}
}
