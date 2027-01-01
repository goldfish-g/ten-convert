// Levels of TombEngine 1.11 into the layout of 2.0, which the web engine (2.0.2) reads.
//
// Walks the level's second and third blocks as 1.11.1's loader reads them (Specific/level.cpp
// at v1.11.1) and copies them, rewriting what 2.0 reads otherwise:
// - Animations: 1.11 kept a keyframe every Interpolation frames and blended between them;
//   2.0 reads every frame. Frames are made as 1.11 showed them: root position lerped and
//   bone rotations slerped between keyframes, as its renderer drew them, and the bounding
//   box of the closest keyframe, which its game logic used (GetClosestKeyframe).
// - What 2.0 reads and 1.11 left unused, set to what 1.11 did: no blending into an animation
//   or through a state dispatch, no root motion (flags), the motion curves straight lines
//   from their start to their end (1.11 moved items at a velocity lerped between them),
//   and the dispatch's next frame range its one next frame.
// - Materials: 1.11 kept four parameter vectors per material, which no shader of it read;
//   2.0 reads properties instead, defined for each material type at the end of the second
//   block, given by a Lua script (the property blob) at the end of the third, the materials
//   themselves moved into the third block. The properties are those Tomb Editor 2.0 gives by
//   default, which draw as 1.11 did: emissive maps at full strength, reflections untinted
//   and unmasked.
// - Colors: halved. Up to 1.11 a level's colors went from 0 to 2, 1 being neutral, and were
//   drawn as they are; 2.0's shaders double them (TombEngine a9c896ec0), so Tomb Editor 2.0
//   writes half (6c67844a3, NormalizeColorRange) of these, no others: rooms' vertices,
//   ambient light and lights of every type, statics and moveables (not their alpha). Meshes'
//   vertex colors, which multiply those, didn't change, nor what colors in scripts look like.
// - Flyby cameras: 2.0 adds depth of field to each, here none.
// Object, sound, animation and state numbers didn't change from 1.11.1 to 2.0.2.

import { ByteReader, ByteWriter, LevelDataError } from './bytes.ts';

const CUBE_COUNT_MAX = 1024 * 1024 * 1024;
const COLOR_SCALE = 0.5;

// A level's materials, as the third block of 2.0 holds them.
export interface Material {
	name: Uint8Array;
	type: number;
	flags: Uint8Array; // Has normal, height, ambient occlusion, roughness, specular, emissive map.
}

export interface MigrationReport {
	notes: string[];
	animations: number;
	keyframes: number;
	frames: number;
}

// Material types (TextureMaterialType, the same in 1.11 and 2.0): default, reflective, skybox reflective.
const MATERIAL_DEFAULT = 0;
const MATERIAL_TYPE_COUNT = 3;

// The properties Tomb Editor 2.0 defines for each material type (name, MaterialPropertyType, the
// value it gives each material by default, in Lua), those that make a material look as 1.11
// drew it: emissive maps at full strength; reflections tinted white, as strong as the
// specular map says, and no vertical mask (a bias of 0).
const FLOAT = 3;
const COLOR = 6;
const REFLECTIVE_PROPERTIES: [string, number, string][] = [
	['Color', COLOR, 'TEN.Color(255,255,255,255)'],
	['VerticalOffset', FLOAT, '0'],
	['VerticalBias', FLOAT, '0'],
];
const MATERIAL_PROPERTIES: [string, number, string][][] = [
	[['EmissiveIntensity', FLOAT, '1']],
	REFLECTIVE_PROPERTIES,
	REFLECTIVE_PROPERTIES,
];
const PROPERTY_SLOTS = 4; // MaterialData::PropertyCount.

// Animation command types (AnimCommandType, the same in 1.11 and 2.0) and the bytes after each.
const COMMAND_PAYLOADS = [0, 12, 12, 0, 0, 12, 8, 4];

function skipPolygons(r: ByteReader, withShine: boolean): void {
	const polygonCount = r.count(CUBE_COUNT_MAX);
	for (let i = 0; i < polygonCount; i++) {
		const shape = r.int32();
		r.skip(8 + (withShine ? 4 : 0) + 12); // Animated sequence and frame, shine, normal.
		const corners = shape === 0 ? 4 : 3;
		r.skip(corners * (4 + 8 + 12 + 12 + 12)); // Indices, UVs, normals, tangents, binormals.
	}
}

