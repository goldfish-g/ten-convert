// The second block of a TombEngine 1.8 level, in the layout of 1.9 (then migrated as one).
//
// From 1.8 to 1.9 (Specific/level.cpp at v1.8.1 and v1.9) skinned meshes came: a mesh's
// vertices name up to four bones with weights, where 1.8 named one; a mesh can be hidden;
// an object names the mesh it is skinned with. 1.8 levels have none of that: each vertex
// keeps its one bone at full weight (1.9's renderer takes the indices and weights as they
// are, 255 the whole), meshes are shown, objects have no skin (NO_VALUE). Animated
// textures' frame rate became a byte, a type and an unused word in the same four bytes:
// frame rates below 256 read the same, type 0 (frames, as 1.8 had only those). The rest of
// the levels didn't change.

import { ByteReader, ByteWriter, LevelDataError } from './bytes.ts';

const CUBE_COUNT_MAX = 1024 * 1024 * 1024;
const NO_VALUE = -1;

// Buckets and polygons in the layout of 1.8 and 1.9 (no material, no face normal).
function skipBuckets(r: ByteReader, withShine: boolean): void {
	const bucketCount = r.count();
	for (let i = 0; i < bucketCount; i++) {
		r.skip(6); // Texture, blend mode, animated.
		const polygonCount = r.count(CUBE_COUNT_MAX);
		for (let p = 0; p < polygonCount; p++) {
			const shape = r.int32();
			r.skip(8 + (withShine ? 4 : 0));
			r.skip((shape === 0 ? 4 : 3) * (4 + 8 + 12 + 12 + 12));
		}
	}
}

export function migrateGeometryBlock1_8(data: Uint8Array): Uint8Array {
	const r = new ByteReader(data);

	// Rooms and floor data, as they are.
	const roomCount = r.count();
	for (let i = 0; i < roomCount; i++) {
		r.skip(16);
		const vertexCount = r.count(CUBE_COUNT_MAX);
		r.skip(vertexCount * 36);
		skipBuckets(r, false);
		r.skip(r.count() * 62); // Portals.
		const zSize = r.int32();
		const xSize = r.int32();
		if (zSize < 0 || xSize < 0)
			throw new LevelDataError(`Room ${i} has ${xSize} x ${zSize} sectors.`);
		r.skip(xSize * zSize * 100);
		r.skip(r.count() * 58); // Lights.
	}
	const floorDataCount = r.int32();
	if (floorDataCount < 0)
		throw new LevelDataError(`The level has ${floorDataCount} words of floor data.`);
	r.skip(floorDataCount * 2);

	const w = new ByteWriter(Math.ceil(data.length * 1.1));
	w.bytes(data.subarray(0, r.position));

	// Meshes: shown, each vertex's one bone at full weight.
	const meshCount = r.count();
	w.int32(meshCount);
	for (let i = 0; i < meshCount; i++) {
		w.uint8(0); // Not hidden.
		w.bytes(r.slice(17)); // Light mode, sphere.
		const vertexCount = r.count(CUBE_COUNT_MAX);
		w.int32(vertexCount);
		w.bytes(r.slice(vertexCount * 36)); // Positions, colors, effects.
		const bones = r.slice(vertexCount * 4);
		const view = new DataView(bones.buffer, bones.byteOffset, bones.byteLength);
		const indices = new Uint8Array(vertexCount * 4);
		const weights = new Uint8Array(vertexCount * 4);
		for (let v = 0; v < vertexCount; v++) {
			indices[v * 4] = view.getInt32(v * 4, true) & 0xff;
			weights[v * 4] = 255;
		}
		w.bytes(indices);
		w.bytes(weights);
		const start = r.position;
		skipBuckets(r, true);
		w.bytes(data.subarray(start, r.position));
	}

	// Animations, state dispatches, commands, bones, keyframes: as they are.
	let mark = r.position;
	r.skip(r.count() * 68);
	r.skip(r.count() * 12);
	r.skip(r.count() * 16);
	r.skip(r.count() * 4);
	r.skip(r.count() * 4);
	const frameCount = r.count();
	for (let i = 0; i < frameCount; i++) {
		r.skip(18);
		r.skip(r.int16() * 16);
	}
	w.bytes(data.subarray(mark, r.position));

	// Models: no skin.
	const modelCount = r.count();
	w.int32(modelCount);
	for (let i = 0; i < modelCount; i++) {
		w.int32(r.int32()); // Object.
		w.int32(NO_VALUE); // Skin.
		w.bytes(r.slice(20)); // Mesh count, first mesh, first bone, first frame, first animation.
	}

	// Statics, sprites, boxes, mirrors, animated textures: as they are.
	mark = r.position;
	w.bytes(data.subarray(mark));
	return w.result();
}
