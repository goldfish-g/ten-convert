// Ports the shader folder of every game of a corpus and reports what happened to each file.
// Writes each game's ported shaders (the engine's folder with the game's edits) to <out>/<game>.
//
//   node test/port-shaders.ts <game shader folders> <engine shader folder> <out> [game ...]

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadShaderPack } from '../src/shaders/history.ts';
import { portShaders, type FileStatus } from '../src/shaders/port.ts';

const [corpus, engineShaders, out, ...only] = process.argv.slice(2);
const pack = await loadShaderPack(readFileSync(new URL('../data/shader-history.json.gz', import.meta.url)));
console.log(`Shader pack of ${pack.engine}: ${pack.lineages.length} files, ${pack.stock.length} stock files`);

const totals = new Map<FileStatus, number>();
const editTotals = { applied: 0, already: 0, lost: 0 };

for (const game of readdirSync(corpus).sort()) {
	if (only.length > 0 && !only.includes(game))
		continue;

	const files = new Map<string, string>();
	for (const file of readdirSync(join(corpus, game)))
		files.set(file, readFileSync(join(corpus, game, file), 'latin1'));

	const started = performance.now();
	const result = await portShaders(pack, files);
	const time = Math.round(performance.now() - started);

	const counts = new Map<FileStatus, number>();
	for (const report of result.reports) {
		counts.set(report.status, (counts.get(report.status) ?? 0) + 1);
		totals.set(report.status, (totals.get(report.status) ?? 0) + 1);
	}

	const summary = [...counts].map(([status, count]) => `${count} ${status}`).join(', ');
	console.log(`\n${game}: ${summary} (${time} ms)`);
	for (const report of result.reports) {
		if (report.status === 'stock')
			continue;
		if (report.status === 'unused') {
			console.log(`  ${report.file}: unused`);
			continue;
		}
		console.log(`  ${report.file} -> ${report.target}: ${report.status}, ${report.distance} tokens from stock`);
		for (const edit of report.edits ?? []) {
			editTotals[edit.status]++;
			const show = (text: string) => JSON.stringify(text.replace(/\s+/g, ' ').slice(0, 90));
			console.log(`    ${edit.status.padEnd(7)} line ${String(edit.line).padStart(4)}: ${show(edit.before)} -> ${show(edit.after)}`);
		}
	}

	const folder = join(out, game);
	rmSync(folder, { recursive: true, force: true });
	if (result.files.size > 0) {
		mkdirSync(folder, { recursive: true });
		for (const file of readdirSync(engineShaders))
			writeFileSync(join(folder, file), readFileSync(join(engineShaders, file)));
		for (const [file, text] of result.files)
			writeFileSync(join(folder, file), text);
	}
}

console.log(`\nFiles: ${[...totals].map(([status, count]) => `${count} ${status}`).join(', ')}`);
console.log(`Edits: ${editTotals.applied} applied, ${editTotals.already} already in the engine, ${editTotals.lost} lost`);
if (!existsSync(out))
	mkdirSync(out, { recursive: true });