function skipBuckets(r: ByteReader, withShine: boolean): void {
	const bucketCount = r.count();
	for (let i = 0; i < bucketCount; i++) {
		r.skip(4 + 1 + 4 + 1); // Texture, blend mode, material, animated.
		skipPolygons(r, withShine);
	}
}

// LoadStaticRoomData. passColors goes past the next colors, a count of floats.
export function skipRooms(r: ByteReader, passColors = (floatCount: number) => r.skip(floatCount * 4)): number {
	const roomCount = r.count();
	for (let i = 0; i < roomCount; i++) {
		r.skip(16); // Position x and z, bottom and top.
		const vertexCount = r.count(CUBE_COUNT_MAX);
		r.skip(vertexCount * 12); // Positions.
		passColors(vertexCount * 3);
		r.skip(vertexCount * 12); // Effects.
		skipBuckets(r, false);

		const portalCount = r.count();
		r.skip(portalCount * (2 + 12 + 4 * 12)); // Room, normal, four vertices.

		const zSize = r.int32();
		const xSize = r.int32();
		if (zSize < 0 || xSize < 0)
			throw new LevelDataError(`Room ${i} has ${xSize} x ${zSize} sectors.`);
		// Trigger, box, material, stopper, floor and ceiling (split, two portals, two planes
		// each), side portal, eight flags.
		r.skip(xSize * zSize * (16 + 2 * (4 + 8 + 24) + 4 + 8));

		const lightCount = r.count();
		for (let j = 0; j < lightCount; j++) {
			r.skip(12 + 12); // Position, direction.
			passColors(3);
			r.skip(20 + 2); // Intensity, ranges, length, cutoff; type, casts shadows.
		}
	}
	return roomCount;
}

// The meshes of LoadObjects.
export function skipMeshes(r: ByteReader): void {
	const meshCount = r.count();
	for (let i = 0; i < meshCount; i++) {
		r.skip(2 + 16); // Hidden, light mode, sphere.
		const vertexCount = r.count(CUBE_COUNT_MAX);
		r.skip(vertexCount * (12 + 12 + 12 + 4 + 4)); // Positions, colors, effects, bone indices and weights.
		skipBuckets(r, true);
	}
}

interface Keyframe {
	box: number[]; // Center, extents.
	root: number[];
	bones: number[]; // Quaternions, x y z w.
}

export function slerp(a: ArrayLike<number>, ai: number, b: ArrayLike<number>, bi: number, t: number, out: number[]): void {
	// As DirectXMath's XMQuaternionSlerp, which 1.11's renderer used.
	let cos = a[ai] * b[bi] + a[ai + 1] * b[bi + 1] + a[ai + 2] * b[bi + 2] + a[ai + 3] * b[bi + 3];
	let sign = 1;
	if (cos < 0) {
		cos = -cos;
		sign = -1;
	}
	let s0 = 1 - t;
	let s1 = t;
	if (cos < 1 - 0.00001) {
		const sin = Math.sqrt(1 - cos * cos);
		const omega = Math.atan2(sin, cos);
		s0 = Math.sin((1 - t) * omega) / sin;
		s1 = Math.sin(t * omega) / sin;
	}
	s1 *= sign;
	for (let k = 0; k < 4; k++)
		out.push(a[ai + k] * s0 + b[bi + k] * s1);
}

// Writes a fixed motion curve that is the line from its start to its end, as 1.11 moved.
function writeLinearCurve(w: ByteWriter, curve: number[]): void {
	const start = curve[1];
	const end = curve[3];
	w.vector([0, start, 1, end, 1 / 3, start + (end - start) / 3, 2 / 3, start + (end - start) * 2 / 3]);
}

