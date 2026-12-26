// A level of TombEngine 1.0.0 to 1.5, in the layout of 1.6, whose loader 1.7 and 1.8 kept
// (then migrated as a level of 1.8 is).
//
// Up to 1.5 a level was one zlib stream (container.ts) holding, in order: textures, rooms (all
// their data), floor data, objects, sprites, cameras, sound sources, boxes, animated textures,
// items, AI objects, event sets, samples (Specific/level.cpp at each release's commit: 1.0.0
// v.1.0.0, 1.0.1 v.1.0.1, 1.0.2 0924111dc, 1.0.8 332354a0f, 1.1 1a53d3a1b, 1.2 e7ffb94d1, 1.3 72ae2842e, 1.4 3189b8093, 1.5
// 0b5ea0db7). 1.6 put those in three blocks: textures and samples; rooms' geometry, sectors
// and lights, floor data, objects, sprites, boxes, mirrors, animated textures; rooms' names,
// tags, ambient light, flags, statics and volumes, items, AI objects, cameras, sound sources,
// event sets. The records kept their bytes, but:
// - animation commands, int16 up to 1.5, are int32 in 1.6, and the place a sound plays in,
//   up to then the top four bits of its number, follows it as a value of its own;
// - each event says whether it is enabled (1.6): all were;
// - mirrors came (1.6): none.
// Earlier layouts differ more:
// - before 1.3, volumes had no enabled flag (all were) nor whether they detect activators in
//   adjacent rooms (they didn't: only those in their own room), and event sets were all
//   volumes', each with its three events (enter, inside, leave) in that order; 1.3 added
//   global ones and gave each event its type (the same numbers);
// - before 1.0.6, sprites were preceded by TR4's "SPR\0", which 1.0.6 stopped reading
//   (81914dea1) and Tomb Editor 1.6.4 writing;
// - before 1.0.7, zones were TR4's: not counted, five ground groups (skeleton-like, basic,
//   crocodile-like, baddy-like, Von Croy-like) and a flying one for each flip state; from
//   1.0.7 they are counted, and grouped skeleton, basic, water (the crocodile-like rules),
//   human (the baddy-like rules), flyer, which is what the older ones become, Von Croy's
//   left out (TombEngine.cs and Pathfinding.cs of Tomb Editor 1.6.3 and 1.6.4);
// - Tomb Editor 1.5.1 to 1.6.0 gave a room without another state the flip number 0, 1.6.4 and
//   later -1, which the engine looks for since 43a47f2dd: with any other it takes the room for
//   a state that is off, in which Lara touches nothing (no switch, pickup or door);
// - before 1.0.1, rooms had no names nor tags and volumes no names; items, statics and AI
//   objects turned around the vertical axis only, and statics had no scale; and animations
//   had TR4's speeds, forward and sideways: one at the first frame and what each frame adds,
//   in 65536ths, where 1.0.1 has the speeds (sideways, down, forward) the animation starts
//   and ends with, reached one frame past its last (Game/animation.cpp of both);
// - up to 1.0.6 a wall switch with OCB 3 or 4 (a large or giant button) could be pushed only at
//   rest in state 0, pressed it was in 1; since 1.0.7 (fface0419) only the other way round.

import { ByteReader, ByteWriter, LevelDataError } from './bytes.ts';

const CUBE_COUNT_MAX = 1024 * 1024 * 1024;

// The first release laid out so: 1.0.0, 1.0.1 to 1.0.5, 1.0.6, 1.0.7 to 1.2, 1.3 to 1.5.
export type OldLayout = '1.0.0' | '1.0.2' | '1.0.6' | '1.0.7' | '1.3';

// Newest first: a level is read as the first whose walk ends where its data does.
export const OLD_LAYOUTS: readonly OldLayout[] = ['1.3', '1.0.7', '1.0.6', '1.0.2', '1.0.0'];

export interface LevelBlocks {
	media: Uint8Array;
	geometry: Uint8Array;
	dynamic: Uint8Array;
}

// Where parts of the second block were written.
interface ObjectPlaces {
	animations: number;
	dispatches: number;
	models: number;
}

// TR4's zone groups of 1.0.2's levels, for each of 1.0.7's: skeleton, basic, water, human, flyer.
const OLD_ZONE_GROUPS = 6;
const ZONES_FROM_OLD = [0, 1, 2, 3, 5];
const SPR = 0x00525053;

