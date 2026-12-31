// Converts a TombEngine game, as its archive holds it, into a package the web engine plays.
//
// Files are given and passed on as entries read only when asked, as the archive reader
// lists them: games reach two gigabytes, which can't be held in a phone's memory, and
// most files go into the package unchanged.

import { containerFromHead, LEVEL_HEAD_SIZE, LevelDataError, levelSupport, madeFor, migratableContainer, migrateLevel, type MigrationReport } from './level/index.ts';
import { compareVersions, type GameTraits } from './changes.ts';
import { documentsOf } from './documents.ts';
import { hasOnlinePlay, unpackedSize, type GameNeeds } from './needs.ts';
import { needsNewerEngine, NEWER_ENGINE } from './newer-engine.ts';
import { needsOwnEngine, OWN_ENGINE } from './own-engine.ts';
import { engineOfOldLevels, migratedGameflow, migratedSettings, renamedNames } from './scripts.ts';
import { buildGameShaders, type FileReport, type ShaderCompiler, type ShaderPack } from './shaders/index.ts';
import { convertVideo, encoded, encodedSize, isShown, keptVideo, openVideo, planVideo, type VideoPlan } from './video/index.ts';
import type { TenVideoModule } from './video/tenvideo.ts';

// A file of the archive, or of the package made from it.
export interface GameFile {
	// Path with forward slashes: in the archive, or in the package (from the game's root).
	path: string;
	size: number;
	read(): Promise<Blob>;
	// Its first bytes alone, from archive readers that can give them without unpacking the rest.
	head?(bytes: number): Promise<Blob>;
}

export interface PackageFile extends GameFile {
	// A video, which the page may stream instead of putting into the engine's files.
	video: boolean;
	// A video that isn't in the package as it was in the archive, and what is done with it when it
	// is read: until then, size is an estimate.
	converted?: VideoPlan;
	// A level of this older TombEngine version, migrated to the web engine's when read: until
	// then, size is an estimate.
	migratedFrom?: string;
}

export interface ConvertOptions {
	// Loaded only for games that edited their shaders.
	shaderPack(): Promise<ShaderPack>;
	shaderCompiler(): Promise<ShaderCompiler>;
	// The video transcoder in WebAssembly, loaded only when a video needs it and the browser's
	// codecs can't (or webCodecs is false).
	tenVideo(): Promise<TenVideoModule>;
	webCodecs?: boolean;
	// Whether the browser shows a video, at this size: showsVideo of video/shows.ts, which runs in
	// the page. A video it doesn't show is encoded again. Without it H.264 is taken to be shown.
	showsVideo?(video: Blob, width: number, height: number): Promise<boolean>;
	onStep?(label: string): void;
	// Share of a video converted (0..1), as the package file is read.
	onVideoProgress?(path: string, fraction: number): void;
	// What migrating a level found, once it is read.
	onLevelMigrated?(path: string, report: MigrationReport): void;
}

export interface ConvertedGame {
	// Where the game is in the archive ('' for its top).
	root: string;
	// TombEngine version the game's levels were made with (the newest of them).
	version: string;
	files: PackageFile[];
	// What the player may want to know, in sentences.
	notes: string[];
	shaders: FileReport[];
	// The author's documents among the files, by path, the readme first. They are for the
	// player to read; the engine needs none of them.
	documents: string[];
	// What to keep with the game, to tell later whether a newer converter makes it better.
	traits: GameTraits;
	// What it needs that not every device or page has.
	needs: GameNeeds;
}

// A game the web engine can't play, with the reason for the player.
export class UnplayableGameError extends Error {}

// Folders and files only the Windows build uses, or the editor.
const WINDOWS_FOLDERS = new Set(['bin', 'logs']);
const WINDOWS_SUFFIXES = ['.exe', '.dll', '.pdb', '.cso', '.ilk', '.lib', '.exp'];
const IGNORED_NAMES = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
const ARCHIVE_SUFFIXES = ['.zip', '.rar', '.7z', '.tar', '.gz'];
const SHADER_SUFFIXES = ['.hlsl', '.hlsli', '.fx', '.h'];
const LEVEL_SUFFIXES = ['.ten', '.trc'];
const VIDEO_SUFFIXES = ['.mp4', '.mkv', '.avi', '.webm', '.wmv', '.mov', '.m4v', '.mpg', '.mpeg', '.ogv', '.flv'];