function migrateAnimation(r: ByteReader, w: ByteWriter, report: MigrationReport): void {
	const stateId = r.int32();
	let interpolation = r.int32();
	const endFrame = r.int32();
	const nextAnim = r.int32();
	const nextFrame = r.int32();
	r.count(); // Blend frame count, unused by 1.11.
	const blendCurve = r.vector(8);
	const motionX = r.vector(8);
	const motionY = r.vector(8);
	const motionZ = r.vector(8);

	const keyframeCount = r.count();
	const keyframes: Keyframe[] = [];
	for (let i = 0; i < keyframeCount; i++) {
		const box = r.vector(6);
		const root = r.vector(3);
		const boneCount = r.count();
		keyframes.push({ box, root, bones: r.vector(boneCount * 4) });
	}

	const dispatchCount = r.count();
	const dispatches: number[][] = [];
	for (let i = 0; i < dispatchCount; i++) {
		const values = [r.int32(), r.int32(), r.int32(), r.int32(), r.int32(), r.int32(), r.int32()];
		dispatches.push(values.concat(r.vector(8)));
	}

	const commandCount = r.count();
	const commandsStart = r.position;
	for (let i = 0; i < commandCount; i++) {
		const type = r.int32();
		r.skip(COMMAND_PAYLOADS[type] ?? 0); // 1.11 read nothing more for an unknown type, as 2.0.
	}
	const commands = r.bytes.subarray(commandsStart, r.position);
	r.int32(); // Flags: 1.11 used none.

	w.int32(stateId);
	w.int32(endFrame);
	w.int32(nextAnim);
	w.int32(nextFrame);
	w.int32(0); // No blending.
	w.vector(blendCurve);
	writeLinearCurve(w, motionX);
	writeLinearCurve(w, motionY);
	writeLinearCurve(w, motionZ);

	// Every frame the animation plays, 0 to its end frame.
	if (interpolation < 1)
		interpolation = 1;
	const frameCount = keyframeCount === 0 ? 0 : Math.max(1, endFrame + 1);
	w.int32(frameCount);
	const bones: number[] = [];
	for (let frame = 0; frame < frameCount; frame++) {
		const at = frame / interpolation;
		const k0 = keyframes[Math.min(Math.floor(at), keyframeCount - 1)];
		const k1 = keyframes[Math.min(Math.ceil(at), keyframeCount - 1)];
		const alpha = (frame % interpolation) / interpolation;

		w.vector((alpha <= 0.5 ? k0 : k1).box);
		for (let k = 0; k < 3; k++)
			w.float(k0.root[k] + (k1.root[k] - k0.root[k]) * alpha);

		const boneCount = k0.bones.length / 4;
		w.int32(boneCount);
		if (alpha === 0 || k1.bones.length !== k0.bones.length) {
			w.vector(k0.bones);
		} else {
			bones.length = 0;
			for (let b = 0; b < boneCount; b++)
				slerp(k0.bones, b * 4, k1.bones, b * 4, alpha, bones);
			w.vector(bones);
		}
	}

	w.int32(dispatchCount);
	for (const values of dispatches) {
		w.int32(values[0]); // State.
		w.int32(values[1]); // Frame range.
		w.int32(values[2]);
		w.int32(values[3]); // Next animation.
		w.int32(values[4]); // Next frame range: 1.11 went to its low end.
		w.int32(values[4]);
		w.int32(0); // No blending.
		w.vector(values.slice(7));
	}

	w.int32(commandCount);
	w.bytes(commands);
	w.int32(0); // No root motion.

	report.animations++;
	report.keyframes += keyframeCount;
	report.frames += frameCount;
}

// The material property definitions, as Tomb Editor 2.0 writes them: for each type the level
// uses, the default type's always.
function writeMaterialDefinitions(w: ByteWriter, types: number[]): void {
	w.int32(types.length);
	for (const type of types) {
		w.int32(type);
		for (let i = 0; i < PROPERTY_SLOTS; i++) {
			const property = MATERIAL_PROPERTIES[type][i];
			w.string(property?.[0] ?? '');
			w.int32(property?.[1] ?? 0);
		}
	}
}

// The material types the level uses that 2.0 knows, the default type first, always.
function materialTypes(materials: Material[]): number[] {
	const used = new Set(materials.map(material => material.type));
	return [MATERIAL_DEFAULT, ...[...used].filter(type => type > MATERIAL_DEFAULT && type < MATERIAL_TYPE_COUNT).sort()];
}

