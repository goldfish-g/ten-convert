// Serves folders to a browser for tests, TypeScript files with their types stripped so
// browsers run them as JavaScript, as Node does.
//
//   node test/browser/serve.ts <port> <url path>=<folder> ... [--uploads <folder>]
//
// With --uploads, PUT /upload/<name> saves the body there, so results made in a browser can
// be checked with other tools.
//
// e.g. node test/browser/serve.ts 5193 /=. /games=../.build/games /tenvideo=../.build/tenvideo

import { createReadStream, createWriteStream, mkdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const uploadsAt = args.indexOf('--uploads');
const uploads = uploadsAt >= 0 ? resolve(args.splice(uploadsAt, 2)[1]) : null;
const [port, ...mounts] = args;
const folders = mounts.map(mount => {
	const [path, folder] = mount.split('=');
	return { path: path.replace(/\/$/, ''), folder: resolve(folder) };
}).sort((a, b) => b.path.length - a.path.length);

const TYPES: Record<string, string> = {
	'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/javascript',
	'.json': 'application/json', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.mkv': 'video/x-matroska',
};

createServer(async (request, response) => {
	const path = decodeURIComponent(new URL(request.url!, 'http://host').pathname);
	if (request.method === 'PUT' && uploads !== null && path.startsWith('/upload/')) {
		mkdirSync(uploads, { recursive: true });
		const file = join(uploads, path.slice('/upload/'.length).replace(/[\\/]/g, '_'));
		request.pipe(createWriteStream(file)).on('finish', () => response.end());
		return;
	}
	const mount = folders.find(({ path: prefix }) => path === prefix || path.startsWith(prefix + '/'));
	const file = mount && join(mount.folder, normalize(path.slice(mount.path.length)).replace(/^(\.\.[/\\])+/, ''));
	try {
		if (!file || !statSync(file).isFile())
			throw new Error('not found');
		response.setHeader('Content-Type', TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
		response.setHeader('Cache-Control', 'no-store');
		if (extname(file) === '.ts') {
			response.end(stripTypeScriptTypes(await readFile(file, 'utf8'), { mode: 'strip' }));
			return;
		}
		response.setHeader('Content-Length', statSync(file).size);
		createReadStream(file).pipe(response);
	} catch {
		response.statusCode = 404;
		response.end();
	}
}).listen(Number(port), '0.0.0.0', () => console.log(`Serving on ${port}: ${folders.map(f => `${f.path || '/'} = ${f.folder}`).join(', ')}`));