// An animation of the second block: 17 values, the last four its state dispatches' count and
// index and its commands'.
const ANIMATION_SIZE = 68;
const STATE_OFFSET = 8;
const DISPATCH_COUNT_OFFSET = 52;
const DISPATCH_INDEX_OFFSET = 56;
const COMMAND_COUNT_OFFSET = 60;
const COMMAND_INDEX_OFFSET = 64;
const DISPATCH_SIZE = 12; // State, count and index of its frame ranges.
const MODEL_SIZE = 24;
const MODEL_ANIMATION_OFFSET = 20;
const ITEM_SIZE = 42; // Without the name.
const ITEM_OCB_OFFSET = 38;

// Integers after each command type (AnimCommandType) up to 1.5: 1.6's, but for the sound's.
const COMMAND_ARGUMENTS = [0, 3, 2, 0, 0, 2, 2, 1];
const SOUND_EFFECT = 5;
const SOUND_ID_MASK = 0x0fff;
const SOUND_PLACES = new Map([[0x4000, 1], [0x8000, 2], [0x1000, 3], [0x2000, 4]]); // Land, water, swamp, underwater; else always.
const FULL_SCALE = new Uint8Array(new Float32Array([1]).buffer);

// Named records of 1.0.0 (their bytes up to an angle around the vertical axis, and from there
// to their name) as 1.0.1's, with the two other angles, and after them more bytes, which a
// static's scale is.
function turnedRecords(r: ByteReader, before: number, after: number, added = new Uint8Array(0)): Uint8Array {
	const count = r.count();
	const w = new ByteWriter(64 + count * (before + after + 32));
	w.int32(count);
	for (let i = 0; i < count; i++) {
		w.bytes(r.slice(before));
		w.int16(0);
		w.int16(0);
		w.bytes(added);
		const start = r.position;
		r.skip(after);
		r.skipString();
		w.bytes(r.bytes.subarray(start, r.position));
	}
	return w.result();
}

// Wall switches (ID_SWITCH_TYPE1 to 16), and the OCBs that make one a large or giant button.
const FIRST_WALL_SWITCH = 800;
const LAST_WALL_SWITCH = 815;
const BUTTON_OCBS = [3, 4];

function skipNamed(r: ByteReader, count: number, fixedSize: number): void {
	for (let i = 0; i < count; i++) {
		r.skip(fixedSize);
		r.skipString();
	}
}

function skipTextures(r: ByteReader): void {
	// Rooms', moveables', statics', animated textures' (with normal maps), then sprites'.
	for (let list = 0; list < 5; list++) {
		const textureCount = r.count();
		for (let i = 0; i < textureCount; i++) {
			r.skip(8); // Width, height.
			r.skip(r.count(CUBE_COUNT_MAX)); // Color map.
			if (list < 4 && r.uint8() !== 0)
				r.skip(r.count(CUBE_COUNT_MAX)); // Normal map.
		}
	}
	r.skip(8); // The sky's width, height,
	r.skip(r.count(CUBE_COUNT_MAX)); // and color map.
}

// Buckets of rooms (no shine) and meshes (shine), as 1.5 and 1.6 read them.
function skipBuckets(r: ByteReader, withShine: boolean): void {
	const bucketCount = r.count();
	for (let i = 0; i < bucketCount; i++) {
		r.skip(6); // Texture, blend mode, animated.
		const polygonCount = r.count(CUBE_COUNT_MAX);
		for (let p = 0; p < polygonCount; p++) {
			const shape = r.int32();
			if (shape !== 0 && shape !== 1)
				throw new LevelDataError(`A polygon has shape ${shape}.`);
			r.skip(8 + (withShine ? 4 : 0)); // Animated sequence and frame, shine.
			r.skip((shape === 0 ? 4 : 3) * (4 + 8 + 12 + 12 + 12)); // Indices, UVs, normals, tangents, binormals.
		}
	}
}

