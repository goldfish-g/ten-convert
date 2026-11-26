// Compiles a shader folder with the converter's compiler (tenshaderc) into a manifest.
//
//   node test/compile-shaders.ts <tenshaderc.mjs> <shader folder> <out manifest>

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ShaderCompiler, type TenShaderc } from '../src/shaders/compile.ts';

const [modulePath, folder, out] = process.argv.slice(2);
const createTenShaderc = (await import(resolve(modulePath))).default as () => Promise<TenShaderc>;
const compiler = new ShaderCompiler(await createTenShaderc());

const sources = new Map<string, string>();
for (const file of readdirSync(folder))
	sources.set(file, readFileSync(join(folder, file), 'latin1'));

const started = performance.now();
let count = 0;
const manifest = compiler.compile(sources, () => count++);
writeFileSync(out, manifest);
console.log(`Compiled ${count} shaders in ${Math.round(performance.now() - started)} ms to ${out}`);
