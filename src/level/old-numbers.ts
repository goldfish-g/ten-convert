// The numbers of a level's things (their OCB) that 2.0.2 reads otherwise than the TombEngine the
// level was made for, written as 2.0.2 reads them. From the objects' code at each version:
// - Pushable blocks were written anew for 1.2. Before, 0x20 let one fall, and 0x40 with a height
//   in quarter blocks (0x1F) of two or more made it solid: Lara climbs it and stands on it. Since,
//   bit 0 lets one fall, the other bits mean other things, and solid blocks are objects of
//   their own (PUSHABLE_OBJECT_CLIMBABLE1 to 10), here with the model of the ordinary ones.
// - Keyholes: 1.0.9 (b7e2aaf18) to 1.2 took the key from Lara unless a switch trigger names the
//   keyhole, and a number is Lara's animation at it. Since 1.3 (528b92c0d) the number's sign
//   says it: she keeps the key with one above 0.
// - Flames (FLAME_EMITTER2): up to 1.9 a 4 was as large as any number without a size of its
//   own, since 1.10 (be595810c) it is the smallest.
// - Spiky walls without a speed stood still when they were set off; 2.0.2 moves them. No number
//   holds one, but the flag of a thing that is on until it is set off does: nothing puts such a
//   one on by itself, and being set off then leaves it where it is. It hurts Lara as before.

import { ByteReader } from './bytes.ts';

const PUSHABLES = 393; // PUSHABLE_OBJECT1, the first of ten.
const CLIMBABLES = 435; // PUSHABLE_OBJECT_CLIMBABLE1, the same.
const PUSHABLE_COUNT = 10;
const KEY_HOLES = 700; // KEY_HOLE1, the first of sixteen.
const KEY_HOLE_COUNT = 16;
const FLAME_EMITTER2 = 360;
const SPIKY_WALL = 339;

const OLD_BLOCK_FALLS = 0x20;
const OLD_BLOCK_SOLID = 0x40;
const OLD_BLOCK_HEIGHT = 0x1f;
const BLOCK_FALLS = 1;
const USE_KEY = 131; // Lara's animation at a keyhole without a number.
const FLAME_SMALLEST = 4;
const FLAME_LARGE = 5; // No size of its own, and nothing else it stands for.

const IS_ON = 0x3e00; // The flags of an item: all five switched, so it is on from the start,
const IS_REVERSED = 0x4000; // and off once they are where it would be on.

// TombEngine versions, as madeFor says them.
const V1_0_9 = 9;
const V1_2 = 20;
const V1_3 = 30;
const V1_10 = 100;
const V2_0 = 200;

export interface OldNumbers {
	// The level's third block with them written anew.
	dynamic: Uint8Array;
	// Objects whose model is also that of another: the object, and the other one.
	models: Map<number, number>;
	blocks: number;
	keyHoles: number;
	flames: number;
	walls: number;
}

export interface Item {
	object: number;
	number: number;
	at: number; // Where the item is in the block.
	numberAt: number; // Its flags are behind it.
}

// The items of a third block, which are laid out alike from 1.6 on.
export function readItems(r: ByteReader): Item[] {
	const roomCount = r.count();
	for (let i = 0; i < roomCount; i++) {
		r.skipString(); // Name.
		for (let j = r.count(); j > 0; j--)
			r.skipString(); // Tags.
		r.skip(12 + 20); // Ambient light; flipped room, flags, mesh effect, reverb, flip number.
		for (let j = r.count(); j > 0; j--) {
			r.skip(44); // A static, to its hit points.
			r.skipString();
		}
		for (let j = r.count(); j > 0; j--) {
			r.skip(46); // A volume, to its adjacent rooms.
			r.skipString();
			r.skip(4);
		}
	}

	const items: Item[] = [];
	for (let i = r.count(); i > 0; i--) {
		const at = r.position;
		const object = r.int16();
		r.skip(2 + 12 + 6 + 16); // Room, position, orientation, color.
		const numberAt = r.position;
		items.push({ object, number: r.int16(), at, numberAt });
		r.skip(2); // Flags.
		r.skipString();
	}
	return items;
}

const SWITCH = 2; // TRIGGER_TYPES.
const TO_OBJECT = 0; // TRIGOBJECTS_TYPES.
const TO_CAMERA = 1;
const TO_FLYBY = 12;
const LAST = 0x8000;

// The items that switch triggers name first, which are what Lara uses there. Floor data is one
// trigger after another, each of 16-bit words: its type, its timer and flags, then what it does,
// the last with its top bit set. A camera and a flyby have a word of their own after theirs.
function itemsOfSwitches(floorData: Int16Array): Set<number> {
	const items = new Set<number>();
	for (let i = 0; i < floorData.length;) {
		const type = (floorData[i] >> 8) & 0x3f;
		i += 2;
		for (let first = true; i < floorData.length; first = false) {
			let word = floorData[i++];
			const action = (word & 0x3fff) >> 10;
			if (first && type === SWITCH && action === TO_OBJECT)
				items.add(word & 0x3ff);
			if (action === TO_CAMERA || action === TO_FLYBY)
				word = floorData[i++];
			if ((word & LAST) !== 0)
				break;
		}
	}
	return items;
}

// The level's items' numbers as 2.0.2 reads them; floorData is that of its second block.
export function translateNumbers(dynamic: Uint8Array, floorData: () => Int16Array, engine: number): OldNumbers {
	const result: OldNumbers = { dynamic, models: new Map(), blocks: 0, keyHoles: 0, flames: 0, walls: 0 };
	if (engine >= V2_0)
		return result;

	const data = dynamic.slice();
	const view = new DataView(data.buffer);
	const items = readItems(new ByteReader(data));
	const write = (item: Item, number: number) => {
		view.setInt16(item.numberAt, number, true);
		return number === item.number ? 0 : 1;
	};

	let switches: Set<number> | null = null;
	items.forEach((item, index) => {
		if (engine < V1_2 && item.object >= PUSHABLES && item.object < PUSHABLES + PUSHABLE_COUNT) {
			result.blocks += write(item, (item.number & OLD_BLOCK_FALLS) !== 0 ? BLOCK_FALLS : 0);
			if ((item.number & OLD_BLOCK_SOLID) !== 0 && (item.number & OLD_BLOCK_HEIGHT) >= 2) {
				const climbable = item.object - PUSHABLES + CLIMBABLES;
				view.setInt16(item.at, climbable, true);
				result.models.set(item.object, climbable);
			}
		} else if (engine >= V1_0_9 && engine < V1_3 && item.object >= KEY_HOLES && item.object < KEY_HOLES + KEY_HOLE_COUNT) {
			switches ??= itemsOfSwitches(floorData());
			if (switches.has(index))
				result.keyHoles += write(item, item.number || USE_KEY);
			else
				result.keyHoles += write(item, -Math.abs(item.number));
		} else if (engine < V1_10 && item.object === FLAME_EMITTER2 && item.number === FLAME_SMALLEST) {
			result.flames += write(item, FLAME_LARGE);
		} else if (item.object === SPIKY_WALL && item.number === 0) {
			const flagsAt = item.numberAt + 2;
			view.setUint16(flagsAt, view.getUint16(flagsAt, true) & ~IS_ON | IS_REVERSED, true);
			result.walls++;
		}
	});
	result.dynamic = data;
	return result;
}
