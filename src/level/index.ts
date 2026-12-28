// Levels of older TombEngine versions, rewritten in the layout the web engine (2.0.2) reads.

import { compareVersions } from '../changes.ts';
import { LevelDataError } from './bytes.ts';
import { copyBlock, HEADER_SIZE, openContainer, readBlock, writeBlock, type LevelContainer, type LevelVersion } from './container.ts';
import { OLD_LAYOUTS, splitLevel1_5, type LevelBlocks, type OldLayout } from './from-1.5.ts';
import { migrateGeometryBlock1_8 } from './from-1.8.ts';
import { migrateGeometryBlock1_9, migrateMediaBlock1_9 } from './from-1.9.ts';
import { migrateGeometryBlock1_10 } from './from-1.10.ts';
import { migrateDynamicBlock, migrateGeometryBlock, type MigrationReport } from './from-1.11.ts';
import { fillNormalMaps } from './normal-maps.ts';

export { LevelDataError } from './bytes.ts';
export type { MigrationReport } from './from-1.11.ts';
export { kindFromHead as containerFromHead, HEAD_SIZE as LEVEL_HEAD_SIZE } from './container.ts';

// The version migrated levels say they were made for. Its last number, which no TombEngine reads
// and Tomb Editor leaves at 0, tells the web engine what else to do as the level's own version did
// (Specific/level.cpp).
const MIGRATED_VERSION: LevelVersion = [2, 0, 2, 0];

// Faces whose directions in the level file are nothing or not a number, which Tomb Editor writes
// for some in most levels, got no light from lamps and the sun up to TombEngine 1.10.0. Since
// 1.10.1 they are lit as if they faced the camera, which shows as bright patches in a level its
// author made without that light.
const UNLIT_FACES = 0x80;

function migratedVersion(unlitFaces: boolean): LevelVersion {
	const [major, minor, patch, revision] = MIGRATED_VERSION;
	return [major, minor, patch, unlitFaces ? revision | UNLIT_FACES : revision];
}

// Whether the TombEngine a game came with leaves those faces unlit. Its shaders tell, which every
// release has as text beside the program: the function that gives such a face a direction is in them
// since 1.10.1. The version of a level only says which Tomb Editor made it: levels of 1.10.0 came
// with 1.10.1, and one game's of 1.11.1 with a 1.11.1 its author gave 1.10.0's shaders.
export function leavesFacesUnlit(shaders: Iterable<string>, level: readonly number[]): boolean {
	const sources = [...shaders];
	return sources.length > 0 ? !sources.some(source => source.includes('EnsureNormal')) : compareVersions(level.join('.'), '1.10.1') < 0;
}

export interface MigrateOptions {
	// See leavesFacesUnlit; left out, the level's version decides.
	unlitFaces?: boolean;
}

// How a level can be migrated, from its container alone (a few bytes, but from all over the
// file; containerFromHead mostly knows from the first ones): from the three
// blocks of 1.6 and later, the one of 1.5 and earlier ('single'), or not (null).
export async function migratableContainer(file: Blob): Promise<'blocks' | 'single' | null> {
	try {
		const container = await openContainer(file);
		return container.single ? 'single' : container.blocks.length === 3 ? 'blocks' : null;
	} catch (error) {
		if (error instanceof LevelDataError)
			return null;
		throw error;
	}
}

// Whether a level of this version (the Tomb Editor that made it) is read as it is (2.0), can be
// migrated (1.5 - 1.11: levels for TombEngine 1.0.0 to 1.5 say 1.5 to 1.7, those for 1.6 and
// 1.7 are laid out as 1.8's), or neither.
export function levelSupport(version: readonly number[]): 'as-is' | 'migrate' | 'unsupported' {
	if (version[0] === 2 && version[1] === 0)
		return 'as-is';
	if (version[0] === 1 && version[1] >= 5 && version[1] <= 11)
		return 'migrate';
	return 'unsupported';
}

export interface MigratedLevel {
	file: Blob;
	from: LevelVersion;
	// The layout its data had: some levels say 1.11 with 1.10's, or with that of its test builds.
	layout: '1.8' | '1.9' | '1.10' | '1.11 test build' | '1.11' | OldLayout;
	report: MigrationReport;
}

type Layout = Exclude<MigratedLevel['layout'], OldLayout>;

// The layouts of levels that say 1.10 or 1.11 but are in the container both had until 1.11's
// last weeks, the likeliest first. Tomb Editor's test builds of 1.11 wrote 1.11's animations
// (bb4a97555, December 2025) before its container for large levels and its flyby cameras
// (786908870 and b42d12141, end of February 2026).
const LAYOUTS_1_10: Layout[] = ['1.10', '1.11', '1.11 test build'];
const LAYOUTS_1_11: Layout[] = ['1.11', '1.11 test build', '1.10'];

