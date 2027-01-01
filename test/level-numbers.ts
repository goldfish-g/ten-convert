// Which things the levels of the given game archives have, with the numbers (OCB) their authors
// gave them: to find the games a change shown by test/object-numbers.ts concerns. A line for each
// object of a level: archive, level, its version, the object, and its numbers with how many
// things have each.
//
//   node test/level-numbers.ts [--object PULLEY,TEETH_SPIKES] [--below 1.9] <archive.zip ...>

import { basename } from 'node:path';
import { OLD_LAYOUTS, splitLevel1_5 } from '../src/level/from-1.5.ts';
import { ByteReader } from '../src/level/bytes.ts';
import { openContainer, readBlock } from '../src/level/container.ts';
import { readItems } from '../src/level/old-numbers.ts';
import { compareVersions } from '../src/changes.ts';
import { keptNumbers } from './object-numbers.ts';
import { readZip } from './zip.ts';

const names = new Map(keptNumbers().get('the numbers of the objects')!.map(line => line.split(' = ')).map(([name, number]) => [Number(number), name.replace(/^ID_/, '')]));
const archives = process.argv.slice(2);
const option = (name: string) => archives[0] === name ? archives.splice(0, 2)[1] : undefined;
const wanted = option('--object')?.split(',');
const below = option('--below');

async function itemsOfLevel(level: Blob) {
	const container = await openContainer(level);
	const version = container.version.slice(0, 3).join('.');
	if (!container.single)
		return { version, items: readItems(new ByteReader(await readBlock(level, container.blocks[2]))) };
	const data = await readBlock(level, container.blocks[0]);
	for (const layout of OLD_LAYOUTS) {
		try {
			return { version, items: readItems(new ByteReader(splitLevel1_5(data, layout).dynamic)) };
		} catch {
			// Laid out in another way.
		}
	}
	throw new Error('laid out in no way known');
}

for (const archive of archives) {
	for (const file of (await readZip(archive)).filter(file => /\.ten$/i.test(file.path))) {
		const about = `${basename(archive)}\t${basename(file.path.replaceAll('\\', '/'))}`;
		try {
			const { version, items } = await itemsOfLevel(await file.read());
			if (below !== undefined && compareVersions(version, below) >= 0)
				continue;
			const counts = new Map<string, Map<number, number>>();
			for (const { object, number } of items) {
				const name = names.get(object) ?? String(object);
				const numbers = counts.get(name) ?? new Map<number, number>();
				counts.set(name, numbers.set(number, (numbers.get(number) ?? 0) + 1));
			}
			for (const [name, numbers] of [...counts].filter(([name]) => wanted?.includes(name) ?? true).sort())
				console.log(`${about}\t${version}\t${name}\t${[...numbers].sort(([a], [b]) => a - b).map(([number, count]) => `${number} x${count}`).join(', ')}`);
		} catch (error) {
			console.log(`${about}\tFAILED: ${(error as Error).message}`);
		}
	}
}