// The level format the web engine reads: TombEngine 2.0.
// Migrated levels grow a little: their animations hold every frame.
const MIGRATED_LEVEL_GROWTH = 1.05;

const COMPILED_SHADERS = 'Shaders/WebGL.tenshaders';

function hasSuffix(path: string, suffixes: string[]): boolean {
	const lower = path.toLowerCase();
	return suffixes.some(suffix => lower.endsWith(suffix));
}

// The folder holding Scripts/Gameflow.lua: where the engine runs a game from.
function findRoot(files: GameFile[]): string {
	const roots = files
		.map(file => file.path)
		.filter(path => path.toLowerCase().endsWith('scripts/gameflow.lua'))
		.map(path => path.slice(0, path.length - 'scripts/gameflow.lua'.length))
		.filter(root => root === '' || root.endsWith('/'));
	if (roots.length === 0)
		throw new UnplayableGameError('This is not a TombEngine game: it has no Scripts/Gameflow.lua.');

	// Several: the one with the most levels beside it.
	const levelCount = (root: string) => files.filter(file =>
		file.path.startsWith(root) && hasSuffix(file.path, LEVEL_SUFFIXES)).length;
	return roots.sort((a, b) => levelCount(b) - levelCount(a) || a.length - b.length)[0];
}

// What a level file starts with. Unpacking all of it for that takes seconds for a large level.
async function levelHead(file: GameFile): Promise<Uint8Array> {
	const head = file.head !== undefined ? await file.head(LEVEL_HEAD_SIZE) : (await file.read()).slice(0, LEVEL_HEAD_SIZE);
	return new Uint8Array(await head.arrayBuffer());
}

// TombEngine version of a level, from its header: "TEN", then the version's bytes.
function levelVersion(head: Uint8Array): [number, number, number] | null {
	if (head.length < 8 || head[0] !== 0x54 || head[1] !== 0x45 || head[2] !== 0x4e)
		return null;
	return [head[4], head[5], head[6]];
}

const baseName = (path: string) => path.replace(/\\/g, '/').split('/').pop()!.toLowerCase();

// Level files a game flow script names: string literals ending in .ten or .trc, as paths
// from the game's root in lower case.
function levelsNamedIn(script: string): Set<string> {
	const names = new Set<string>();
	for (const match of script.matchAll(/["']([^"'\n]*\.(?:ten|trc))["']/gi))
		names.add(match[1].replace(/\\+/g, '/').replace(/^\.?\/+/, '').toLowerCase());
	return names;
}

// Whether a game flow names a level file: by its path, or by its name alone.
function isNamed(named: Set<string>, path: string): boolean {
	const lower = path.toLowerCase();
	return named.has(lower) || named.has(baseName(lower));
}

const versionText = (version: [number, number, number]) => version.join('.');

// A video as the package holds it: as it was sent, or made playable when read, named .mp4 (the
// web engine finds "X.mkv" as "X.mp4"). Here its container's metadata is read, and the browser
// tries the ones that stay as they are; one whose container changes is tried once it has.
async function packageVideo(file: GameFile, paths: Set<string>, options: ConvertOptions):
	Promise<{ file: PackageFile; converted?: string; unplayable?: string }> {
	const blob = await file.read();
	const input = openVideo(blob);
	const shown = { shows: options.showsVideo };
	let plan: VideoPlan;
	try {
		plan = await planVideo(input, blob.size);
	} catch {
		return { file: { ...file, video: true }, unplayable: `${file.path} (a format the converter can't read)` };
	} finally {
		input.dispose();
	}
	if (plan.action === 'unsupported')
		return { file: { ...file, video: true }, unplayable: `${file.path} (${plan.reason})` };
	if (plan.action === 'keep' || plan.action === 'square') {
		const kept = await keptVideo(blob, plan);
		if (kept === null || !await isShown(kept, plan, shown))
			plan = encoded(plan, plan.unsure ? 'HEVC' : `${plan.reason}, not shown by this browser`);
	}
	if (plan.action === 'keep')
		return { file: { ...file, video: true } };
	if (plan.action === 'square') {
		// Set once more when read, as holding on to each video takes room.
		const read = async () => (await keptVideo(await file.read(), plan))!;
		return { file: { ...file, video: true, converted: plan, read }, converted: `${file.path} (${plan.reason}, now as stored)` };
	}

	// Named .mp4, unless the game has a file of that name already.
	const mp4 = file.path.replace(/\.[^./]+$/, '.mp4');
	const path = mp4.toLowerCase() !== file.path.toLowerCase() && paths.has(mp4.toLowerCase()) ? file.path : mp4;
	const size = plan.action === 'remux' ? blob.size : encodedSize(plan.source.duration, blob.size);
	const read = async () => (await convertVideo(await file.read(), plan, {
		...shown,
		tenVideo: options.tenVideo,
		webCodecs: options.webCodecs,
		onProgress: fraction => options.onVideoProgress?.(path, fraction),
	})).blob;
	const change = plan.action === 'remux' ? `${plan.reason}, now MP4` : `${plan.reason}, now H.264 ${plan.width}x${plan.height}`;
	return { file: { path, size, video: true, converted: plan, read }, converted: `${file.path} (${change})` };
}

