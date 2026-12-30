// Where a thing's animation jumps back to its start, for levels of TombEngine 1.0.0 to 1.4.
//
// The steps of an escalator move on by one step and start over: from one of the game's thirty
// steps a second to the next they jump back by all they moved, which nobody sees, as each then
// lies where the next one was. Up to 1.4 TombEngine drew one picture for each of the game's steps.
// 1.5 added high framerate mode, which draws pictures between them, with every object part of the
// way from its place before to its place after: halfway through the jump the steps lie in the
// wrong place, once every turn. With it 1.5 added the animation command that leaves those
// pictures out for one of the game's steps (DisableInterpolation, 40b09be39), for authors to set
// where an animation jumps. Levels made before couldn't have it, so they get it here.
//
// The command holds back the whole object, so things that move on by their animation don't get
// it: where theirs starts over, they went on by what it takes back. Nor do Lara, vehicles and
// creatures, which their own code moves.

export interface Pose {
	root: ArrayLike<number>;
	bones: ArrayLike<number>; // Quaternions, x y z w.
}

export interface PlayedAnimation {
	endFrame: number;
	next: number; // The animation after it, counted from the object's first.
	nextFrame: number;
	moves: boolean; // Whether it moves the object itself, by a velocity or a command.
	pose(frame: number): Pose;
}

export interface Jump {
	animation: number;
	frame: number; // The last one before the jump.
}

type Vector = [number, number, number];

// The first object after Lara, the vehicles and the creatures (ID_SPRINGBOARD).
const FIRST_THING = 320;
// A jump is at least so long (units, radians), and so many times what the object moves in the
// steps before and after it.
const LEAST_DISTANCE = 16;
const LEAST_ANGLE = 10 * Math.PI / 180;
const TIMES_MOTION = 3;
// Of the way the object went before the jump, all in one direction, it takes back all but this.
const LEFT_OVER = 0.5;

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vector) => Math.sqrt(dot(a, a));
const add = (a: Vector, b: Vector): Vector => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

const moved = (a: Pose, b: Pose): Vector => [b.root[0] - a.root[0], b.root[1] - a.root[1], b.root[2] - a.root[2]];

// The turn of a bone from one pose to another: its axis, as long as its angle.
function turned(a: Pose, b: Pose, bone: number): Vector {
	const [ax, ay, az, aw] = [0, 1, 2, 3].map(k => a.bones[bone * 4 + k]);
	const [bx, by, bz, bw] = [0, 1, 2, 3].map(k => b.bones[bone * 4 + k]);
	// b times the inverse of a.
	const w = bw * aw + bx * ax + by * ay + bz * az;
	const axis: Vector = [
		bx * aw - bw * ax - by * az + bz * ay,
		by * aw - bw * ay - bz * ax + bx * az,
		bz * aw - bw * az - bx * ay + by * ax,
	];
	const sin = length(axis);
	if (sin < 1e-6)
		return [0, 0, 0];
	const scale = 2 * Math.atan2(w < 0 ? -sin : sin, Math.abs(w)) / sin;
	return [axis[0] * scale, axis[1] * scale, axis[2] * scale];
}

// Of motions in a circle (the last leads to the first), those that take back the way before them.
function takingBack(motions: Vector[], least: number, found: Set<number>): void {
	const count = motions.length;
	const at = (i: number) => motions[(i + count) % count];
	for (let i = 0; i < count; i++) {
		const jump = at(i);
		const [before, after] = [at(i - 1), at(i + 1)];
		if (length(jump) < least || length(jump) < TIMES_MOTION * Math.max(length(before), length(after)))
			continue;
		if (dot(before, after) < 0 || dot(jump, before) > 0 || dot(jump, after) > 0)
			continue;
		let way: Vector = [0, 0, 0];
		for (let k = 1; k < count && dot(at(i - k), jump) <= 0; k++)
			way = add(way, at(i - k));
		if (length(add(way, jump)) <= LEFT_OVER * length(jump))
			found.add(i);
	}
}

// Where an object's animations jump back, each played over and over or leading to each other in a
// circle.
export function findJumps(object: number, animations: PlayedAnimation[]): Jump[] {
	const jumps: Jump[] = [];
	if (object < FIRST_THING)
		return jumps;

	const reachedFrom = new Map<number, number>();
	for (let first = 0; first < animations.length; first++) {
		const way: number[] = [];
		let next = first;
		for (; animations[next] && !reachedFrom.has(next); next = animations[next].next) {
			reachedFrom.set(next, first);
			way.push(next);
		}
		if (!animations[next] || reachedFrom.get(next) !== first)
			continue; // It ends, or leads to a circle looked at before.

		const circle = way.slice(way.indexOf(next));
		if (circle.some(index => animations[index].moves))
			continue;
		const turn: (Jump & { pose: Pose })[] = [];
		circle.forEach((animation, i) => {
			const { endFrame, pose } = animations[animation];
			const entered = animations[circle.at(i - 1)!].nextFrame;
			for (let frame = Math.max(0, Math.min(entered, endFrame)); frame <= endFrame; frame++)
				turn.push({ animation, frame, pose: pose(frame) });
		});
		if (turn.length < 3)
			continue;

		const found = new Set<number>();
		const after = (i: number) => turn[(i + 1) % turn.length].pose;
		takingBack(turn.map(({ pose }, i) => moved(pose, after(i))), LEAST_DISTANCE, found);
		const boneCount = Math.min(...turn.map(({ pose }) => pose.bones.length)) / 4;
		for (let bone = 0; bone < boneCount; bone++)
			takingBack(turn.map(({ pose }, i) => turned(pose, after(i), bone)), LEAST_ANGLE, found);
		for (const i of [...found].sort((a, b) => a - b))
			jumps.push({ animation: turn[i].animation, frame: turn[i].frame });
	}
	return jumps;
}
