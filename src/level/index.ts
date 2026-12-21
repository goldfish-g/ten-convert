// Levels of older TombEngine versions, rewritten in the layout the web engine (2.0.2) reads.

import { LevelDataError } from './bytes.ts';
import { copyBlock, HEADER_SIZE, openContainer, readBlock, writeBlock, type LevelVersion } from './container.ts';
import { migrateGeometryBlock1_8 } from './from-1.8.ts';
import { migrateGeometryBlock1_9, migrateMediaBlock1_9 } from './from-1.9.ts';
import { migrateGeometryBlock1_10 } from './from-1.10.ts';
import { migrateDynamicBlock, migrateGeometryBlock, type MigrationReport } from './from-1.11.ts';

export { LevelDataError } from './bytes.ts';
export type { MigrationReport } from './from-1.11.ts';

// The version migrated levels say they were made for.
const MIGRATED_VERSION: LevelVersion = [2, 0, 2, 0];

// Whether a level can be migrated, from its container alone (a few bytes read): levels for
// TombEngine 1.5 and earlier, some of which say 1.6 or 1.7, have one of another kind.
export async function canMigrate(file: Blob): Promise<boolean> {
	try {
		return (await openContainer(file)).blocks.length === 3;
	} catch (error) {
		if (error instanceof LevelDataError)
			return false;
		throw error;
	}
}

// Whether a level of this version is read as it is (2.0), can be migrated (1.6 - 1.11: levels of 1.6 and 1.7 are laid out as 1.8's), or neither.
export function levelSupport(version: readonly number[]): 'as-is' | 'migrate' | 'unsupported' {
	if (version[0] === 2 && version[1] === 0)
		return 'as-is';
	if (version[0] === 1 && version[1] >= 6 && version[1] <= 11)
		return 'migrate';
	return 'unsupported';
}

export interface MigratedLevel {
	file: Blob;
	from: LevelVersion;
	// The layout its data had: some levels say 1.11 with 1.10's.
	layout: '1.8' | '1.9' | '1.10' | '1.11';
	report: MigrationReport;
}

type Layout = MigratedLevel['layout'];

function migrateBlocks(geometry: Uint8Array, dynamic: Uint8Array, layout: Layout, report: MigrationReport) {
	if (layout === '1.8')
		geometry = migrateGeometryBlock1_8(geometry);
	if (layout === '1.8' || layout === '1.9')
		geometry = migrateGeometryBlock1_9(geometry);
	if (layout !== '1.11')
		geometry = migrateGeometryBlock1_10(geometry, report);
	const migrated = migrateGeometryBlock(geometry, report);
	// The third block didn't change from 1.8 to 1.10.
	const flybys = layout === '1.11' ? '1.11' : '1.10';
	return { geometry: migrated.data, dynamic: migrateDynamicBlock(dynamic, migrated.materials, report, flybys) };
}

export async function migrateLevel(file: Blob): Promise<MigratedLevel> {
	const container = await openContainer(file);
	const from = container.version;
	if (levelSupport(from) !== 'migrate')
		throw new LevelDataError(`Levels of TombEngine ${from.join('.')} can't be migrated.`);
	if (container.blocks.length !== 3)
		throw new LevelDataError(`The level has ${container.blocks.length} blocks, not 3.`);

	const [media, geometryBlock, dynamicBlock] = container.blocks;
	const geometry = await readBlock(file, geometryBlock);
	const dynamic = await readBlock(file, dynamicBlock);

	// The layout its version says, else, in a 1.10 container, the other one.
	const said: Layout = from[1] <= 8 ? '1.8' : from[1] === 9 ? '1.9' : from[1] === 10 ? '1.10' : '1.11';
	const layouts: Layout[] = (said === '1.10' || said === '1.11') && geometryBlock.sizesSize === 8 ? [said, said === '1.10' ? '1.11' : '1.10'] : [said];
	let failure: unknown = null;
	for (const layout of layouts) {
		const report: MigrationReport = { notes: [], animations: 0, keyframes: 0, frames: 0 };
		let blocks;
		try {
			blocks = migrateBlocks(geometry, dynamic, layout, report);
		} catch (error) {
			if (!(error instanceof LevelDataError))
				throw error;
			failure ??= error;
			continue;
		}

		// Textures and sounds didn't change after 1.9: their block is copied as it is (and before,
		// the same in 1.8 and 1.9, made the layout of 1.10, compressed again).
		const header = container.header.slice(0, HEADER_SIZE);
		header.set(MIGRATED_VERSION, 4);
		const mediaOut = layout === '1.8' || layout === '1.9' ? writeBlock(migrateMediaBlock1_9(await readBlock(file, media))) : copyBlock(file, media);
		const parts = [header, mediaOut, writeBlock(blocks.geometry), writeBlock(blocks.dynamic)];
		if (layout !== said)
			report.notes.push(`The level says TombEngine ${from.join('.')} but has ${layout}'s layout.`);
		return { file: new Blob(parts), from, layout, report };
	}
	throw failure;
}
