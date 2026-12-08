// A game's shaders for the web engine: its edits ported to the engine's shaders and
// compiled, or none when it has none (the engine's own are used).

import { ShaderCompileError, ShaderCompiler } from './compile.ts';
import type { ShaderPack } from './history.ts';
import { portShaders, type FileReport } from './port.ts';

export { ShaderCompiler, type TenShaderc } from './compile.ts';
export { loadShaderPack, type ShaderPack } from './history.ts';
export type { FileReport, PortedEdit } from './port.ts';

export interface GameShaders {
	// Shaders/WebGL.tenshaders of the game, or null: the engine's own shaders do.
	manifest: string | null;
	reports: FileReport[];
}

// The engine's shader folder, from the pack.
function engineShaders(pack: ShaderPack): Map<string, string> {
	return new Map(pack.lineages.map(lineage => [lineage.name, lineage.target]));
}

function tryCompile(compiler: ShaderCompiler, sources: Map<string, string>): string | null {
	try {
		return compiler.compile(sources);
	} catch (error) {
		if (error instanceof ShaderCompileError)
			return null;
		throw error;
	}
}

// game: the files of the game's shader folder, by name. The compiler is loaded only when
// the game has edits to compile.
export async function buildGameShaders(pack: ShaderPack, loadCompiler: () => Promise<ShaderCompiler>,
	game: Map<string, string>): Promise<GameShaders> {
	const ported = await portShaders(pack, game);
	if (ported.files.size === 0)
		return { manifest: null, reports: ported.reports };

	const compiler = await loadCompiler();

	const withPorted = (files: Iterable<string>) => {
		const sources = engineShaders(pack);
		for (const file of files)
			sources.set(file, ported.files.get(file)!);
		return sources;
	};

	let manifest = tryCompile(compiler, withPorted(ported.files.keys()));
	if (manifest === null) {
		// An edit that doesn't compile with the engine's shaders stays out: each ported file
		// is tried alone, and those that don't compile are the engine's again.
		const keep = [...ported.files.keys()].filter(file => tryCompile(compiler, withPorted([file])) !== null);
		for (const report of ported.reports) {
			if (report.target && ported.files.has(report.target) && !keep.includes(report.target)) {
				report.status = 'lost';
				report.reason = 'the edited shader does not compile with the engine\'s';
				for (const edit of report.edits ?? []) {
					if (edit.status === 'applied')
						edit.status = 'lost';
				}
			}
		}
		manifest = (keep.length > 0) ? tryCompile(compiler, withPorted(keep)) : null;
	}

	return { manifest, reports: ported.reports };
}
