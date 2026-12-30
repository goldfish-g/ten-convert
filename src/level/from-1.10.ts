// The second block of a TombEngine 1.10 level, in the layout of 1.11 (then migrated as one).
//
// 1.10 kept its animations as TR4 did, in tables shared by all objects: animations,
// state dispatches and their frame ranges, commands as a list of integers, keyframes; an
// object pointed at its first animation, and animations at each other, their frames and
// their keyframes by numbers counted over the whole level. 1.11 keeps each object's
// animations with it, and numbers animations from the object's first and frames from the
// animation's first (Specific/level.cpp, Game/animation.cpp at v1.10.1; Game/Animation at
// v1.11). The rest of the block didn't change.
//
// What 1.10 did is what 1.11 does with the same numbers made relative:
// - an object's animations: from its first one to the next object's first (TE writes them
//   in order), linked animations counted from the object's first;
// - frames, dispatch frame ranges and the frames of commands: from the animation's first
//   frame (1.10 compared them with the item's frame number counted over the level);
// - keyframes: the animation's, one every Interpolation frames as in 1.10 (the next ones
//   blended between them the same way in both), bounding boxes as floats (centers and
//   extents of 16-bit boxes, which 1.11 turns back into the same integers);
// - velocities: 1.11 lerps between the same start and end;
// - commands: MoveOrigin's three integers (right, down, forward) and JumpVelocity's two
//   (vertical, forward) as 1.11's vectors, sounds, flipeffects and interpolation breaks
//   at their frames, the sound's environment numbered alike.
// What 1.10 wouldn't have done: levels made before TombEngine 1.5 get the command that leaves out
// the pictures between two of the game's steps where a thing's animation jumps back (see jumps.ts).

import { ByteReader, ByteWriter, LevelDataError } from './bytes.ts';
import { skipMeshes, skipRooms, slerp } from './from-1.11.ts';
import { findJumps, type Pose } from './jumps.ts';

interface Animation {
	framePtr: number;
	interpolation: number;
	state: number;
	velocityStart: number[];
	velocityEnd: number[];
	frameBase: number;
	frameEnd: number;
	nextAnim: number;
	nextFrame: number;
	dispatchCount: number;
	dispatchIndex: number;
	commandCount: number;
	commandIndex: number;
}

// Integers after each command type (AnimCommandType, numbered as in 1.11).
const COMMAND_ARGUMENTS = [0, 3, 2, 0, 0, 3, 2, 1];
const MOVE_ORIGIN = 1;
const JUMP_VELOCITY = 2;
const SOUND_EFFECT = 5;
const FLIPEFFECT = 6;
const DISABLE_INTERPOLATION = 7;

export interface Migration110Report {
	notes: string[];
}