// Rooms: each one's geometry, sectors and lights go to the second block, its name, tags,
// ambient light, statics, volumes and flags to the third.
function splitRooms(r: ByteReader, geometry: ByteWriter, dynamic: ByteWriter, layout: OldLayout): void {
	const data = r.bytes;
	const roomCount = r.count();
	geometry.int32(roomCount);
	dynamic.int32(roomCount);
	const flippedRooms: number[] = [];
	const flipNumbers: number[] = []; // Where they are written.
	for (let i = 0; i < roomCount; i++) {
		let start = r.position;
		if (layout === '1.0.0') {
			dynamic.uint8(0); // An empty name,
			dynamic.int32(0); // no tags.
		} else {
			r.skipString(); // Name.
			const tagCount = r.count();
			for (let j = 0; j < tagCount; j++)
				r.skipString();
			dynamic.bytes(data.subarray(start, r.position));
		}

		start = r.position;
		r.skip(16); // Position x and z, bottom and top.
		const vertexCount = r.count(CUBE_COUNT_MAX);
		r.skip(vertexCount * 36); // Positions, colors, effects.
		skipBuckets(r, false);
		r.skip(r.count() * 62); // Portals.
		const zSize = r.int32();
		const xSize = r.int32();
		if (zSize < 0 || xSize < 0 || zSize * xSize > CUBE_COUNT_MAX)
			throw new LevelDataError(`Room ${i} has ${xSize} x ${zSize} sectors.`);
		r.skip(xSize * zSize * 100);
		geometry.bytes(data.subarray(start, r.position));

		dynamic.bytes(r.slice(12)); // Ambient light.
		start = r.position;
		r.skip(r.count() * 58); // Lights.
		geometry.bytes(data.subarray(start, r.position));

		// Statics and volumes, which 1.6 reads after the room's flags.
		start = r.position;
		let statics: Uint8Array;
		if (layout === '1.0.0') {
			statics = turnedRecords(r, 12 + 2, 2 + 16 + 2 + 2, FULL_SCALE);
		} else {
			skipNamed(r, r.count(), 12 + 6 + 4 + 2 + 16 + 2 + 2); // Statics.
			statics = data.subarray(start, r.position);
		}
		const volumes = new ByteWriter(64);
		const volumeCount = r.count();
		volumes.int32(volumeCount);
		for (let j = 0; j < volumeCount; j++) {
			volumes.bytes(r.slice(4 + 12 + 16 + 12)); // Type, position, orientation, scale.
			if (layout === '1.3') {
				volumes.bytes(r.slice(2)); // Enabled, adjacent rooms.
			} else {
				volumes.uint8(1);
				volumes.uint8(0);
			}
			start = r.position;
			if (layout === '1.0.0')
				volumes.uint8(0); // An empty name.
			else
				r.skipString(); // Name.
			r.skip(4); // Event set.
			volumes.bytes(data.subarray(start, r.position));
		}
		flippedRooms.push(r.int32());
		dynamic.int32(flippedRooms[i]);
		dynamic.bytes(r.slice(16)); // Flags, mesh effect, reverb, flip number.
		flipNumbers.push(dynamic.length - 4);
		dynamic.bytes(statics);
		dynamic.bytes(volumes.result());
	}

	const pairedRooms = new Set(flippedRooms);
	for (let i = 0; i < roomCount; i++) {
		if (flippedRooms[i] < 0 && !pairedRooms.has(i))
			dynamic.setInt32(flipNumbers[i], -1);
	}

	const floorDataCount = r.count(CUBE_COUNT_MAX);
	geometry.int32(floorDataCount);
	geometry.bytes(r.slice(floorDataCount * 2));
}

// The animations of 1.0.0, with 1.0.1's speeds.
function copyAnimations1_0_0(r: ByteReader, w: ByteWriter): void {
	const animationCount = r.count();
	w.int32(animationCount);
	for (let i = 0; i < animationCount; i++) {
		w.bytes(r.slice(12)); // First keyframe, interpolation, state.
		const [forward, forwardAdded, sideways, sidewaysAdded] = r.vector(4).map(value => value / 65536);
		const frameStart = r.int32();
		const frameEnd = r.int32();
		const frameCount = frameEnd - frameStart + 1;
		w.vector([sideways, 0, forward]);
		w.vector([sideways + sidewaysAdded * frameCount, 0, forward + forwardAdded * frameCount]);
		w.int32(frameStart);
		w.int32(frameEnd);
		w.bytes(r.slice(24)); // Next animation and frame, state dispatches, commands.
	}
}

