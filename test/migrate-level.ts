// Migrates level files of an older TombEngine into the layout the web engine reads.
//
//   node test/migrate-level.ts <level.ten> [migrated.ten]

import { openAsBlob } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { migrateLevel } from '../src/level/index.ts';

const [input, output] = process.argv.slice(2);
if (!input) {
	console.error('Usage: node test/migrate-level.ts <level.ten> [migrated.ten]');
	process.exit(2);
}

const started = performance.now();
const level = await migrateLevel(await openAsBlob(input));
const bytes = new Uint8Array(await level.file.arrayBuffer());
const seconds = (performance.now() - started) / 1000;

const { animations, keyframes, frames, notes } = level.report;
console.log(`${input}: TombEngine ${level.from.join('.')} -> ${bytes.length} bytes in ${seconds.toFixed(1)} s; ` +
	`${animations} animations, ${keyframes} keyframes -> ${frames} frames`);
for (const note of notes)
	console.log('  ' + note);
if (output)
	await writeFile(output, bytes);
