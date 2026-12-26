// Whether the first bytes of a level tell the same of its layout as all of it: for every level
// of the archives. The converter goes by the first bytes, so it needs not unpack a level to
// find out what it is.
//
//   node test/level-heads.ts <archive.zip ...>

import { basename } from 'node:path';
import { containerFromHead, LEVEL_HEAD_SIZE, levelSupport, migratableContainer } from '../src/level/index.ts';
import { readZip } from './zip.ts';

const counts = new Map<string, number>();
let wrong = 0;
for (const path of process.argv.slice(2)) {
	let headTime = 0, wholeTime = 0;
	for (const file of await readZip(path)) {
		if (!/\.(ten|trc)$/i.test(file.path))
			continue;
		let started = performance.now();
		const head = new Uint8Array(await (await file.head!(LEVEL_HEAD_SIZE)).arrayBuffer());
		const told = containerFromHead(head, file.size);
		headTime += performance.now() - started;
		started = performance.now();
		const level = await file.read();
		const found = await migratableContainer(level);
		wholeTime += performance.now() - started;

		const same = Buffer.compare(head, new Uint8Array(await level.slice(0, LEVEL_HEAD_SIZE).arrayBuffer())) === 0;
		const support = levelSupport([head[4], head[5], head[6]]);
		const result = !same ? 'other bytes' : told === found ? 'same' : told === null ? 'not told' : 'WRONG';
		if (!same || result === 'WRONG') {
			wrong++;
			console.log(`${basename(path)} ${file.path}: ${result}, first bytes ${told}, whole level ${found} (${support})`);
		}
		const key = `${support}, ${found}: ${result}`;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	console.log(`${basename(path)}: ${Math.round(headTime)} ms instead of ${Math.round(wholeTime)} ms`);
}
for (const [key, count] of [...counts].sort())
	console.log(`${count} levels, ${key}`);
process.exit(wrong > 0 ? 1 : 0);
