// The texts an author gave a game: readme, credits, manual. Whoever passes a game on passes
// them on too (some authors make that a condition), so the package keeps them, in a folder of
// their own. The engine reads none of them.

import type { GameFile } from './game.ts';

export const DOCUMENTS_FOLDER = 'Documents';

const SUFFIXES = /\.(?:txt|md|rtf|pdf|docx?|odt|html?)$/i;

// Folders of the engine, whose texts are notes to itself, the sources of shaders and scripts,
// and subtitles.
const ENGINE_FOLDERS = /^(?:audio|bin|data|fmv|logs|save|screens|screenshots|scripts|shaders|textures)\//i;

// What a player should see first: the readme, then what else says it is one.
const FIRST = [/read[ _.-]*me/i, /lies[ _.-]*mich|lisez[ _.-]*moi|important|information/i];

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

// The documents of an archive whose game is in the folder `root`, by the path each gets in the
// package, readmes first. Most lie beside the game's folder, not in it.
export function documentsOf(archive: GameFile[], root: string): Map<string, GameFile> {
	const found = archive.filter(({ path, size }) => {
		const inGame = path.startsWith(root) ? path.slice(root.length) : '';
		return size > 0 && SUFFIXES.test(path) && !ENGINE_FOLDERS.test(inGame);
	});
	const rank = ({ path }: GameFile) => {
		const at = FIRST.findIndex(name => name.test(nameOf(path)));
		return at < 0 ? FIRST.length : at;
	};
	const depth = ({ path }: GameFile) => path.split('/').length;
	found.sort((a, b) => rank(a) - rank(b) || depth(a) - depth(b) || a.path.localeCompare(b.path));

	const documents = new Map<string, GameFile>();
	const taken = new Set<string>();
	for (const file of found) {
		// Two of one name, say in a folder for each language, are told apart by a number.
		const name = nameOf(file.path);
		const dot = name.lastIndexOf('.');
		let path = `${DOCUMENTS_FOLDER}/${name}`;
		for (let i = 2; taken.has(path.toLowerCase()); i++)
			path = `${DOCUMENTS_FOLDER}/${name.slice(0, dot)} (${i})${name.slice(dot)}`;
		taken.add(path.toLowerCase());
		documents.set(path, file);
	}
	return documents;
}
