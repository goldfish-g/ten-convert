// Converts videos as the converter would and reports what it did, how fast, and the size
// before and after: video files, or every video of a game's archive (.zip). --plan only
// says what each needs; --out <folder> writes each result there.
//
//   node test/convert-video.ts <tenvideo.mjs> <video or archive ...> [--plan] [--out <folder>]

import { mkdirSync, openAsBlob, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { convertVideo, openVideo, planVideo } from '../src/video/index.ts';
import type { TenVideoModule } from '../src/video/tenvideo.ts';
import { readZip } from './zip.ts';

const VIDEO = /\.(mp4|mkv|avi|webm|wmv|mov|m4v|mpg|mpeg|ogv|flv)$/i;

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const out = outIndex >= 0 ? args.splice(outIndex, 2)[1] : null;
const planOnly = args.includes('--plan');
const [modulePath, ...paths] = args.filter(arg => arg !== '--plan');
let module: Promise<TenVideoModule> | null = null;
const tenVideo = () => module ??= (async () => (await import(resolve(modulePath))).default())();
if (out !== null)
	mkdirSync(out, { recursive: true });

// Every video to do, by name, read when its turn comes.
const videos: { name: string; read: () => Promise<Blob> }[] = [];
for (const path of paths) {
	if (path.toLowerCase().endsWith('.zip')) {
		for (const entry of await readZip(path))
			if (VIDEO.test(entry.path))
				videos.push({ name: `${basename(path, '.zip')}/${entry.path}`, read: entry.read });
	} else {
		videos.push({ name: basename(path), read: () => openAsBlob(path) });
	}
}

const counts: Record<string, number> = {};
for (const { name, read } of videos) {
	const blob = await read();
	const input = openVideo(blob);
	let plan;
	try {
		plan = await planVideo(input, blob.size);
	} catch (error) {
		console.log(`${name}: can't be read (${error})`);
		counts.unreadable = (counts.unreadable ?? 0) + 1;
		continue;
	} finally {
		input.dispose();
	}
	const { source } = plan;
	counts[plan.action] = (counts[plan.action] ?? 0) + 1;
	console.log(`${name}: ${source.container} ${source.codec} ${source.width}x${source.height} ` +
		`${source.frameRate.toFixed(2)} fps ${source.duration.toFixed(1)} s, ${(blob.size / 1e6).toFixed(1)} MB -> ` +
		`${plan.action} (${plan.reason})${plan.action === 'transcode' ? ` to ${plan.width}x${plan.height}` : ''}`);
	if (planOnly || (plan.action !== 'remux' && plan.action !== 'transcode'))
		continue;

	const started = performance.now();
	let shown = 0;
	const { blob: result, by, browserFailure } = await convertVideo(blob, plan, {
		tenVideo,
		onProgress: fraction => {
			if (fraction - shown >= 0.25) {
				shown = fraction;
				process.stdout.write(`  ${Math.round(fraction * 100)}%`);
			}
		},
	});
	const seconds = (performance.now() - started) / 1000;
	const frames = source.duration * source.frameRate;
	console.log(`\n  ${(result.size / 1e6).toFixed(1)} MB (${(result.size * 8 / source.duration / 1e6).toFixed(2)} Mbit/s) ` +
		`by ${by}${browserFailure ? ` (browser: ${browserFailure})` : ''} in ${seconds.toFixed(1)} s, ` +
		`${(frames / seconds).toFixed(1)} fps, ${(source.duration / seconds).toFixed(2)}x real time`);
	if (out !== null)
		writeFileSync(join(out, name.replace(/[\\/]/g, '_').replace(/\.[^.]+$/, '.mp4')), new Uint8Array(await result.arrayBuffer()));
}
console.log(Object.entries(counts).map(([action, count]) => `${count} ${action}`).join(', '));