// The commands of the animations written before, each animation's after the other's.
function copyCommands(r: ByteReader, w: ByteWriter, animationsAt: number): void {
	const written = w.result();
	const view = new DataView(written.buffer, written.byteOffset, written.length);
	const animations: number[][] = [];
	for (let i = 0; i < view.getInt32(animationsAt, true); i++) {
		const at = animationsAt + 4 + i * ANIMATION_SIZE;
		animations.push([at, view.getInt32(at + COMMAND_COUNT_OFFSET, true), view.getInt32(at + COMMAND_INDEX_OFFSET, true)]);
	}

	const oldCount = r.count(CUBE_COUNT_MAX);
	const old = new DataView(r.bytes.buffer, r.bytes.byteOffset + r.position, oldCount * 2);
	r.skip(oldCount * 2);

	const commands: number[] = [];
	for (const [at, count, index] of animations) {
		w.setInt32(at + COMMAND_INDEX_OFFSET, commands.length);
		let copied = 0;
		for (let from = index; copied < count && from >= 0 && from < oldCount; copied++) {
			const type = old.getInt16(from++ * 2, true);
			const argumentCount = COMMAND_ARGUMENTS[type] ?? 0;
			if (from + argumentCount > oldCount)
				break;
			commands.push(type);
			for (let i = 0; i < argumentCount; i++)
				commands.push(old.getInt16(from++ * 2, true));
			if (type === SOUND_EFFECT) {
				const sound = commands.pop()! & 0xffff;
				commands.push(sound & SOUND_ID_MASK, SOUND_PLACES.get(sound & ~SOUND_ID_MASK) ?? 0);
			}
		}
		w.setInt32(at + COMMAND_COUNT_OFFSET, copied);
	}

	w.int32(commands.length);
	for (const command of commands)
		w.int32(command);
}

// Objects, their commands made 1.6's.
function copyObjects(r: ByteReader, w: ByteWriter, layout: OldLayout): ObjectPlaces {
	const data = r.bytes;
	let start = r.position;
	const meshCount = r.count();
	for (let i = 0; i < meshCount; i++) {
		r.skip(17); // Light mode, sphere.
		const vertexCount = r.count(CUBE_COUNT_MAX);
		r.skip(vertexCount * 40); // Positions, colors, effects, bones.
		skipBuckets(r, true);
	}
	w.bytes(data.subarray(start, r.position));

	const animationsAt = w.length;
	start = r.position;
	if (layout === '1.0.0') {
		copyAnimations1_0_0(r, w);
		start = r.position;
	} else {
		r.skip(r.count() * ANIMATION_SIZE);
	}
	const dispatchesAt = w.length + r.position - start;
	r.skip(r.count() * DISPATCH_SIZE);
	r.skip(r.count() * 16); // Their frame ranges.
	w.bytes(data.subarray(start, r.position));
	copyCommands(r, w, animationsAt);

	start = r.position;
	r.skip(r.count() * 4); // Bones.
	const frameCount = r.count(CUBE_COUNT_MAX);
	for (let i = 0; i < frameCount; i++) {
		r.skip(18); // Bounding box, offset.
		const angleCount = r.int16();
		if (angleCount < 0)
			throw new LevelDataError(`A keyframe has ${angleCount} angles.`);
		r.skip(angleCount * 16);
	}
	const modelsAt = w.length + r.position - start;
	r.skip(r.count() * MODEL_SIZE);
	r.skip(r.count() * 38); // Statics.
	w.bytes(data.subarray(start, r.position));
	return { animations: animationsAt, dispatches: dispatchesAt, models: modelsAt };
}

// Items, and which of them are large or giant buttons, as object numbers.
function copyItems(r: ByteReader, w: ByteWriter): Set<number> {
	const buttons = new Set<number>();
	const start = r.position;
	const view = new DataView(r.bytes.buffer, r.bytes.byteOffset, r.bytes.length);
	const itemCount = r.count();
	for (let i = 0; i < itemCount; i++) {
		const object = view.getInt16(r.position, true);
		const ocb = view.getInt16(r.position + ITEM_OCB_OFFSET, true);
		if (object >= FIRST_WALL_SWITCH && object <= LAST_WALL_SWITCH && BUTTON_OCBS.includes(ocb))
			buttons.add(object);
		r.skip(ITEM_SIZE);
		r.skipString(); // Name.
	}
	w.bytes(r.bytes.subarray(start, r.position));
	return buttons;
}

