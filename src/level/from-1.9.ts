// Blocks of a TombEngine 1.9 level, in the layout of 1.10 (then migrated as one).
//
// From 1.9 to 1.10 (Specific/level.cpp at v1.9.2 and v1.10), levels gained what 1.10 read
// for materials, which 1.9 levels say nothing of:
// - each texture of rooms, moveables, statics and animated textures says whether it has a
//   specular (ORSH) and an emissive map: none;
// - each bucket of rooms and meshes names its material: the one default material, added at
//   the end of the second block (TE 1.10 writes one per texture file, its first parameter
//   vector (1, 1, 1, 0), which no shader read);
// - each polygon of rooms and meshes has its face normal: made from its first three
//   vertices as Tomb Editor does (normalized (v1 - v0) x (v2 - v0): every room polygon of
//   1.10 levels checked has exactly it);
// - animated textures have a UV rotation direction and speed, where 1.9 had an unused
//   word: none (speed 0), as 1.9 never scrolled rooms' textures (its room shaders left
//   UV rotation to do) and 2.0 still scrolls waterfall objects' as 1.9 did.
// The objects' animations kept 1.9's layout in 1.10.

import { ByteReader, ByteWriter, LevelDataError } from './bytes.ts';

const CUBE_COUNT_MAX = 1024 * 1024 * 1024;

// The first block: textures of rooms, moveables, statics, animated textures (each gains its
// two map flags), then sprites, the sky and sounds, as they are.
export function migrateMediaBlock1_9(data: Uint8Array): Uint8Array {
	const r = new ByteReader(data);
	const w = new ByteWriter(data.length + 4096);
	let mark = 0;
	for (let list = 0; list < 4; list++) {
		const textureCount = r.count();
		for (let i = 0; i < textureCount; i++) {
			r.skip(8); // Width, height.
			r.skip(r.int32()); // Color map.
			if (r.uint8() !== 0)
				r.skip(r.int32()); // Normal map.
			w.bytes(data.subarray(mark, r.position));
			mark = r.position;
			w.uint8(0); // No specular map,
			w.uint8(0); // no emissive map.
		}
	}
	w.bytes(data.subarray(mark));
	return w.result();
}

function faceNormal(positions: Float32Array, indices: number[]): number[] {
	const p = (index: number, axis: number) => positions[index * 3 + axis] ?? 0;
	const a = [0, 1, 2].map(k => p(indices[1], k) - p(indices[0], k));
	const b = [0, 1, 2].map(k => p(indices[2], k) - p(indices[0], k));
	const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const length = Math.hypot(n[0], n[1], n[2]);
	return length > 0 ? n.map(v => v / length) : [0, 0, 0];
}

// Buckets and their polygons: a material index for each bucket, a face normal for each polygon.
function migrateBuckets(r: ByteReader, w: ByteWriter, positions: Float32Array, withShine: boolean): void {
	const bucketCount = r.count();
	w.int32(bucketCount);
	for (let i = 0; i < bucketCount; i++) {
		w.bytes(r.slice(5)); // Texture, blend mode.
		w.int32(0); // The default material.
		w.uint8(r.uint8()); // Animated.
		const polygonCount = r.count(CUBE_COUNT_MAX);
		w.int32(polygonCount);
		for (let p = 0; p < polygonCount; p++) {
			const shape = r.int32();
			w.int32(shape);
			w.bytes(r.slice(8 + (withShine ? 4 : 0))); // Animated sequence and frame, shine.
			const corners = shape === 0 ? 4 : 3;
			const indexView = new DataView(r.bytes.buffer, r.bytes.byteOffset + r.position, corners * 4);
			const indices = Array.from({ length: corners }, (_, k) => indexView.getInt32(k * 4, true));
			w.vector(faceNormal(positions, indices));
			w.bytes(r.slice(corners * (4 + 8 + 12 + 12 + 12))); // Indices, UVs, normals, tangents, binormals.
		}
	}
}

function readPositions(r: ByteReader, vertexCount: number): Float32Array {
	const bytes = r.slice(vertexCount * 12);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const positions = new Float32Array(vertexCount * 3);
	for (let i = 0; i < vertexCount * 3; i++)
		positions[i] = view.getFloat32(i * 4, true);
	return positions;
}

