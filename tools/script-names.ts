// Writes src/script-names.ts: what the web engine's scripts can call, from its source.
//
//   node tools/script-names.ts <TombEngine repository>
//
// To be run again with every new version of the engine: src/newer-engine.ts refuses a game that
// calls what isn't in the list.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (root === undefined) {
	console.error('usage: node tools/script-names.ts <TombEngine repository>');
	process.exit(2);
}
const read = (path: string) => readFileSync(join(root, 'TombEngine', path), 'utf8');
const sources = readdirSync(join(root, 'TombEngine/Scripting'), { recursive: true, encoding: 'utf8' })
	.filter(path => /\.(?:cpp|h)$/.test(path)).sort().map(path => read(join('Scripting', path)));

// Every name written in the scripting's source, whatever it stands for: one too many only lets a
// game through that then says itself what it misses. Values in capitals (ObjID.PISTOLS_ITEM)
// are never called, so they aren't asked for.
const names = new Set(sources.flatMap(source => [...source.matchAll(/"([A-Za-z_]\w*)"/g)].map(match => match[1])));
const called = [...names].filter(name => !/^[A-Z][A-Z0-9_]+$/.test(name)).sort();

// The sections of the settings, each registered as ScriptReserved_X, &Settings::Y.
const reserved = new Map([...read('Scripting/Internal/ReservedScriptNames.h').matchAll(/(ScriptReserved_\w+)\[\]\s*=\s*"(\w+)"/g)].map(match => [match[1], match[2]]));
const sections = [...read('Scripting/Internal/TEN/Flow/Settings/Settings.cpp').matchAll(/(ScriptReserved_\w+),\s*&Settings::\w+/g)].map(match => reserved.get(match[1])!).sort();
if (called.length < 500 || sections.length < 10 || sections.includes(undefined!))
	throw new Error('The names are not where they were in TombEngine\'s source.');

const version = ['MAJOR_VERSION', 'MINOR_VERSION', 'BUILD_NUMBER'].map(part => new RegExp(`TEN_${part}\\s+(\\d+)`).exec(read('version.h'))![1]).join('.');
const lines = called.reduce<string[]>((lines, name) => {
	if (lines.length === 0 || lines.at(-1)!.length + name.length > 110)
		lines.push(name);
	else
		lines[lines.length - 1] += ` ${name}`;
	return lines;
}, []);
writeFileSync(new URL('../src/script-names.ts', import.meta.url), `// Written by tools/script-names.ts from TombEngine ${version}: what a game's scripts can call.

// The web engine's version.
export const TOMBENGINE = '${version}';

export const SCRIPT_NAMES: ReadonlySet<string> = new Set(\`
${lines.join('\n')}
\`.trim().split(/\\s+/));

export const SETTINGS_SECTIONS: ReadonlySet<string> = new Set(${JSON.stringify(sections).replaceAll('"', '\'').replaceAll(',', ', ')});
`);
console.log(`TombEngine ${version}: ${called.length} names, ${sections.length} sections of the settings`);