// Swaps states 0 and 1 of buttons that rest in 0.
function turnButtons(w: ByteWriter, places: ObjectPlaces, buttons: Set<number>): void {
	const written = w.result();
	const view = new DataView(written.buffer, written.byteOffset, written.length);
	const value = (at: number) => view.getInt32(at, true);
	const swap = (at: number) => {
		if (value(at) === 0 || value(at) === 1)
			w.setInt32(at, 1 - value(at));
	};

	const models: { object: number, firstAnimation: number }[] = [];
	for (let i = 0; i < value(places.models); i++) {
		const at = places.models + 4 + i * MODEL_SIZE;
		models.push({ object: value(at), firstAnimation: value(at + MODEL_ANIMATION_OFFSET) });
	}
	const animationCount = value(places.animations);
	for (const { object, firstAnimation } of models) {
		if (!buttons.has(object) || firstAnimation < 0 || firstAnimation >= animationCount)
			continue;
		const animationAt = (index: number) => places.animations + 4 + index * ANIMATION_SIZE;
		if (value(animationAt(firstAnimation) + STATE_OFFSET) !== 0)
			continue;
		const end = Math.min(animationCount, ...models.map(model => model.firstAnimation).filter(first => first > firstAnimation));
		for (let i = firstAnimation; i < end; i++) {
			const at = animationAt(i);
			swap(at + STATE_OFFSET);
			const firstDispatch = value(at + DISPATCH_INDEX_OFFSET);
			for (let j = 0; j < value(at + DISPATCH_COUNT_OFFSET); j++)
				swap(places.dispatches + 4 + (firstDispatch + j) * DISPATCH_SIZE);
		}
	}
}

// The AI objects of 1.0.0, whose angle came after their flags.
function copyAiObjects1_0_0(r: ByteReader, w: ByteWriter): void {
	const count = r.count();
	w.int32(count);
	for (let i = 0; i < count; i++) {
		w.bytes(r.slice(2 + 2 + 12)); // Object, room, position.
		const flags = r.slice(4); // OCB, flags.
		w.bytes(r.slice(2)); // Angle.
		w.int16(0);
		w.int16(0);
		w.bytes(flags);
		const start = r.position;
		r.skip(4); // Box.
		r.skipString(); // Name.
		w.bytes(r.bytes.subarray(start, r.position));
	}
}

// Boxes, overlaps and zones, the zones counted.
function copyBoxes(r: ByteReader, w: ByteWriter, layout: OldLayout): void {
	const data = r.bytes;
	const start = r.position;
	const boxCount = r.count(CUBE_COUNT_MAX);
	r.skip(boxCount * 28);
	r.skip(r.count(CUBE_COUNT_MAX) * 8); // Overlaps.
	if (layout !== '1.0.0' && layout !== '1.0.2' && layout !== '1.0.6') {
		r.skip(2 * r.count(16) * boxCount * 4);
		w.bytes(data.subarray(start, r.position));
		return;
	}
	w.bytes(data.subarray(start, r.position));
	w.int32(ZONES_FROM_OLD.length);
	for (let flip = 0; flip < 2; flip++) {
		const groups = Array.from({ length: OLD_ZONE_GROUPS }, () => r.slice(boxCount * 4));
		for (const group of ZONES_FROM_OLD)
			w.bytes(groups[group]);
	}
}

function copyAnimatedTextures(r: ByteReader, w: ByteWriter): void {
	const start = r.position;
	const sequenceCount = r.count();
	for (let i = 0; i < sequenceCount; i++) {
		r.skip(8); // Atlas, fps.
		r.skip(r.count() * 32); // Frames.
	}
	w.bytes(r.bytes.subarray(start, r.position));
}

function writeEvent(r: ByteReader, w: ByteWriter, type: number | null): void {
	w.int32(type ?? r.int32());
	const start = r.position;
	r.skip(4); // Mode.
	r.skipString(); // Function.
	r.skipString(); // Data.
	r.skip(4); // Call counter.
	w.bytes(r.bytes.subarray(start, r.position));
	w.uint8(1); // Enabled.
}