// The second block.
export function migrateGeometryBlock1_9(data: Uint8Array): Uint8Array {
	const r = new ByteReader(data);
	const w = new ByteWriter(Math.ceil(data.length * 1.1));

	// Rooms.
	const roomCount = r.count();
	w.int32(roomCount);
	for (let i = 0; i < roomCount; i++) {
		w.bytes(r.slice(16)); // Position x and z, bottom and top.
		const vertexCount = r.count(CUBE_COUNT_MAX);
		w.int32(vertexCount);
		const start = r.position;
		const positions = readPositions(r, vertexCount);
		r.skip(vertexCount * 24); // Colors, effects.
		w.bytes(data.subarray(start, r.position));
		migrateBuckets(r, w, positions, false);

		const rest = r.position;
		const portalCount = r.count();
		r.skip(portalCount * 62);
		const zSize = r.int32();
		const xSize = r.int32();
		if (zSize < 0 || xSize < 0)
			throw new LevelDataError(`Room ${i} has ${xSize} x ${zSize} sectors.`);
		r.skip(xSize * zSize * 100);
		r.skip(r.count() * 58); // Lights.
		w.bytes(data.subarray(rest, r.position));
	}

	// Floor data.
	let mark = r.position;
	const floorDataCount = r.int32();
	if (floorDataCount < 0)
		throw new LevelDataError(`The level has ${floorDataCount} words of floor data.`);
	r.skip(floorDataCount * 2);

	// Meshes.
	const meshCount = r.count();
	w.bytes(data.subarray(mark, r.position));
	for (let i = 0; i < meshCount; i++) {
		w.bytes(r.slice(18)); // Hidden, light mode, sphere.
		const vertexCount = r.count(CUBE_COUNT_MAX);
		w.int32(vertexCount);
		const start = r.position;
		const positions = readPositions(r, vertexCount);
		r.skip(vertexCount * 32); // Colors, effects, bone indices and weights.
		w.bytes(data.subarray(start, r.position));
		migrateBuckets(r, w, positions, true);
	}

	// Animations, state dispatches, commands, bones, keyframes, models, statics, sprites,
	// boxes, mirrors: as 1.10 reads them.
	mark = r.position;
	r.skip(r.count() * 68); // Animations.
	r.skip(r.count() * 12); // State dispatches.
	r.skip(r.count() * 16); // Their frame ranges.
	r.skip(r.count() * 4); // Commands.
	r.skip(r.count() * 4); // Bones.
	const frameCount = r.count();
	for (let i = 0; i < frameCount; i++) {
		r.skip(18);
		r.skip(r.int16() * 16);
	}
	r.skip(r.count() * 28); // Models.
	r.skip(r.count() * 38); // Statics.
	r.skip(r.count() * 36); // Sprites.
	r.skip(r.count() * 8); // Sprite sequences.
	const boxCount = r.count(CUBE_COUNT_MAX);
	r.skip(boxCount * 28);
	r.skip(r.count(CUBE_COUNT_MAX) * 8); // Overlaps.
	r.skip(2 * r.count(CUBE_COUNT_MAX) * boxCount * 4); // Zones.
	r.skip(r.count() * 23); // Mirrors.
	w.bytes(data.subarray(mark, r.position));

	// Animated textures: the unused word becomes no UV rotation.
	const sequenceCount = r.count();
	w.int32(sequenceCount);
	for (let i = 0; i < sequenceCount; i++) {
		w.bytes(r.slice(6)); // Atlas, fps, type.
		r.skip(2);
		w.vector([0, 0]); // UV rotation direction and speed.
		const frames = r.count();
		w.int32(frames);
		w.bytes(r.slice(frames * 32));
	}
	if (r.remaining !== 0)
		throw new LevelDataError(`The level's second block has ${r.remaining} bytes past its animated textures.`);

	// The default material.
	w.int32(1);
	w.string('DefaultMaterial');
	w.int32(0); // Default type.
	w.vector([1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	w.bytes(new Uint8Array(6)); // No maps.
	return w.result();
}
