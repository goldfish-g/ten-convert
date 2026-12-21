// Migrates every level of the given game archives that the converter migrates (the
// migrated files aren't kept), as a check of the level layouts it walks.
//
//   node test/migrate-corpus.ts <archive.zip>...

import { basename } from 'node:path';
import { levelSupport, migrateLevel } from '../src/level/index.ts';
import { readZip } from './zip.ts';

let levels = 0;
let failed = 0;
for (const archive of process.argv.slice(2)) {
	const files = (await readZip(archive)).filter(file => /\.ten$/i.test(file.path));
	for (const file of files) {
		const blob = await file.read();
		const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
		const version = [head[4], head[5], head[6], head[7]];
		if (levelSupport(version) !== 'migrate')
			continue;
		levels++;
		const started = performance.now();
		try {
			const level = await migrateLevel(blob);
			const { animations, keyframes, frames, notes } = level.report;
			console.log(`ok\t${basename(archive)}\t${file.path}\t${version.join('.')}\t${blob.size} -> ${level.file.size}\t` +
				`${((performance.now() - started) / 1000).toFixed(1)} s\t${animations} anims ${keyframes} -> ${frames} frames\t${notes.join(' ')}`);
		} catch (error) {
			failed++;
			console.log(`FAILED\t${basename(archive)}\t${file.path}\t${version.join('.')}\t${(error as Error).message}`);
		}
	}
}
console.log(`${levels} levels, ${failed} failed`);
