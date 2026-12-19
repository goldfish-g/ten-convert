// Converts every archive of a corpus folder (<level id>.zip) without writing anything,
// and reports one line a game.
//
// Videos are planned (the notes say what each needs) but not converted, as nothing reads
// them.
//
//   node test/convert-corpus.ts <tenshaderc.mjs> <corpus folder> [level id ...]

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { convertGame, UnplayableGameError } from '../src/game.ts';
import { loadShaderPack, ShaderCompiler, type ShaderPack, type TenShaderc } from '../src/shaders/index.ts';
import { readZip } from './zip.ts';

const [modulePath, corpus, ...only] = process.argv.slice(2);
let pack: Promise<ShaderPack> | null = null;
let compiler: Promise<ShaderCompiler> | null = null;
const options = {
	shaderPack: () => (pack ??= loadShaderPack(readFileSync(new URL('../data/shader-history.json.gz', import.meta.url)))),
	shaderCompiler: () => (compiler ??= (async () => new ShaderCompiler(await ((await import(resolve(modulePath))).default as () => Promise<TenShaderc>)()))()),
	tenVideo: () => Promise.reject(new Error('Videos aren\'t converted here.')),
};

const counts = { playable: 0, unplayable: 0 };
for (const name of readdirSync(corpus).filter(name => name.endsWith('.zip')).sort()) {
	const id = name.slice(0, -4);
	if (only.length > 0 && !only.includes(id))
		continue;
	const started = performance.now();
	try {
		const game = await convertGame(await readZip(join(corpus, name)), options);
		const size = game.files.reduce((sum, file) => sum + file.size, 0) / 1e6;
		const videos = game.files.filter(file => file.video);
		const ported = game.shaders.filter(report => report.status !== 'stock' && report.status !== 'unused').map(report => `${report.file} ${report.status}`);
		console.log(`${id} PLAYABLE TEN ${game.version}, ${game.files.length} files, ${size.toFixed(0)} MB, ` +
			`${videos.length} videos${ported.length ? ', shaders: ' + ported.join(', ') : ''}${game.notes.length ? ' | ' + game.notes.join(' ') : ''} ` +
			`(${Math.round(performance.now() - started)} ms)`);
		counts.playable++;
	} catch (error) {
		if (!(error instanceof UnplayableGameError))
			throw error;
		console.log(`${id} unplayable: ${error.message}`);
		counts.unplayable++;
	}
}
console.log(`${counts.playable} playable, ${counts.unplayable} unplayable`);
