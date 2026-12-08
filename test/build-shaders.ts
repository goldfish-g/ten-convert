// Builds each game's shaders as the converter does (port, then compile with tenshaderc) and
// checks every manifest gives the engine the interface of its own shaders.
//
//   node test/build-shaders.ts <tenshaderc.mjs> <game shader folders> <out> [game ...]

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildGameShaders, loadShaderPack, ShaderCompiler, type TenShaderc } from '../src/shaders/index.ts';

const [modulePath, corpus, out, ...only] = process.argv.slice(2);
const pack = await loadShaderPack(readFileSync(new URL('../data/shader-history.json.gz', import.meta.url)));
const createTenShaderc = (await import(resolve(modulePath))).default as () => Promise<TenShaderc>;
const compiler = new ShaderCompiler(await createTenShaderc());

// The lines of a manifest that make the engine's interface: constant buffers, textures, inputs.
const interfaceOf = (manifest: string) => {
	const lines: string[] = [];
	let shader = '';
	const text = manifest.split('\n');
	for (let i = 0; i < text.length; i++) {
		const line = text[i];
		if (line.startsWith('shader '))
			shader = line;
		else if (/^(ubo|texture|input) /.test(line))
			lines.push(`${shader} ${line}`);
		else if (line.startsWith('glsl '))
			while (i < text.length && text[i] !== 'end') i++;
	}
	return lines.sort().join('\n');
};

const engine = new Map(pack.lineages.map(lineage => [lineage.name, lineage.target]));
const engineInterface = interfaceOf(compiler.compile(engine));
mkdirSync(out, { recursive: true });

for (const game of readdirSync(corpus).sort()) {
	if (only.length > 0 && !only.includes(game))
		continue;
	const files = new Map<string, string>();
	for (const file of readdirSync(join(corpus, game)))
		files.set(file, readFileSync(join(corpus, game, file), 'latin1'));

	const started = performance.now();
	const result = await buildGameShaders(pack, async () => compiler, files);
	const time = Math.round(performance.now() - started);
	if (result.manifest === null)
		continue;

	writeFileSync(join(out, `${game}.tenshaders`), result.manifest);
	const same = interfaceOf(result.manifest) === engineInterface;
	const ported = result.reports.filter(report => report.status === 'ported' || report.status === 'partial').map(report => report.target);
	console.log(`${game}: ${ported.join(', ')} ported, compiled in ${time} ms, interface ${same ? 'same as the engine\'s' : 'DIFFERS'}`);
	for (const report of result.reports.filter(report => report.reason))
		console.log(`  ${report.file}: ${report.reason}`);
}