// A level of an older TombEngine, migrated when read (once). One whose layout isn't the one
// its version had (a few games were made with test builds) makes the game unplayable then.
function packageMigratedLevel(file: GameFile, from: string, options: ConvertOptions, shaders: ReadonlyMap<string, string>): PackageFile {
	let result: Promise<Blob> | null = null;
	const read = () => result ??= (async () => {
		let level;
		try {
			level = await migrateLevel(await file.read(), { madeFor: madeFor(shaders, from.split('.').map(Number)) });
		} catch (error) {
			if (error instanceof LevelDataError)
				throw new UnplayableGameError(`The level ${file.path} (TombEngine ${from}) isn't laid out as its version's levels are, so it can't be brought to this TombEngine (${error.message})`);
			throw error;
		}
		options.onLevelMigrated?.(file.path, level.report);
		return level.file;
	})();
	return { path: file.path, size: Math.round(file.size * MIGRATED_LEVEL_GROWTH), video: false, migratedFrom: from, read };
}

export async function convertGame(archive: GameFile[], options: ConvertOptions): Promise<ConvertedGame> {
	const step = options.onStep ?? (() => {});
	const notes: string[] = [];

	step('Finding the game');
	const files = archive.map(file => ({ ...file, path: file.path.replace(/\\/g, '/') }));
	const root = findRoot(files);
	const inGame = files
		.filter(file => file.path.startsWith(root) && !file.path.endsWith('/'))
		.map(file => ({ ...file, path: file.path.slice(root.length) }));

	step('Reading its levels');
	const allLevels = inGame.filter(file => hasSuffix(file.path, LEVEL_SUFFIXES));
	if (allLevels.length === 0)
		throw new UnplayableGameError('This game has no levels.');

	// The levels the game flow names are the ones the game loads; others are leftovers,
	// which stay in the package but don't decide whether the game plays.
	const gameflow = inGame.find(file => file.path.toLowerCase() === 'scripts/gameflow.lua')!;
	const flow = new TextDecoder('latin1').decode(await (await gameflow.read()).arrayBuffer());
	const named = levelsNamedIn(flow);
	let levels = allLevels.filter(file => isNamed(named, file.path));
	if (levels.length === 0)
		levels = allLevels;
	const unused = allLevels.filter(file => !levels.includes(file));
	if (unused.length > 0)
		notes.push(`Levels the game flow doesn't name were kept but not checked: ${unused.map(file => file.path).join(', ')}.`);

	// Levels are read only by their header; a large game's are gigabytes. Those of TombEngine
	// 1.11 are migrated when read.
	let newest: [number, number, number] | null = null;
	// The newest of levels laid out as 1.6's and later, whose version is the engine's (levels
	// of 1.5 and earlier say the version of Tomb Editor that made them, 1.5 to 1.7).
	let newestLaidOut: [number, number, number] | null = null;
	const newer = (version: number[], than: number[] | null) => than === null || version[0] * 65536 + version[1] * 256 + version[2] > than[0] * 65536 + than[1] * 256 + than[2];
	const tooOld: string[] = [];
	const toMigrate = new Map<string, string>();
	const levelVersions = new Set<string>();
	let largestLevel = 0;
	for (const level of levels) {
		const head = await levelHead(level);
		largestLevel = Math.max(largestLevel, unpackedSize(head, level.size));
		const version = levelVersion(head);
		if (version === null) {
			tooOld.push(`${level.path} (an early TombEngine format)`);
			continue;
		}
		levelVersions.add(versionText(version));
		if (newer(version, newest))
			newest = version;
		const support = levelSupport(version);
		const container = support === 'migrate' ? containerFromHead(head, level.size) ?? await migratableContainer(await level.read()) : null;
		const laidOut = support === 'as-is' || container === 'blocks';
		if (laidOut && newer(version, newestLaidOut))
			newestLaidOut = version;
		if (support === 'migrate' && container !== null)
			toMigrate.set(level.path, versionText(version));
		else if (support === 'migrate')
			tooOld.push(`${level.path} (older than TombEngine 1.0.2, though it says ${versionText(version)})`);
		else if (support === 'unsupported')
			tooOld.push(`${level.path} (TombEngine ${versionText(version)})`);
	}
	if (needsOwnEngine(flow, [...levelVersions]))
		throw new UnplayableGameError(OWN_ENGINE);
	if (tooOld.length > 0) {
		throw new UnplayableGameError(`This game was made with an older TombEngine, whose levels can't be played yet: ` +
			tooOld.slice(0, 3).join(', ') + (tooOld.length > 3 ? ` and ${tooOld.length - 3} more` : '') + '.');
	}

	const scripts = inGame.filter(file => hasSuffix(file.path, ['.lua']))
		.map(file => ({ path: file.path, text: async () => (await file.read()).text() }));
	if (await needsNewerEngine([...levelVersions], scripts))
		throw new UnplayableGameError(NEWER_ENGINE);

	const documents = documentsOf(files, root);
	const documentPaths = new Set([...documents.values()].map(file => file.path));

	// What the browser doesn't use: the Windows build, the editor's leftovers, archives.
	const kept: GameFile[] = [];
	const shaderSources = new Map<string, GameFile>();
	// Their texts, there before any level is read.
	const sources = new Map<string, string>();
	const archives: string[] = [];
	for (const file of inGame) {
		const parts = file.path.split('/');
		const lower = file.path.toLowerCase();
		const name = parts[parts.length - 1].toLowerCase();

		// These go into a folder of their own.
		if (documentPaths.has(root + file.path))
			continue;
		if (parts.length > 1 && parts[0].toLowerCase() === 'shaders') {
			// The game's shaders are ported and compiled below; their sources aren't loaded.
			if (parts.length === 2 && hasSuffix(lower, SHADER_SUFFIXES))
				shaderSources.set(parts[1], file);
			continue;
		}
		if (parts.length > 1 && WINDOWS_FOLDERS.has(parts[0].toLowerCase()))
			continue;
		if (hasSuffix(lower, WINDOWS_SUFFIXES) || IGNORED_NAMES.has(name))
			continue;
		if (hasSuffix(lower, ARCHIVE_SUFFIXES)) {
			archives.push(file.path);
			continue;
		}
		kept.push(file);
	}
	if (archives.length > 0)
		notes.push(`Archives inside the game were left out: ${archives.join(', ')}.`);
	if (toMigrate.size > 0) {
		notes.push(`Levels made with an older TombEngine were brought to this one: ` +
			[...toMigrate].map(([path, from]) => `${path} (${from})`).join(', ') + '.');
	}

	step('Checking its videos');
	const packageFiles: PackageFile[] = [];
	const converted: string[] = [];
	const unplayable: string[] = [];
	const videoActions = new Set<string>();
	const paths = new Set(kept.map(file => file.path.toLowerCase()));
	for (const file of kept) {
		if (!hasSuffix(file.path, VIDEO_SUFFIXES)) {
			const from = toMigrate.get(file.path);
			if (from !== undefined) {
				packageFiles.push(packageMigratedLevel(file, from, options, sources));
				continue;
			}
			packageFiles.push({ ...file, video: false });
			continue;
		}
		const video = await packageVideo(file, paths, options);
		packageFiles.push(video.file);
		videoActions.add(video.file.converted?.action ?? (video.unplayable ? 'unsupported' : 'keep'));
		if (video.converted)
			converted.push(video.converted);
		if (video.unplayable)
			unplayable.push(video.unplayable);
	}
	if (converted.length > 0)
		notes.push(`Videos made playable here: ${converted.join(', ')}.`);
	if (unplayable.length > 0)
		notes.push(`Videos browsers may not play were kept as they are: ${unplayable.join(', ')}.`);

	// Names TombEngine renamed since, in the scripts of a game whose levels were migrated.
	if (toMigrate.size > 0) {
		const renamed: string[] = [];
		for (let i = 0; i < packageFiles.length; i++) {
			const file = packageFiles[i];
			if (!/^scripts\/.*\.lua$/i.test(file.path))
				continue;
			const script = renamedNames(new Uint8Array(await (await file.read()).arrayBuffer()));
			if (script === null)
				continue;
			const blob = new Blob([script]);
			packageFiles[i] = { path: file.path, size: blob.size, video: false, read: async () => blob };
			renamed.push(file.path);
		}
		if (renamed.length > 0)
			notes.push(`Names TombEngine renamed since the game's version were given its own in: ${renamed.join(', ')}.`);
	}

	// The engine version the game's scripts were written for: its newest level laid out as
	// 1.6's and later says it, else the newest of its older ones tells.
	const engineVersion = newestLaidOut ?? engineOfOldLevels(newest!);

	// Settings added since, set as the game's TombEngine played, and what scripts of 1.5 and
	// earlier had that became settings, for a game whose levels were migrated.
	if (toMigrate.size > 0) {
		const index = packageFiles.findIndex(file => file.path.toLowerCase() === 'scripts/settings.lua');
		const own = index >= 0 ? new Uint8Array(await (await packageFiles[index].read()).arrayBuffer()) : null;
		const blob = new Blob([migratedSettings(own, engineVersion)]);
		const file = { path: index >= 0 ? packageFiles[index].path : 'Scripts/Settings.lua', size: blob.size, video: false, read: async () => blob };
		if (index >= 0)
			packageFiles[index] = file;
		else
			packageFiles.push(file);

		const flowIndex = packageFiles.findIndex(file => file.path.toLowerCase() === 'scripts/gameflow.lua');
		const ownFlow = new Uint8Array(await (await packageFiles[flowIndex].read()).arrayBuffer());
		const flow = migratedGameflow(ownFlow, engineVersion);
		if (flow !== null) {
			const flowBlob = new Blob([flow]);
			packageFiles[flowIndex] = { path: packageFiles[flowIndex].path, size: flowBlob.size, video: false, read: async () => flowBlob };
		}
	}

	step('Porting its shaders');
	let shaders: FileReport[] = [];
	if (shaderSources.size > 0) {
		for (const [name, file] of shaderSources)
			sources.set(name, new TextDecoder('latin1').decode(await (await file.read()).arrayBuffer()));

		// The pack and the compiler are fetched only when a file isn't stock.
		const pack = await options.shaderPack();
		const built = await buildGameShaders(pack, () => options.shaderCompiler(), sources);
		shaders = built.reports;
		if (built.manifest !== null) {
			const blob = new Blob([built.manifest]);
			packageFiles.push({ path: COMPILED_SHADERS, size: blob.size, video: false, read: async () => blob });
		}

		const lost = shaders.flatMap(report => (report.edits ?? []).filter(edit => edit.status === 'lost').map(edit => ({ report, edit })));
		if (lost.length > 0) {
			notes.push(`${lost.length} change${lost.length > 1 ? 's' : ''} the author made to the engine's shaders ` +
				`(${[...new Set(lost.map(({ report }) => report.file))].join(', ')}) ` +
				`can't be made in this version of the engine, whose code there has changed.`);
		}
	}

	for (const [path, file] of documents)
		packageFiles.push({ ...file, path, video: false });
	packageFiles.sort((a, b) => a.path.localeCompare(b.path));
	return {
		root: root.replace(/\/$/, ''),
		version: versionText(newest!),
		files: packageFiles,
		notes,
		shaders,
		documents: [...documents.keys()],
		traits: {
			levels: [...levelVersions].sort(compareVersions),
			shaders: shaders.some(report => report.status !== 'stock' && report.status !== 'unused'),
			videos: [...videoActions].sort(),
			documents: documents.size > 0,
		},
		needs: { online: await hasOnlinePlay(scripts), largestLevel },
	};
}
