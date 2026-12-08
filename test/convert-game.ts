// Converts a game's archive as the page would, and writes the package as a game of the
// test platform (ten-web): <out>/Engine/... and <out>/web-files.json. Without <out> it
// only reports.
//
//   node test/convert-game.ts <tenshaderc.mjs> <archive.zip> [out]

import { createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join, resolve } from 'node:path';
import { convertGame, UnplayableGameError } from '../src/game.ts';
import { loadShaderPack, ShaderCompiler, type TenShaderc } from '../src/shaders/index.ts';
import { readZip } from './zip.ts';

const [modulePath, archive, out] = process.argv.slice(2);
const options = {
	shaderPack: () => loadShaderPack(readFileSync(new URL('../data/shader-history.json.gz', import.meta.url))),
	shaderCompiler: async () => new ShaderCompiler(await ((await import(resolve(modulePath))).default as () => Promise<TenShaderc>)()),
	onStep: (label: string) => console.log(`  ${label}`),
};

const started = performance.now();
try {
	const game = await convertGame(await readZip(archive), options);
	const size = game.files.reduce((sum, file) => sum + file.size, 0);
	const videos = game.files.filter(file => file.video);
	console.log(`Root "${game.root}", TombEngine ${game.version}, ${game.files.length} files, ${(size / 1e6).toFixed(0)} MB` +
		` (${videos.length} videos), ${Math.round(performance.now() - started)} ms`);
	for (const report of game.shaders.filter(report => report.status !== 'stock'))
		console.log(`  shader ${report.file}: ${report.status}${report.target ? ' -> ' + report.target : ''}`);
	for (const note of game.notes)
		console.log(`  note: ${note}`);

	if (out) {
		rmSync(out, { recursive: true, force: true });
		for (const file of game.files) {
			const path = join(out, 'Engine', file.path);
			mkdirSync(dirname(path), { recursive: true });
			await pipeline(Readable.fromWeb((await file.read()).stream() as never), createWriteStream(path));
		}
		const manifest = { root: 'Engine', files: game.files.map(file => ({ path: file.path, size: file.size, video: file.video })) };
		writeFileSync(join(out, 'web-files.json'), JSON.stringify(manifest));
		console.log(`Wrote ${out}`);
	}
} catch (error) {
	if (!(error instanceof UnplayableGameError))
		throw error;
	console.log(`Unplayable: ${error.message}`);
}
