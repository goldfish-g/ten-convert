// Converts a TombEngine game, as its archive holds it, into a package the web engine plays.
//
// Files are given and passed on as entries read only when asked, as the archive reader
// lists them: games reach two gigabytes, which can't be held in a phone's memory, and
// most files go into the package unchanged.

import { buildGameShaders, type FileReport, type ShaderCompiler, type ShaderPack } from './shaders/index.ts';

// A file of the archive, or of the package made from it.
export interface GameFile {
	// Path with forward slashes: in the archive, or in the package (from the game's root).
	path: string;
	size: number;
	read(): Promise<Blob>;
}

export interface PackageFile extends GameFile {
	// A video, which the page may stream instead of putting into the engine's files.
	video: boolean;
}

export interface ConvertOptions {
	// Loaded only for games that edited their shaders.
	shaderPack(): Promise<ShaderPack>;
	shaderCompiler(): Promise<ShaderCompiler>;
	onStep?(label: string): void;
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
const ENGINE_LEVEL_MAJOR = 2;
const ENGINE_LEVEL_MINOR = 0;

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

// TombEngine version of a level file, from its header: "TEN", then the version's bytes.
async function levelVersion(file: GameFile): Promise<[number, number, number] | null> {
	const head = new Uint8Array(await (await file.read()).slice(0, 8).arrayBuffer());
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
	const named = levelsNamedIn(new TextDecoder('latin1').decode(await (await gameflow.read()).arrayBuffer()));
	let levels = allLevels.filter(file => isNamed(named, file.path));
	if (levels.length === 0)
		levels = allLevels;
	const unused = allLevels.filter(file => !levels.includes(file));
	if (unused.length > 0)
		notes.push(`Levels the game flow doesn't name were kept but not checked: ${unused.map(file => file.path).join(', ')}.`);

	// Levels are read only by their header; a large game's are gigabytes.
	let newest: [number, number, number] | null = null;
	const tooOld: string[] = [];
	for (const level of levels) {
		const version = await levelVersion(level);
		if (version === null) {
			tooOld.push(`${level.path} (an early TombEngine format)`);
			continue;
		}
		if (newest === null || version[0] * 65536 + version[1] * 256 + version[2] > newest[0] * 65536 + newest[1] * 256 + newest[2])
			newest = version;
		if (version[0] !== ENGINE_LEVEL_MAJOR || version[1] !== ENGINE_LEVEL_MINOR)
			tooOld.push(`${level.path} (TombEngine ${versionText(version)})`);
	}
	if (tooOld.length > 0) {
		throw new UnplayableGameError(`This game was made with an older TombEngine, whose levels can't be played yet: ` +
			tooOld.slice(0, 3).join(', ') + (tooOld.length > 3 ? ` and ${tooOld.length - 3} more` : '') + '.');
	}

	// What the browser doesn't use: the Windows build, the editor's leftovers, archives.
	const kept: GameFile[] = [];
	const shaderSources = new Map<string, GameFile>();
	const archives: string[] = [];
	for (const file of inGame) {
		const parts = file.path.split('/');
		const lower = file.path.toLowerCase();
		const name = parts[parts.length - 1].toLowerCase();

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

	step('Porting its shaders');
	let shaders: FileReport[] = [];
	const packageFiles: PackageFile[] = kept.map(file => ({ ...file, video: hasSuffix(file.path, VIDEO_SUFFIXES) }));
	if (shaderSources.size > 0) {
		const sources = new Map<string, string>();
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

	packageFiles.sort((a, b) => a.path.localeCompare(b.path));
	return { root: root.replace(/\/$/, ''), version: versionText(newest!), files: packageFiles, notes, shaders };
}