// Pathfinding zones: Tomb Editor 1.10 and earlier wrote five groups for each flip state
// (skeleton, basic, water, human, flyer), 1.11 and later six, amphibious fourth, and the
// engine reads them by position: in 2.0 an older level's human zones would be amphibious,
// its flyer zones human, and flyers would have none. Before 1.11, crocodiles and big rats
// were water creatures, in the water zone; 2.0's amphibious creatures also take only
// overlaps Tomb Editor marked traversable for them, which older levels never marked (the bit
// was unused). So the amphibious group is the water one, and every overlap is traversable:
// those creatures go where they went (Pathfinding.cs, TombEngine.cs of Tomb Editor 1.10.1
// and 1.11; Game/control/lot.cpp and box.cpp of 1.10.1 and 2.0.2).
const ZONE_GROUPS_BEFORE_1_11 = 5;
const ZONE_WATER = 2;
const OVERLAP_AMPHIBIOUS_TRAVERSABLE = 0x4000;

function migrateZones(r: ByteReader, w: ByteWriter, boxCount: number, overlapCount: number): void {
	for (let i = 0; i < overlapCount; i++) {
		w.int32(r.int32()); // Box.
		w.int32(r.int32() | OVERLAP_AMPHIBIOUS_TRAVERSABLE);
	}
	r.skip(4);
	w.int32(ZONE_GROUPS_BEFORE_1_11 + 1);
	const groupSize = boxCount * 4;
	for (let flip = 0; flip < 2; flip++) {
		const groups = Array.from({ length: ZONE_GROUPS_BEFORE_1_11 }, () => r.slice(groupSize));
		groups.splice(ZONE_WATER + 1, 0, groups[ZONE_WATER]);
		for (const group of groups)
			w.bytes(group);
	}
}

// The floor data of a second block: its triggers, as 16-bit words.
export function readFloorData(data: Uint8Array): Int16Array {
	const r = new ByteReader(data);
	skipRooms(r);
	const words = new Int16Array(r.count(CUBE_COUNT_MAX));
	for (let i = 0; i < words.length; i++)
		words[i] = r.int16();
	return words;
}

