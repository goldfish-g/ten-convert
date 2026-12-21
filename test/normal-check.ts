// Compares the face normals a 1.10 level stores for its room polygons with ones made from
// their vertices, to find how Tomb Editor makes them (for levels of 1.9, which store none).
//
//   node test/normal-check.ts <level.ten>

import { openAsBlob } from 'node:fs';
import { ByteReader } from '../src/level/bytes.ts';
import { openContainer, readBlock } from '../src/level/container.ts';

const file = await openAsBlob(process.argv[2]);
const container = await openContainer(file);
const r = new ByteReader(await readBlock(file, container.blocks[1]));

const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return a.map(v => v / l); };
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const stats = { checked: 0, cross012: 0, cross021: 0, vertexMean: 0, other: 0 };
const samples: string[] = [];
const roomCount = r.count();
for (let room = 0; room < roomCount && stats.checked < 20000; room++) {
	r.skip(16);
	const vertexCount = r.count(1 << 30);
	const positions: number[][] = [];
	for (let i = 0; i < vertexCount; i++)
		positions.push(r.vector(3));
	r.skip(vertexCount * 24);
	const bucketCount = r.count();
	for (let b = 0; b < bucketCount; b++) {
		r.skip(10);
		const polygonCount = r.count(1 << 30);
		for (let p = 0; p < polygonCount; p++) {
			const shape = r.int32();
			r.skip(8);
			const normal = r.vector(3);
			const corners = shape === 0 ? 4 : 3;
			const indices = [];
			for (let i = 0; i < corners; i++)
				indices.push(r.int32());
			r.skip(corners * 8);
			const normals = [];
			for (let i = 0; i < corners; i++)
				normals.push(r.vector(3));
			r.skip(corners * 24);

			const [a, b2, c] = indices.map(i => positions[i]);
			const n012 = norm(cross(sub(b2, a), sub(c, a)));
			const mean = norm(normals.reduce((s, n) => [s[0] + n[0], s[1] + n[1], s[2] + n[2]], [0, 0, 0]));
			stats.checked++;
			if (dot(n012, normal) > 0.999) stats.cross012++;
			else if (dot(n012, normal) < -0.999) stats.cross021++;
			else if (dot(mean, normal) > 0.999) stats.vertexMean++;
			else {
				stats.other++;
				if (samples.length < 5)
					samples.push(`stored ${normal.map(v => v.toFixed(3))} cross ${n012.map(v => v.toFixed(3))} mean ${mean.map(v => v.toFixed(3))} len ${Math.hypot(...normal).toFixed(3)}`);
			}
		}
	}
	const portalCount = r.count();
	r.skip(portalCount * 62);
	const zSize = r.int32();
	const xSize = r.int32();
	r.skip(xSize * zSize * 100);
	r.skip(r.count() * 58);
}
console.log(stats);
for (const sample of samples)
	console.log(sample);