// markJumps: for a level made before TombEngine 1.5.
export function migrateGeometryBlock1_10(data: Uint8Array, report: Migration110Report, markJumps = false): Uint8Array {
	const r = new ByteReader(data);

	skipRooms(r);
	const floorDataCount = r.int32();
	if (floorDataCount < 0)
		throw new LevelDataError(`The level has ${floorDataCount} words of floor data.`);
	r.skip(floorDataCount * 2);
	skipMeshes(r);
	const unchangedEnd = r.position;

	const animations: Animation[] = [];
	const animationCount = r.count();
	for (let i = 0; i < animationCount; i++) {
		animations.push({
			framePtr: r.int32(),
			interpolation: r.int32(),
			state: r.int32(),
			velocityStart: r.vector(3),
			velocityEnd: r.vector(3),
			frameBase: r.int32(),
			frameEnd: r.int32(),
			nextAnim: r.int32(),
			nextFrame: r.int32(),
			dispatchCount: r.int32(),
			dispatchIndex: r.int32(),
			commandCount: r.int32(),
			commandIndex: r.int32(),
		});
	}

	const changeCount = r.count();
	const changes = r.slice(changeCount * 12); // Target state, range count, first range.
	const changeView = new DataView(changes.buffer, changes.byteOffset, changes.byteLength);
	const rangeCount = r.count();
	const ranges = r.slice(rangeCount * 16); // Start and end frames, next animation and frame.
	const rangeView = new DataView(ranges.buffer, ranges.byteOffset, ranges.byteLength);
	const commandCount = r.count();
	const commandBytes = r.slice(commandCount * 4);
	const commands = new DataView(commandBytes.buffer, commandBytes.byteOffset, commandBytes.byteLength);

	const boneCount = r.count();
	const bones = r.slice(boneCount * 4);

	// Keyframes: where each starts.
	const frameCount = r.count();
	const frameStarts = new Int32Array(frameCount);
	for (let i = 0; i < frameCount; i++) {
		frameStarts[i] = r.position;
		r.skip(18); // Bounding box, offset (int16 each).
		const angleCount = r.int16();
		if (angleCount < 0)
			throw new LevelDataError(`Keyframe ${i} has ${angleCount} bone rotations.`);
		r.skip(angleCount * 16);
	}

	const models: number[][] = [];
	const modelCount = r.count();
	for (let i = 0; i < modelCount; i++) // Object, skin, mesh count, first mesh, first bone, first frame, first animation.
		models.push([r.int32(), r.int32(), r.int32(), r.int32(), r.int32(), r.int32(), r.int32()]);
	const restStart = r.position;

	// An object's animations run to the next object's first.
	const starts = [...new Set(models.map(model => model[6]).filter(index => index >= 0 && index < animationCount))].sort((a, b) => a - b);
	const animationEnd = (first: number) => starts.find(start => start > first) ?? animationCount;

	const w = new ByteWriter(Math.ceil(data.length * 1.1));
	w.bytes(data.subarray(0, unchangedEnd));
	w.int32(boneCount);
	w.bytes(bones);
	w.int32(modelCount);

	const frameOf = (animation: number, frame: number) =>
		animation >= 0 && animation < animationCount ? frame - animations[animation].frameBase : frame;
	let outside = 0;

	// Keyframes as far as 1.10 read them: up to the one after the last frame's.
	const keyframeCountOf = ({ framePtr, interpolation, frameBase, frameEnd }: Animation) => framePtr < 0 ? 0 :
		Math.max(0, Math.min(Math.ceil(Math.max(0, frameEnd - frameBase) / Math.max(1, interpolation)) + 1, frameCount - framePtr));
	const keyframeView = (index: number) => new DataView(data.buffer, data.byteOffset + frameStarts[index], 20);

	const keyframePose = (index: number): Pose => {
		const view = keyframeView(index);
		const at = frameStarts[index] + 20;
		return {
			root: [12, 14, 16].map(o => view.getInt16(o, true)),
			bones: new Float32Array(data.slice(at, at + view.getInt16(18, true) * 16).buffer),
		};
	};
	const poseOf = (anim: Animation, frame: number): Pose => {
		const interpolation = Math.max(1, anim.interpolation);
		const last = keyframeCountOf(anim) - 1;
		const at = frame / interpolation;
		const a = keyframePose(anim.framePtr + Math.min(Math.floor(at), last));
		const alpha = at % 1;
		if (alpha === 0)
			return a;
		const b = keyframePose(anim.framePtr + Math.min(Math.ceil(at), last));
		const bones: number[] = [];
		for (let i = 0; i < Math.min(a.bones.length, b.bones.length); i += 4)
			slerp(a.bones, i, b.bones, i, alpha, bones);
		return { root: [0, 1, 2].map(k => a.root[k] + (b.root[k] - a.root[k]) * alpha), bones };
	};
	// An animation's commands, each its type and arguments.
	const commandsOf = (anim: Animation): number[][] => {
		const out: number[][] = [];
		let at = anim.commandIndex;
		for (let c = 0; c < anim.commandCount && at < commandCount; c++) {
			const type = commands.getInt32(at * 4, true);
			const argumentCount = COMMAND_ARGUMENTS[type] ?? 0;
			const args: number[] = [];
			for (let i = 0; i < argumentCount && at + 1 + i < commandCount; i++)
				args.push(commands.getInt32((at + 1 + i) * 4, true));
			at += 1 + argumentCount;
			out.push([type, ...args]);
		}
		return out;
	};
	const jumpsOf = (object: number, first: number, count: number) => findJumps(object, animations.slice(first, first + count).map(anim => ({
		endFrame: keyframeCountOf(anim) > 0 ? anim.frameEnd - anim.frameBase : -1,
		next: anim.nextAnim - first,
		nextFrame: frameOf(anim.nextAnim, anim.nextFrame),
		moves: [...anim.velocityStart, ...anim.velocityEnd].some(velocity => velocity !== 0) ||
			commandsOf(anim).some(([type]) => type === MOVE_ORIGIN || type === JUMP_VELOCITY),
		pose: (frame: number) => poseOf(anim, frame),
	})));
	const jumping = new Set<number>();

	for (const model of models) {
		for (let i = 0; i < 5; i++)
			w.int32(model[i]);
		const first = model[6];
		const count = first >= 0 && first < animationCount ? animationEnd(first) - first : 0;
		w.int32(count);
		const jumps = markJumps ? jumpsOf(model[0], first, count) : [];
		if (jumps.length > 0)
			jumping.add(model[0]);

		for (let a = first; a < first + count; a++) {
			const anim = animations[a];
			if (anim.nextAnim < first || anim.nextAnim >= first + count)
				outside++;

			w.int32(anim.state);
			w.int32(anim.interpolation);
			w.int32(anim.frameEnd - anim.frameBase);
			w.int32(anim.nextAnim - first);
			w.int32(frameOf(anim.nextAnim, anim.nextFrame));
			w.int32(0); // Blend frame count.
			w.vector([0, 0, 1, 1, 0, 0, 1, 1]); // Blend curve.
			for (let axis = 0; axis < 3; axis++) // Fixed motion curves: start and end velocity.
				w.vector([0, anim.velocityStart[axis], 1, anim.velocityEnd[axis], 0, 0, 0, 0]);

			const keyframeCount = keyframeCountOf(anim);
			w.int32(keyframeCount);
			for (let k = 0; k < keyframeCount; k++) {
				const at = frameStarts[anim.framePtr + k];
				const view = keyframeView(anim.framePtr + k);
				const [x1, x2, y1, y2, z1, z2] = [0, 2, 4, 6, 8, 10].map(o => view.getInt16(o, true));
				w.vector([(x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2, (x2 - x1) / 2, (y2 - y1) / 2, (z2 - z1) / 2]);
				w.vector([12, 14, 16].map(o => view.getInt16(o, true)));
				const angleCount = view.getInt16(18, true);
				w.int32(angleCount);
				w.bytes(data.subarray(at + 20, at + 20 + angleCount * 16));
			}

			// A dispatch for each frame range of each state change, in order.
			const dispatches: number[][] = [];
			for (let c = anim.dispatchIndex; c < anim.dispatchIndex + anim.dispatchCount && c < changeCount; c++) {
				const state = changeView.getInt32(c * 12, true);
				const rangesHere = changeView.getInt32(c * 12 + 4, true);
				const firstRange = changeView.getInt32(c * 12 + 8, true);
				for (let g = firstRange; g < firstRange + rangesHere && g < rangeCount; g++) {
					const [start, end, nextAnim, nextFrame] = [0, 4, 8, 12].map(o => rangeView.getInt32(g * 16 + o, true));
					dispatches.push([state, start - anim.frameBase, end - anim.frameBase, nextAnim - first, frameOf(nextAnim, nextFrame)]);
				}
			}
			w.int32(dispatches.length);
			for (const [state, low, high, nextAnim, nextFrame] of dispatches) {
				w.int32(state);
				w.int32(low);
				w.int32(high);
				w.int32(nextAnim);
				w.int32(nextFrame);
				w.int32(nextFrame);
				w.int32(0); // Blend frame count.
				w.vector([0, 0, 1, 1, 0, 0, 1, 1]);
			}

			// Commands, from 1.10's integers.
			const out = commandsOf(anim);
			for (const jump of jumps)
				if (jump.animation === a - first)
					out.push([DISABLE_INTERPOLATION, jump.frame + anim.frameBase]);
			w.int32(out.length);
			for (const [type, ...args] of out) {
				w.int32(type);
				if (type === MOVE_ORIGIN)
					w.vector([args[0], args[1], args[2]]);
				else if (type === JUMP_VELOCITY)
					w.vector([0, args[0], args[1]]);
				else if (type === SOUND_EFFECT) {
					w.int32(args[1]); // Sound.
					w.int32(args[0] - anim.frameBase);
					w.int32(args[2]); // Environment.
				} else if (type === FLIPEFFECT) {
					w.int32(args[1]);
					w.int32(args[0] - anim.frameBase);
				} else if (type === DISABLE_INTERPOLATION)
					w.int32(args[0] - anim.frameBase);
			}
			w.int32(0); // Flags.
		}
	}
	if (outside > 0)
		report.notes.push(`${outside} animations link to another object's animations, which 1.11 can't (kept counted from the object's first).`);

	if (jumping.size > 0)
		report.notes.push(`Animations jump back without pictures between, as before TombEngine 1.5: objects ${[...jumping].join(', ')}.`);

	// Statics, sprites, boxes, mirrors, animated textures, materials: as they are.
	w.bytes(data.subarray(restStart));
	return w.result();
}