// The second block: rooms, objects, sprites, boxes, mirrors, animated textures, materials.
// models names objects whose model is given to another object as well, unless it has one.
export function migrateGeometryBlock(data: Uint8Array, report: MigrationReport, models = new Map<number, number>()): { data: Uint8Array; materials: Material[] } {
	const r = new ByteReader(data);
	const w = new ByteWriter(Math.ceil(data.length * 1.25));
	let mark = 0;
	const copy = () => {
		w.bytes(data.subarray(mark, r.position));
		mark = r.position;
	};
	const halveColors = (floatCount: number) => {
		copy();
		for (let i = 0; i < floatCount; i++)
			w.float(r.float() * COLOR_SCALE);
		mark = r.position;
	};

	skipRooms(r, halveColors);
	const floorDataCount = r.int32();
	if (floorDataCount < 0)
		throw new LevelDataError(`The level has ${floorDataCount} words of floor data.`);
	r.skip(floorDataCount * 2);

	skipMeshes(r);
	const boneCount = r.count();
	r.skip(boneCount * 4);

	const modelCount = r.count();
	copy();
	const modelCountAt = w.length - 4;
	const objects = new Set<number>();
	const copies: { object: number; model: Uint8Array }[] = [];
	for (let i = 0; i < modelCount; i++) {
		const modelAt = w.length;
		const object = r.int32();
		r.skip(16); // Skin, mesh count, first mesh, first bone.
		const animationCount = r.count();
		copy();
		for (let j = 0; j < animationCount; j++)
			migrateAnimation(r, w, report);
		mark = r.position;
		objects.add(object);
		const other = models.get(object);
		if (other !== undefined)
			copies.push({ object: other, model: w.result().slice(modelAt + 4) });
	}
	const added = copies.filter(copy => !objects.has(copy.object));
	for (const { object, model } of added) {
		w.int32(object);
		w.bytes(model);
	}
	w.setInt32(modelCountAt, modelCount + added.length);

	const staticCount = r.count();
	r.skip(staticCount * 38);

	const spriteCount = r.count();
	r.skip(spriteCount * 36);
	const sequenceCount = r.count();
	r.skip(sequenceCount * 8);

	const boxCount = r.count(CUBE_COUNT_MAX);
	r.skip(boxCount * 28);
	const overlapCount = r.count(CUBE_COUNT_MAX);
	const overlapStart = r.position;
	r.skip(overlapCount * 8);
	const zoneGroupCount = r.count(CUBE_COUNT_MAX);
	r.skip(2 * zoneGroupCount * boxCount * 4);
	if (zoneGroupCount === ZONE_GROUPS_BEFORE_1_11) {
		r.position = overlapStart;
		copy();
		migrateZones(r, w, boxCount, overlapCount);
		mark = r.position;
		report.notes.push('Its pathfinding zones were given the amphibious zone TombEngine 1.11 added: their water zone, as crocodiles and big rats used before.');
	}

	const mirrorCount = r.count();
	r.skip(mirrorCount * 23);

	const sequenceTextureCount = r.count();
	for (let i = 0; i < sequenceTextureCount; i++) {
		r.skip(4 + 1 + 1 + 4 + 4); // Atlas, fps, type, UV rotation direction and speed.
		const frameCount = r.count();
		r.skip(frameCount * 32);
	}
	copy();

	// Their four parameter vectors are left out: no shader of 1.11 read them.
	const materials: Material[] = [];
	const materialCount = r.count();
	for (let i = 0; i < materialCount; i++) {
		const name = r.string();
		const type = r.int32();
		r.skip(64);
		const flags = r.slice(6);
		materials.push({ name, type, flags });
	}
	if (r.remaining !== 0)
		throw new LevelDataError(`The level's second block has ${r.remaining} bytes past its materials.`);

	const unknown = materials.filter(material => material.type < 0 || material.type >= MATERIAL_TYPE_COUNT).length;
	if (unknown > 0)
		report.notes.push(`${unknown} materials of a type 2.0 doesn't know were kept as they are.`);

	writeMaterialDefinitions(w, materialTypes(materials));
	return { data: w.result(), materials };
}

function skipNamed(r: ByteReader, count: number, fixedSize: number): void {
	for (let i = 0; i < count; i++) {
		r.skip(fixedSize);
		r.skipString();
	}
}

function skipEvents(r: ByteReader): void {
	const eventCount = r.count();
	for (let i = 0; i < eventCount; i++) {
		r.skip(8); // Type, mode.
		r.skipString(); // Function.
		r.skipString(); // Data.
		r.skip(5); // Call counter, enabled.
	}
}

// Lua string literal of a name, its bytes as they are.
function luaString(name: Uint8Array): Uint8Array {
	const out: number[] = [0x22];
	for (const byte of name) {
		if (byte === 0x22 || byte === 0x5c)
			out.push(0x5c, byte);
		else if (byte < 0x20 || byte === 0x7f)
			out.push(...new TextEncoder().encode(`\\${byte.toString().padStart(3, '0')}`));
		else
			out.push(byte);
	}
	out.push(0x22);
	return new Uint8Array(out);
}

// The property blob: each material's properties, as Tomb Editor 2.0 writes them by default.
function propertyScript(materials: Material[]): { count: number; script: Uint8Array } {
	const encoder = new TextEncoder();
	const parts: Uint8Array[] = [encoder.encode('-- Auto-generated property assignment script.\n\n-- Materials: as TombEngine 1.11 drew them.\n\n')];
	let count = 0;
	const seen = new Set<string>();
	for (const material of materials) {
		const key = material.name.join(',');
		const properties = MATERIAL_PROPERTIES[material.type];
		if (properties === undefined || material.name.length === 0 || seen.has(key))
			continue;
		seen.add(key);
		for (const [name, , value] of properties) {
			parts.push(encoder.encode('TEN.Objects.GetMaterialByName('), luaString(material.name), encoder.encode(`):SetProperty("${name}", ${value})\n`));
			count++;
		}
	}
	const length = parts.reduce((sum, part) => sum + part.length, 0);
	const script = new Uint8Array(length);
	let at = 0;
	for (const part of parts) {
		script.set(part, at);
		at += part.length;
	}
	return { count, script };
}