// Event sets, to the end of their section.
function copyEventSets(r: ByteReader, w: ByteWriter, layout: OldLayout): void {
	const setCount = r.count();
	w.int32(setCount);
	if (setCount === 0)
		return;

	if (layout !== '1.3') {
		w.int32(0); // Global event sets.
		w.int32(setCount);
		for (let i = 0; i < setCount; i++) {
			const start = r.position;
			r.skipString(); // Name.
			r.skip(4); // Activators.
			w.bytes(r.bytes.subarray(start, r.position));
			w.int32(3);
			for (let type = 0; type < 3; type++) // Enter, inside, leave.
				writeEvent(r, w, type);
		}
		return;
	}

	for (const kind of ['global', 'volume']) {
		const count = r.count();
		w.int32(count);
		for (let i = 0; i < count; i++) {
			const start = r.position;
			r.skipString(); // Name.
			if (kind === 'volume')
				r.skip(4); // Activators.
			w.bytes(r.bytes.subarray(start, r.position));
			const eventCount = r.count();
			w.int32(eventCount);
			for (let j = 0; j < eventCount; j++)
				writeEvent(r, w, null);
		}
	}
}

// The samples, which end the data: their walk checks it ends there.
function checkSamples(r: ByteReader): void {
	r.skip(r.int16() * 2); // Sound map.
	const infoCount = r.count();
	if (infoCount > 0) {
		r.skip(infoCount * 8); // Sample infos.
		const sampleCount = r.count();
		for (let i = 0; i < sampleCount; i++) {
			r.skip(4); // Uncompressed size.
			r.skip(r.count(CUBE_COUNT_MAX));
		}
	} else if (r.remaining === 4) {
		// Some levels say they have no samples after saying they have no sample infos; the
		// engine stops reading at the latter.
		if (r.int32() !== 0)
			throw new LevelDataError('The level has samples but no sample infos.');
	}
	if (r.remaining !== 0)
		throw new LevelDataError(`The level has ${r.remaining} bytes past its samples.`);
}

export function splitLevel1_5(data: Uint8Array, layout: OldLayout): LevelBlocks {
	const r = new ByteReader(data);
	const geometry = new ByteWriter(Math.ceil(data.length * 0.6));
	const dynamic = new ByteWriter(1 << 20);

	skipTextures(r);
	const texturesEnd = r.position;

	splitRooms(r, geometry, dynamic, layout);
	const places = copyObjects(r, geometry, layout);

	if ((layout === '1.0.0' || layout === '1.0.2') && r.int32() !== SPR)
		throw new LevelDataError('The sprites have no SPR mark.');
	let start = r.position;
	r.skip(r.count() * 36); // Sprites.
	r.skip(r.count() * 8); // Sprite sequences.
	geometry.bytes(data.subarray(start, r.position));

	start = r.position;
	skipNamed(r, r.count(), 24); // Cameras.
	r.skip(r.count() * 40); // Flyby cameras.
	skipNamed(r, r.count(), 20); // Sinks.
	skipNamed(r, r.count(), 20); // Sound sources.
	const cameras = data.subarray(start, r.position);

	copyBoxes(r, geometry, layout);
	geometry.int32(0); // Mirrors.
	copyAnimatedTextures(r, geometry);

	if (layout === '1.0.0') {
		// Arms Race, the one game of this layout, has no large or giant buttons.
		dynamic.bytes(turnedRecords(r, 2 + 2 + 12 + 2, 16 + 2 + 2)); // Items.
		copyAiObjects1_0_0(r, dynamic);
	} else {
		const buttons = copyItems(r, dynamic);
		if (layout === '1.0.2' || layout === '1.0.6')
			turnButtons(geometry, places, buttons);
		start = r.position;
		skipNamed(r, r.count(), 30); // AI objects.
		dynamic.bytes(data.subarray(start, r.position));
	}
	dynamic.bytes(cameras);
	copyEventSets(r, dynamic, layout);

	const samplesStart = r.position;
	checkSamples(r);

	const media = new Uint8Array(texturesEnd + data.length - samplesStart);
	media.set(data.subarray(0, texturesEnd), 0);
	media.set(data.subarray(samplesStart), texturesEnd);
	return { media, geometry: geometry.result(), dynamic: dynamic.result() };
}
