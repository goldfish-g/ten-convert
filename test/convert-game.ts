// Converts a game's archive as the page would, and writes the package as a game of the
// test platform (ten-web): <out>/Engine/... and <out>/web-files.json. Without <out> it
// only reports. Videos are converted as they are written, in WebAssembly (Node has no
// WebCodecs). --no-videos leaves videos out (smoke tests of levels and scripts).
//
//   node test/convert-game.ts [--no-videos] <tenshaderc.mjs> <tenvideo.mjs> <archive.zip> [out]

import { createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join, resolve } from 'node:path';
import { convertGame, UnplayableGameError } from '../src/game.ts';
import { loadShaderPack, ShaderCompiler, type TenShaderc } from '../src/shaders/index.ts';
import type { TenVideoModule } from '../src/video/tenvideo.ts';
import { readZip } from './zip.ts';

const args = process.argv.slice(2);
const noVideos = args[0] === '--no-videos';
const [modulePath, videoModulePath, archive, out] = noVideos ? args.slice(1) : args;
let videoModule: Promise<TenVideoModule> | null = null;
const shown = new Map<string, number>();
const options = {
	shaderPack: () => loadShaderPack(readFileSync(new URL('../data/shader-history.json.gz', import.meta.url))),
	shaderCompiler: async () => new ShaderCompiler(await ((await import(resolve(modulePath))).default as () => Promise<TenShaderc>)()),
	tenVideo: () => (videoModule ??= (async () => (await import(resolve(videoModulePath))).default())()),
	onStep: (label: string) => console.log(`  ${label}`),
	onVideoProgress: (path: string, fraction: number) => {
		if (fraction - (shown.get(path) ?? 0) >= 0.25) {
			shown.set(path, fraction);
			console.log(`  ${path}: ${Math.round(fraction * 100)}%`);
		}
	},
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
		const written = [];
		for (const file of game.files) {
			if (noVideos && file.video)
				continue;
			const path = join(out, 'Engine', file.path);
			mkdirSync(dirname(path), { recursive: true });
			const blob = await file.read();
			await pipeline(Readable.fromWeb(blob.stream() as never), createWriteStream(path));
			// Converted videos know their size once read.
			written.push({ path: file.path, size: blob.size, video: file.video });
		}
		const manifest = { root: 'Engine', files: written };
		writeFileSync(join(out, 'web-files.json'), JSON.stringify(manifest));
		console.log(`Wrote ${out}`);
	}
} catch (error) {
	if (!(error instanceof UnplayableGameError))
		throw error;
	console.log(`Unplayable: ${error.message}`);
}