function migrateBlocks(geometry: Uint8Array, dynamic: Uint8Array, layout: Layout, report: MigrationReport) {
	if (layout === '1.8')
		geometry = migrateGeometryBlock1_8(geometry);
	if (layout === '1.8' || layout === '1.9')
		geometry = migrateGeometryBlock1_9(geometry);
	if (layout === '1.8' || layout === '1.9' || layout === '1.10')
		geometry = migrateGeometryBlock1_10(geometry, report);
	const migrated = migrateGeometryBlock(geometry, report);
	// The third block didn't change from 1.8 to 1.11's test builds.
	const flybys = layout === '1.11' ? '1.11' : '1.10';
	return { geometry: migrated.data, dynamic: migrateDynamicBlock(dynamic, migrated.materials, report, flybys) };
}

// A level of 1.5 or earlier: its one block split into 1.6's three, in the layout (old ones
// newest first) whose walk ends where the data does, then migrated as a level of 1.8.
async function migrateOldLevel(file: Blob, container: LevelContainer, unlitFaces: boolean): Promise<MigratedLevel> {
	const data = await readBlock(file, container.blocks[0]);
	let failure: unknown = null;
	for (const layout of OLD_LAYOUTS) {
		const report: MigrationReport = { notes: [], animations: 0, keyframes: 0, frames: 0 };
		let split: LevelBlocks;
		let blocks;
		try {
			split = splitLevel1_5(data, layout);
			blocks = migrateBlocks(split.geometry, split.dynamic, '1.8', report);
		} catch (error) {
			if (!(error instanceof LevelDataError))
				throw error;
			failure ??= error;
			continue;
		}

		const media = await fillNormalMaps(split.media);
		if (media.filled > 0)
			report.notes.push('Textures without a normal map have the flat one now (Tomb Editor left it empty for TombEngine 1.0).');

		// The header gains the level hash 1.6 added (to tell a changed file on a fast reload).
		const header = new Uint8Array(HEADER_SIZE);
		header.set(container.header.subarray(0, 12));
		header.set(migratedVersion(unlitFaces), 4);
		new DataView(header.buffer).setUint32(12, levelHash(data), true);
		const parts = [header, writeBlock(migrateMediaBlock1_9(media.data)), writeBlock(blocks.geometry), writeBlock(blocks.dynamic)];
		report.notes.push(`The level was laid out as those of TombEngine ${OLD_LAYOUT_RELEASES[layout]} are.`);
		return { file: new Blob(parts), from: container.version, layout, report };
	}
	throw failure;
}

const OLD_LAYOUT_RELEASES: Record<OldLayout, string> = { '1.0.0': '1.0.0', '1.0.2': '1.0.1 to 1.0.5', '1.0.6': '1.0.6', '1.0.7': '1.0.7 to 1.2', '1.3': '1.3 to 1.5' };

// FNV-1a of the data's length and first megabyte.
function levelHash(data: Uint8Array): number {
	let hash = 0x811c9dc5 ^ data.length;
	for (let i = 0; i < Math.min(data.length, 1 << 20); i++)
		hash = Math.imul(hash ^ data[i], 0x01000193);
	return hash >>> 0;
}

export async function migrateLevel(file: Blob, options: MigrateOptions = {}): Promise<MigratedLevel> {
	const container = await openContainer(file);
	const from = container.version;
	const unlitFaces = options.unlitFaces ?? leavesFacesUnlit([], from);
	if (levelSupport(from) !== 'migrate')
		throw new LevelDataError(`Levels of TombEngine ${from.join('.')} can't be migrated.`);
	if (container.single)
		return migrateOldLevel(file, container, unlitFaces);
	if (container.blocks.length !== 3)
		throw new LevelDataError(`The level has ${container.blocks.length} blocks, not 3.`);

	const [media, geometryBlock, dynamicBlock] = container.blocks;
	const geometry = await readBlock(file, geometryBlock);
	const dynamic = await readBlock(file, dynamicBlock);

	// The layout its version says, else, in a 1.10 container, the others it may have.
	const said: Layout = from[1] <= 8 ? '1.8' : from[1] === 9 ? '1.9' : from[1] === 10 ? '1.10' : '1.11';
	const layouts: Layout[] = (said === '1.10' || said === '1.11') && geometryBlock.sizesSize === 8 ? (said === '1.10' ? LAYOUTS_1_10 : LAYOUTS_1_11) : [said];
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
		header.set(migratedVersion(unlitFaces), 4);
		const mediaOut = layout === '1.8' || layout === '1.9' ? writeBlock(migrateMediaBlock1_9(await readBlock(file, media))) : copyBlock(file, media);
		const parts = [header, mediaOut, writeBlock(blocks.geometry), writeBlock(blocks.dynamic)];
		if (layout !== said)
			report.notes.push(`The level says TombEngine ${from.join('.')} but has the layout of ${layout === '1.11 test build' ? 'a test build of 1.11' : layout}.`);
		return { file: new Blob(parts), from, layout, report };
	}
	throw failure;
}