// The third block: rooms' names and contents, items, AI objects, cameras, sound sources, event sets.
// Flyby cameras of 1.10 (40 bytes, sequence and camera numbers as bytes, room as int16) are
// written as 1.11's (46 bytes, those as int32).
export function migrateDynamicBlock(data: Uint8Array, materials: Material[], report: MigrationReport, flybys: '1.10' | '1.11' = '1.11'): Uint8Array {
	const r = new ByteReader(data);
	const w = new ByteWriter(data.length + 4096);
	let mark = 0;
	const copy = () => {
		w.bytes(data.subarray(mark, r.position));
		mark = r.position;
	};
	const halveColor = () => {
		copy();
		w.vector(r.vector(3).map(value => value * COLOR_SCALE));
		mark = r.position;
	};

	// LoadDynamicRoomData.
	const roomCount = r.count();
	for (let i = 0; i < roomCount; i++) {
		r.skipString(); // Name.
		const tagCount = r.count();
		for (let j = 0; j < tagCount; j++)
			r.skipString();
		halveColor(); // Ambient light.
		r.skip(20); // Flipped room, flags, mesh effect, reverb, flip number.
		const staticCount = r.count();
		for (let j = 0; j < staticCount; j++) {
			r.skip(12 + 6 + 4 + 2); // Position, orientation, scale, flags.
			halveColor();
			r.skip(4 + 2 + 2); // Alpha, slot, hit points.
			r.skipString();
		}
		const volumeCount = r.count();
		for (let j = 0; j < volumeCount; j++) {
			r.skip(4 + 12 + 16 + 12 + 2); // Type, position, orientation, scale, enabled, adjacent rooms.
			r.skipString();
			r.skip(4); // Event set.
		}
	}

	const itemCount = r.count();
	for (let i = 0; i < itemCount; i++) {
		r.skip(2 + 2 + 12 + 6); // Object, room, position, orientation.
		halveColor();
		r.skip(4 + 2 + 2); // Alpha, OCB, flags.
		r.skipString();
	}
	skipNamed(r, r.count(), 30); // AI objects.
	skipNamed(r, r.count(), 24); // Cameras.
	copy();

	// Flyby cameras: 2.0 reads 1.11's fields one by one, then depth of field.
	const flybyCount = r.count();
	w.int32(flybyCount);
	for (let i = 0; i < flybyCount; i++) {
		if (flybys === '1.11') {
			w.bytes(r.slice(46));
		} else {
			w.bytes(r.slice(24)); // Position, target.
			w.int32(r.uint8()); // Sequence.
			w.int32(r.uint8()); // Camera.
			for (let k = 0; k < 5; k++) // FOV, roll, timer, speed, flags.
				w.int16(r.int16());
			w.int32(r.int16()); // Room.
			r.skip(2);
		}
		w.int32(0); // DOFMode::None.
		w.vector([0, 0, 0]); // Distance, range, strength.
	}
	mark = r.position;

	skipNamed(r, r.count(), 20); // Sinks.
	skipNamed(r, r.count(), 20); // Sound sources.
	copy();

	// Materials, as 2.0 reads them here.
	w.int32(materials.length);
	for (const material of materials) {
		w.string(material.name);
		w.int32(material.type);
		w.bytes(material.flags);
	}

	// Event sets, to the end of the block.
	if (r.count() > 0) {
		const globalCount = r.count();
		for (let i = 0; i < globalCount; i++) {
			r.skipString();
			skipEvents(r);
		}
		const volumeCount = r.count();
		for (let i = 0; i < volumeCount; i++) {
			r.skipString();
			r.skip(4); // Activators.
			skipEvents(r);
		}
	}
	if (r.remaining !== 0)
		throw new LevelDataError(`The level's third block has ${r.remaining} bytes past its event sets.`);
	copy();

	const properties = propertyScript(materials);
	w.int32(properties.count);
	if (properties.count > 0)
		w.string(properties.script);

	return w.result();
}
