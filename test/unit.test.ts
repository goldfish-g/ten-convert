// What needs no game to be tested: node --test test/unit.test.ts

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
	BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, MkvOutputFormat, Output,
	type InputTrack, type InputVideoTrack,
} from 'mediabunny';
import { CHANGES, compareVersions, gainsFrom, type Change, type GameTraits } from '../src/changes.ts';
import { documentsOf } from '../src/documents.ts';
import { convertGame, UnplayableGameError, type GameFile } from '../src/game.ts';
import { ByteReader, ByteWriter } from '../src/level/bytes.ts';
import { migrateGeometryBlock } from '../src/level/from-1.11.ts';
import { madeFor } from '../src/level/index.ts';
import { findJumps, type PlayedAnimation } from '../src/level/jumps.ts';
import { translateNumbers } from '../src/level/old-numbers.ts';
import { missingCommand, needsNewerEngine, NEWER_ENGINE } from '../src/newer-engine.ts';
import { hasOnlinePlay, unpackedSize } from '../src/needs.ts';
import { needsOwnEngine, OWN_ENGINE, unknownLevelField } from '../src/own-engine.ts';
import { portEdits } from '../src/shaders/port.ts';
import { convertVideo, encoded, isShown, openVideo, planVideo, sizeFromHead, targetSize, type VideoPlan } from '../src/video/index.ts';
import { squarePixels, squareSps } from '../src/video/square.ts';
import { engineAtHand, keptNumbers, numberChanges, numbersOfRepository } from './object-numbers.ts';

const file = (path: string, size = 10): GameFile => ({ path, size, read: async () => new Blob([path]) });
const plain: GameTraits = { levels: ['1.7.0'], shaders: false, videos: [], documents: false };

test('documents are kept from beside the game and from its folder, readmes first', () => {
	const documents = documentsOf([
		file('My Game/Walkthrough.pdf'),
		file('My Game/Engine/Credits.txt'),
		file('My Game/READ ME.txt'),
		file('My Game/Deutsch/Read me.txt'),
		file('My Game/Deutsch/LiesMich.pdf'),
		file('My Game/Engine/Scripts/notes.txt'),
		file('My Game/Engine/Shaders/readme.txt'),
		file('My Game/Engine/Screenshots/do_not_delete.txt'),
		file('My Game/Engine/splash.xml'),
		file('My Game/EMPTY.txt', 0),
	], 'My Game/Engine/');
	assert.deepEqual([...documents].map(([path, { path: from }]) => [path, from]), [
		['Documents/READ ME.txt', 'My Game/READ ME.txt'],
		['Documents/Read me (2).txt', 'My Game/Deutsch/Read me.txt'],
		['Documents/LiesMich.pdf', 'My Game/Deutsch/LiesMich.pdf'],
		['Documents/Walkthrough.pdf', 'My Game/Walkthrough.pdf'],
		['Documents/Credits.txt', 'My Game/Engine/Credits.txt'],
	]);
});

test('versions compare as numbers', () => {
	assert.ok(compareVersions('1.10.0', '1.9.3') > 0);
	assert.ok(compareVersions('1.9', '1.10.0') < 0);
	assert.equal(compareVersions('1.1', '1.1.0'), 0);
});

test('a new conversion is offered to the games that gain from it, and to no others', () => {
	const changes: Change[] = [
		{ version: '1.2.0', what: 'films', concerns: game => game.videos.includes('transcode') },
		{ version: '1.10.0', what: 'old levels', concerns: game => game.levels.some(level => compareVersions(level, '1.8.0') < 0) },
	];
	assert.equal(gainsFrom('1.10.0', plain, changes), false);
	assert.equal(gainsFrom('1.9.0', plain, changes), true);
	assert.equal(gainsFrom('1.1.0', { ...plain, levels: ['2.0.0'] }, changes), false);
	assert.equal(gainsFrom('1.1.0', { ...plain, levels: ['2.0.0'], videos: ['transcode'] }, changes), true);
	// Nothing known of the game, or of the version: every change since may matter.
	assert.equal(gainsFrom('1.2.0', undefined, changes), true);
	assert.equal(gainsFrom('1.10.0', undefined, changes), false);
	assert.equal(gainsFrom(undefined, plain, changes), true);
});

test('the shaders a game came with say which TombEngine it was made for', () => {
	const shaders = (files: Record<string, string>) => new Map(Object.entries(files));
	const older = 'void DoFogBulb() {} int types = LT_MASK; float3 ambTex = saturate(ambient - shadow) * tex;';
	const v1_7_1 = shaders({ 'ShaderLight.hlsli': older, 'Shadows.hlsli': 'saturate(1.0f - (1.0f - shadowFactor) * (SHADOW_INTENSITY * 0.5f))' });
	const v1_10_0 = shaders({ 'ShaderLight.hlsli': 'float RoughnessToExpMul(float roughness);' });
	const v1_10_1 = shaders({ 'ShaderLight.hlsli': 'float RoughnessToExpMul(float roughness);', 'Rooms.hlsl': 'normal = EnsureNormal(normal);', 'Inventory.hlsl': 'NormalNoise(color, noise, normal);' });
	assert.equal(madeFor(v1_7_1, [1, 7, 4]), 71);
	// Levels of 1.10.0 with the program of 1.10.1, and one of 1.11.1 with older shaders.
	assert.equal(madeFor(v1_10_1, [1, 10, 0]), 101);
	assert.equal(madeFor(v1_10_0, [1, 11, 1]), 100);
	// Shaders under their old names, left from the version before.
	assert.equal(madeFor(new Map([...v1_7_1, ['DX11_Shadows.hlsli', 'saturate(shadowFactor + SHADOW_INTENSITY)']]), [1, 7, 4]), 71);
	// A game without its shaders: the level says, by the Tomb Editor that made it.
	const levels = [[1, 5, 2], [1, 6, 8], [1, 7, 1], [1, 7, 3], [1, 9, 2], [1, 10, 1], [1, 11, 1]];
	assert.deepEqual(levels.map(level => madeFor(new Map(), level)), [6, 10, 40, 70, 92, 101, 111]);
	// Only games with a level from before 2.0 are offered the conversion that knows of it.
	const made = (...versions: string[]): GameTraits => ({ ...plain, levels: versions });
	assert.equal(gainsFrom('1.1.0', made('1.11.1')), true);
	assert.equal(gainsFrom('1.1.0', made('1.7.4', '2.0.2')), true);
	assert.equal(gainsFrom('1.1.0', made('2.0.0', '2.0.2')), false);
});

test('the version has a line that says what it changed', () => {
	const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	assert.equal(CHANGES.at(-1)!.version, version);
	assert.deepEqual(CHANGES.map(change => change.version), CHANGES.map(change => change.version).sort(compareVersions));
});

test('a game that only runs in its author\'s engine is refused, with a sentence for the player', async () => {
	const flow = (field: string) => `local level = Level.new()\nlevel.${field} = "Screens\\\\Load.png"\nlevel.levelFile = "Data\\\\a.ten"\n`;
	const game = (field: string): GameFile[] => [
		{ path: 'Game/Scripts/Gameflow.lua', size: 100, read: async () => new Blob([flow(field)]) },
		file('Game/Data/a.ten'),
	];
	const refusal = (field: string) => convertGame(game(field), {} as never).then(() => null, error => error);
	const own = await refusal('loadScreenFileFR');
	assert.ok(own instanceof UnplayableGameError);
	assert.equal(own.message, OWN_ENGINE);
	// Any other game goes on, here to a level that is none.
	assert.notEqual((await refusal('loadScreenFile')).message, OWN_ENGINE);
	assert.equal(needsOwnEngine(flow('loadScreenFile')), false);
	// By the versions of its levels: in one as new as the web engine, a field nobody knows may come from a newer TombEngine.
	assert.equal(needsOwnEngine(flow('dynamicSky'), ['1.7.4', '1.8.1']), true);
	assert.equal(needsOwnEngine(flow('dynamicSky'), ['1.8.1', '2.0.2']), false);
	assert.equal(await needsNewerEngine(['2.0.2'], [{ path: 'Scripts/Gameflow.lua', text: async () => flow('dynamicSky') }]), true);
	assert.equal(await needsNewerEngine(['2.0.2'], [{ path: 'Scripts/Gameflow.lua', text: async () => flow('weatherClustering') }]), false);
	// Fields of the game's own tables, and what isn't set.
	assert.equal(unknownLevelField(`local level = TEN.Flow.Level()\nlocal mine = {}\nmine.french = 1\nother.level.french = 2\nif level.french == 1 then end\n-- level.french = 1\nlevel.horizon1.enabled = true`), null);
	assert.equal(unknownLevelField('coast = Flow.Level.new()\ncoast . french = 1'), 'french');
});

test('a game with online play is told by the network library its scripts load', async () => {
	const online = (scripts: Record<string, string>) => hasOnlinePlay(Object.entries(scripts).map(([path, text]) => ({ path, text: async () => text })));
	const flow = 'local level = Level.new()\nlevel.scriptFile = "Scripts\\\\Levels\\\\Town.lua"';
	assert.equal(await online({ 'Scripts/Gameflow.lua': flow, 'Scripts/Levels/Town.lua': 'local net = require("Net.Client")', 'Scripts/Net/Client.lua': "local socket = require 'socket.core'" }), true);
	assert.equal(await online({ 'Scripts/Gameflow.lua': flow, 'Scripts/Levels/Town.lua': 'local Timer = require("Engine.Timer")', 'Scripts/Engine/Timer.lua': 'return {}' }), false);
	// In a comment, or in a script the game doesn't use.
	assert.equal(await online({ 'Scripts/Gameflow.lua': flow, 'Scripts/Levels/Town.lua': '-- require("socket")', 'Scripts/Net/Client.lua': 'require("socket")' }), false);
});

test('the size of a level unpacked is told from its first bytes', () => {
	const head = (version: number[], write: (view: DataView) => void) => {
		const bytes = new Uint8Array(32);
		bytes.set([0x54, 0x45, 0x4e, 0, ...version]);
		write(new DataView(bytes.buffer));
		return bytes;
	};
	const about = (bytes: Uint8Array, size: number) => Math.round(unpackedSize(bytes, size) / 1e6);
	// From 1.11 on, from 1.6 on, and before that, whatever version it says.
	assert.equal(about(head([2, 0, 2], view => (view.setBigInt64(16, 300_000_000n, true), view.setBigInt64(24, 90_000_000n, true))), 100_000_032), 331);
	assert.equal(about(head([1, 8, 1], view => (view.setInt32(16, 300_000_000, true), view.setInt32(20, 90_000_000, true))), 100_000_032), 331);
	assert.equal(about(head([1, 7, 0], view => (view.setInt32(12, 250_000_000, true), view.setInt32(16, 90_000_000, true))), 90_000_020), 250);
	assert.equal(about(head([2, 0, 2], () => {}), 10_000_000), 31);
	assert.equal(unpackedSize(new Uint8Array(32), 1000), 0);
});

test('a game made for a newer TombEngine is refused, by what its first scripts call', async () => {
	const missing = (gameflow: string, others: Record<string, string> = {}) => missingCommand(
		Object.entries({ 'Scripts/Gameflow.lua': gameflow, ...others }).map(([path, text]) => ({ path, text: async () => text })));
	const settings = (line: string) => missing('', { 'Scripts/Settings.lua': `local settings = Flow.Settings.new()\n${line}\nFlow.SetSettings(settings)` });

	// As in 3989 and 3988.
	assert.equal(await missing('Flow.EnableLoadSave(true)\nFlow.EnableMultiplayer(true)'), 'EnableMultiplayer');
	assert.equal(await missing('TEN.Flow.EnableMultiplayer(true)'), 'EnableMultiplayer');
	assert.equal(await settings('settings.UI.titleLogoScale = 0.4\nsettings.Physics.gravity = ControlMode.DEFAULT'), 'ControlMode');
	assert.equal(await settings('settings.Input.controlMode = 1'), 'Input');
	assert.equal(await missing('do\n\tlocal level = Flow.NewKind.LEVEL\nend'), 'NewKind');

	// What the engine passes over, or the game does without.
	assert.equal(await settings('settings.UI.titleLogoScales = 0.4'), null);
	assert.equal(await missing('if Flow.EnableMultiplayer then\n\tFlow.EnableMultiplayer(true)\nend'), null);
	assert.equal(await missing('local many = Flow.IsMany and Flow.IsMany()\nFlow.AddLevel(title)'), null);
	assert.equal(await missing('local many = Flow.IsMany and Flow.IsMany()\nFlow.EnableMultiplayer(true)'), 'EnableMultiplayer');
	assert.equal(await missing('-- Flow.EnableMultiplayer(true)\n--[[\nFlow.EnableMultiplayer(true)\n]]\nprint("Flow.EnableMultiplayer(true)")'), null);
	assert.equal(await missing('LevelFuncs.Join = function() Flow.EnableMultiplayer(true) end\nfor i = 1, 0 do Flow.Later(i) end'), null);
	assert.equal(await missing('Flow.AddLevel(title)', { 'Scripts/Levels/a.lua': 'Flow.EnableMultiplayer(true)' }), null);

	// The game's own names, given their value in any of its scripts.
	assert.equal(await missing('level.levelFile = "Data/a.ten"'), null);
	assert.equal(await missing('local a, Menu = 1, require("Menu")\nMenu.Show()'), null);
	assert.equal(await missing('require("Engine.Tools")\nTools.Show()', { 'Scripts/Engine/Tools.lua': 'Tools = {}' }), null);
	assert.equal(await missing('require("Engine.Tools")\nTools.Show()', { 'Scripts/Engine/Tools.lua': '_G["Tools"] = {}' }), null);
	assert.equal(await missing('require("Engine.Tools")\nFlow.Show()', { 'Scripts/Engine/Tools.lua': 'function Flow.Show() end' }), null);

	// The converter refuses it. A game from before 2.0 calls what is gone, not what is new.
	const game = (version: number[]): GameFile[] => [
		{ path: 'Game/Scripts/Gameflow.lua', size: 100, read: async () => new Blob(['Flow.EnableMultiplayer(true)']) },
		{ path: 'Game/Data/a.ten', size: 100, read: async () => new Blob([new Uint8Array([0x54, 0x45, 0x4e, 0, ...version, 0, ...new Uint8Array(92)])]) },
	];
	const refusal = (version: number[]) => convertGame(game(version), {} as never).then(() => null, error => error);
	const newer = await refusal([2, 0, 2]);
	assert.ok(newer instanceof UnplayableGameError);
	assert.equal(newer.message, NEWER_ENGINE);
	assert.notEqual((await refusal([1, 7, 4]))?.message, NEWER_ENGINE);
	assert.equal(await needsNewerEngine(undefined, [{ path: 'scripts/gameflow.lua', text: async () => 'Flow.EnableMultiplayer(true)' }]), true);
});

test('a thing\'s animation jumps back where it takes back in one step the way it went', () => {
	const STEPS = 1219; // ID_ANIMATING20.
	// An animation of one bone, by where it is and how far it is turned (degrees) in each frame.
	const animation = (places: number[], turns: number[] = places.map(() => 0), more: Partial<PlayedAnimation> = {}): PlayedAnimation => ({
		endFrame: places.length - 1,
		next: 0,
		nextFrame: 0,
		moves: false,
		pose: frame => {
			const half = turns[frame] * Math.PI / 360;
			return { root: [places[frame], 0, 0], bones: [0, Math.sin(half), 0, Math.cos(half)] };
		},
		...more,
	});
	const range = (count: number, step: number, from = 0) => Array.from({ length: count }, (_, i) => from + i * step);
	const jumps = (...animations: PlayedAnimation[]) => findJumps(STEPS, animations).map(({ animation, frame }) => [animation, frame]);

	// Steps on their way, as those of the game they were seen in: at the end of the animation, or
	// before its last frame.
	const steps = range(31, 11);
	assert.deepEqual(jumps(animation(steps)), [[0, 30]]);
	assert.deepEqual(jumps(animation([...range(30, -11, 330), 341])), [[0, 29]]);
	// One that waits out of sight before it starts over, and one in two animations.
	assert.deepEqual(jumps(animation([...range(50, 100), 4900, 4900, 4900, 0, 0, 0])), [[0, 52]]);
	assert.deepEqual(jumps(animation(range(20, 11), undefined, { next: 1 }), animation(range(20, 11, 220))), [[1, 19]]);
	// A fan of four blades that turns by one of them.
	const still = range(30, 0);
	assert.deepEqual(jumps(animation(still, range(30, 3))), [[0, 29]]);

	// One that goes round, or to and fro, or plays once and stays.
	assert.deepEqual(jumps(animation(still, range(30, 12))), []);
	assert.deepEqual(jumps(animation([...range(30, 11), ...range(30, -11, 319)])), []);
	assert.deepEqual(jumps(animation(steps, undefined, { nextFrame: 30 })), []);
	// What its animation moves along, and creatures.
	assert.deepEqual(jumps(animation(steps, undefined, { moves: true })), []);
	assert.deepEqual(findJumps(100, [animation(steps)]), []);
	// Animations without frames, or that lead nowhere.
	assert.deepEqual(jumps(animation([])), []);
	assert.deepEqual(jumps(animation(steps, undefined, { next: 7 })), []);

	// Games made before 1.5 gain from it.
	assert.equal(gainsFrom('1.4.0', { ...plain, levels: ['1.7.1'] }), true);
	assert.equal(gainsFrom('1.4.0', { ...plain, levels: ['1.7.2', '2.0.2'] }), false);
	assert.equal(gainsFrom('1.4.0', { ...plain, levels: ['1.11.1', '1.6.8'] }), false);
});

test('the numbers of things are written as 2.0.2 reads them, by the TombEngine the level was made for', () => {
	// A third block with nothing but items, each an object and its number.
	const block = (items: number[][]) => {
		const w = new ByteWriter();
		w.int32(0); // Rooms.
		w.int32(items.length);
		for (const [object, number] of items) {
			w.int16(object);
			w.bytes(new Uint8Array(2 + 12 + 6 + 16));
			w.int16(number);
			w.int16(0);
			w.string('a name');
		}
		return w.result();
	};
	const read = (data: Uint8Array) => {
		const r = new ByteReader(data);
		r.skip(4);
		return Array.from({ length: r.int32() }, () => {
			const object = r.int16();
			r.skip(2 + 12 + 6 + 16);
			const number = r.int16();
			r.skip(2);
			r.skipString();
			return [object, number];
		});
	};
	// Three triggers: a switch's with a camera before its last word, a key's, and a pad's that names an item too.
	const floorData = Int16Array.from([0x0204, 0x3e00, 4, 0x0401, 7, 9 | -0x8000, 0x0304, 0x3e00, 5, 2 | -0x8000, 0x0104, 0x3e00, 6 | -0x8000]);
	const translate = (engine: number, ...items: number[][]) => {
		const { dynamic, models } = translateNumbers(block(items), () => floorData, engine);
		return { items: read(dynamic), models: [...models] };
	};

	// Blocks before 1.2: solid and four quarters high, the same and it falls, one that falls, one too low to be solid.
	const blocks = [[393, 0x44], [394, 0x64], [393, 0x60], [395, 0x41], [396, 0]];
	assert.deepEqual(translate(11, ...blocks), { items: [[435, 0], [436, 1], [393, 1], [395, 0], [396, 0]], models: [[393, 435], [394, 436]] });
	assert.deepEqual(translate(20, ...blocks), { items: blocks, models: [] });

	// Keyholes of 1.0.9 to 1.2, the fifth named by a switch trigger: there the key stays Lara's.
	const keyHoles = [[700, 99], [701, 0], [715, -99], [860, 99], [700, 0], [707, 437]];
	assert.deepEqual(translate(9, ...keyHoles).items, [[700, -99], [701, 0], [715, -99], [860, 99], [700, 131], [707, -437]]);
	assert.deepEqual(translate(20, [1, 0], [1, 0], [1, 0], [1, 0], [707, 437]).items[4], [707, 437]);
	assert.deepEqual(translate(8, ...keyHoles).items, keyHoles);
	assert.deepEqual(translate(30, ...keyHoles).items, keyHoles);

	// Flames before 1.10.
	assert.deepEqual(translate(92, [360, 4], [360, 3], [360, 123], [359, 4]).items, [[360, 5], [360, 3], [360, 123], [359, 4]]);
	assert.deepEqual(translate(100, [360, 4]).items, [[360, 4]]);

	// Spiky walls without a speed are off once set off, and not on from the start.
	const flags = (engine: number, number: number) => {
		const level = block([[339, number]]);
		new DataView(level.buffer, level.byteOffset).setUint16(8 + 2 + 2 + 12 + 6 + 16 + 2, 0x3f00, true);
		const { dynamic } = translateNumbers(level, () => floorData, engine);
		return new DataView(dynamic.buffer, dynamic.byteOffset).getUint16(8 + 2 + 2 + 12 + 6 + 16 + 2, true);
	};
	assert.equal(flags(81, 0), 0x4100);
	assert.equal(flags(111, 0), 0x4100);
	assert.equal(flags(81, 12), 0x3f00);
	assert.equal(flags(200, 0), 0x3f00);
});

test('the model of an object is given to another object as well', () => {
	// A second block with nothing but two models without animations.
	const w = new ByteWriter();
	w.int32(0); // Rooms.
	w.int32(0); // Floor data.
	w.int32(0); // Meshes.
	w.int32(0); // Bones.
	w.int32(2);
	for (const model of [[393, -1, 1, 7, 9, 0], [394, -1, 1, 8, 12, 0]])
		model.forEach(value => w.int32(value));
	for (let i = 0; i < 9; i++) // Statics, sprites, their sequences, boxes, overlaps, zone groups, mirrors, animated textures, materials.
		w.int32(0);
	const models = (given?: Map<number, number>) => {
		const report = { notes: [], animations: 0, keyframes: 0, frames: 0 };
		const r = new ByteReader(migrateGeometryBlock(w.result(), report, given).data);
		r.skip(16);
		return Array.from({ length: r.int32() }, () => [r.int32(), r.int32(), r.int32(), r.int32(), r.int32(), r.int32()]);
	};
	const two = [[393, -1, 1, 7, 9, 0], [394, -1, 1, 8, 12, 0]];
	assert.deepEqual(models(), two);
	assert.deepEqual(models(new Map([[393, 435]])), [...two, [435, -1, 1, 7, 9, 0]]);
	assert.deepEqual(models(new Map([[393, 394]])), two);
});

test('a line an author took out of a shader is taken out of the engine\'s too, however it is written there', () => {
	const shader = (light: string, ...lines: string[]) => `float4 PS(Input input) : SV_TARGET\n{\n\tl.Color = ${light};\n\t${lines.join('\n\t')}\n\treturn output;\n}\n`;
	const sun = 'output.xyz += DoDirectionalLight(input.WorldPosition, input.Normal, l);';
	const shine = 'output.xyz += DoSpecularSun(input.Normal, l, input.Sheen);';
	const newSun = 'float3 lighting = DoDirectionalLight(pos, normal, l);';
	const newShine = 'lighting += DoSpecularSun(normal, l, input.Sheen, specular, roughness);';
	const add = 'output.xyz += lighting * output.a;';
	const yellow = 'float3(1.0f, 1.0f, 0.5f)';
	const white = 'float3(1.0f, 1.0f, 1.0f)';

	const ported = portEdits(shader(yellow, sun, shine), shader(white, sun), shader(yellow, newSun, newShine, add));
	assert.deepEqual(ported.edits.map(({ status }) => status), ['applied', 'applied']);
	assert.equal(ported.text.replace(/\s+/g, ' '), shader(white, newSun, add).replace(/\s+/g, ' '));

	// Which of two is meant can't be told, a value the engine's file makes there is needed below, and an edit
	// that puts something else in its place isn't one that only takes out.
	const engine = (...lines: string[]) => shader(yellow, newSun, ...lines, add);
	for (const [author, target] of [
		[shader(yellow, sun), engine(newShine, newShine)],
		[shader(yellow, sun), engine('float3 shine = DoSpecularSun(normal, l, input.Sheen, specular, roughness);')],
		[shader(yellow, sun, 'output.xyz *= 2.0f;'), engine(newShine)],
	]) {
		const { text, edits } = portEdits(shader(yellow, sun, shine), author, target);
		assert.deepEqual(edits.map(({ status }) => status), ['lost']);
		assert.equal(text, target);
	}
});

const fromHex = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

test('the H.264 record of a video is made to say square pixels, in as many bytes', () => {
	const square = (hex: string) => {
		const sps = fromHex(hex);
		return squareSps(sps) ? toHex(sps) : null;
	};
	// 3:2 and 135:118, as two games' videos say it.
	assert.equal(square('674d4028eca02802dd87b501010140000003004000000f23c60c6580'), '674d4028eca02802dd80b501010140000003004000000f23c60c6580');
	assert.equal(square('674d4028eca02802ddff8043803b3501010140000003004000000f23c60c6580'), '674d4028eca02802ddff80808080b501010140000003004000000f23c60c6580');
	// Square already, one that says nothing, and one cut short.
	assert.equal(square('674d4028eca02802dd80b501010140000003004000000f23c60c6580'), '674d4028eca02802dd80b501010140000003004000000f23c60c6580');
	assert.equal(square('674d402a95900780227e5c04400000fa0000753021'), '674d402a95900780227e5c04400000fa0000753021');
	assert.equal(square('674d4028'), null);
});

// The boxes of an MP4 around one video track.
function mp4(sps: string, shape: [number, number], shown: [number, number]): Blob {
	const u16 = (...values: number[]) => values.flatMap(value => [value >> 8 & 255, value & 255]);
	const u32 = (...values: number[]) => values.flatMap(value => [value / 2 ** 24 & 255, value >> 16 & 255, value >> 8 & 255, value & 255]);
	const box = (type: string, ...parts: number[][]): number[] => {
		const body = parts.flat();
		return [...u32(body.length + 8), ...Buffer.from(type), ...body];
	};
	const zeros = (count: number) => new Array<number>(count).fill(0);
	const record = [...fromHex(sps)];
	const entry = box('avc1', zeros(24), u16(1280, 720), zeros(50),
		box('avcC', [1, 77, 64, 40, 255, 0xe1], u16(record.length), record, [1, 0, 1, 0x68]), box('pasp', u32(...shape)));
	const track = box('trak', box('tkhd', zeros(76), u32(shown[0] * 65536, shown[1] * 65536)),
		box('mdia', box('minf', box('stbl', box('stsd', u32(0, 1), entry)))));
	return new Blob([Uint8Array.from([...box('ftyp', zeros(8)), ...box('mdat', zeros(100)), ...box('moov', box('mvhd', zeros(100)), track), ...box('free', [1, 2, 3])])]);
}

test('a stretched MP4 is made to be shown as it is stored, and nothing in it moves', async () => {
	const before = mp4('674d4028eca02802dd87b501010140000003004000000f23c60c6580', [3, 2], [1920, 720]);
	const after = mp4('674d4028eca02802dd80b501010140000003004000000f23c60c6580', [1, 1], [1280, 720]);
	assert.equal(toHex(new Uint8Array(await (await squarePixels(before))!.arrayBuffer())), toHex(new Uint8Array(await after.arrayBuffer())));
	assert.equal(await squarePixels(new Blob(['no video at all'])), null);
	assert.equal(await squarePixels(new Blob([])), null);
});

const film = (plan: Partial<VideoPlan>): VideoPlan => ({
	action: 'keep', reason: '', width: 1920, height: 1080, ...plan,
	source: { container: 'MP4', codec: 'avc', width: 1920, height: 1080, coded: [1920, 1080], rotation: 0, frameRate: 30, duration: 10, bitrate: 1e6 },
});

test('a video stays as it was sent where the browser shows it', async () => {
	const sent = new Blob(['a video']);
	const asked: [number, number][] = [];
	const shows = (answer: boolean) => async (_video: Blob, width: number, height: number) => {
		asked.push([width, height]);
		return answer;
	};
	const tenVideo = async () => {
		throw new Error('encoding it');
	};
	assert.deepEqual(await convertVideo(sent, film({}), { tenVideo, shows: shows(true) }), { blob: sent, by: 'copy' });
	await assert.rejects(convertVideo(sent, film({}), { tenVideo, shows: shows(false) }), /encoding it/);
	// It is asked for the size as shown.
	const upright = film({});
	upright.source.rotation = 90;
	assert.equal(await isShown(sent, upright, { shows: shows(true) }), true);
	assert.deepEqual(asked, [[1920, 1080], [1920, 1080], [1080, 1920]]);
	// Nobody to ask: what every browser plays is taken to be shown, and HEVC not.
	assert.equal(await isShown(sent, film({}), {}), true);
	assert.equal(await isShown(sent, film({ unsure: true }), {}), false);
});

test('a video encoded again has at most 720p', async () => {
	assert.deepEqual(targetSize(2050, 1080), [1280, 674]);
	assert.deepEqual(targetSize(1080, 1920), [720, 1280]);
	assert.deepEqual(targetSize(853, 480), [854, 480]);
	const { action, width, height, unsure } = encoded(film({ unsure: true }), 'HEVC');
	assert.deepEqual([action, width, height, unsure], ['transcode', 1280, 720, undefined]);
	// What can't be read counts as it was sent.
	assert.equal(await sizeFromHead(new Blob(['no video at all']), 1234), 1234);
	// What only resembles a Blob is no reason to fail.
	assert.equal(await sizeFromHead({ size: 4 } as Blob, 1234), 1234);
});

test('sound that is nothing but zeros is left out of a video', async () => {
	const output = new Output({ format: new MkvOutputFormat(), target: new BufferTarget() });
	const video = new EncodedVideoPacketSource('avc');
	const audio = new EncodedAudioPacketSource('aac');
	output.addVideoTrack(video);
	output.addAudioTrack(audio);
	await output.start();
	const description = new Uint8Array([1, 0x42, 0, 0x1e, 0xff, 0xe1, 0, 9, 0x67, 0x42, 0, 0x1e, 0xda, 0x05, 0x07, 0xe4, 0x40, 1, 0, 2, 0x68, 0xce]);
	for (const [index, bytes] of [[1, 2, 3], [4, 5, 6], [0, 0, 0, 0]].entries()) {
		await video.add(new EncodedPacket(new Uint8Array([0, 0, 0, 2, 0x65, index]), 'key', index / 10, 0.1), index === 0
			? { decoderConfig: { codec: 'avc1.42001e', codedWidth: 320, codedHeight: 240, description } } : undefined);
		await audio.add(new EncodedPacket(new Uint8Array(bytes), 'key', index / 10, 0.1), index === 0
			? { decoderConfig: { codec: 'mp4a.40.2', numberOfChannels: 2, sampleRate: 48000, description: new Uint8Array([0x11, 0x90]) } } : undefined);
	}
	await output.finalize();
	const sent = new Blob([output.target.buffer!]);
	const plan = await planVideo(openVideo(sent), sent.size);
	assert.equal(plan.action, 'remux');
	const { blob, by } = await convertVideo(sent, plan, { tenVideo: () => assert.fail('nothing is decoded') });
	assert.equal(by, 'copy');
	const count = async (track: InputTrack | null) => (await Array.fromAsync(new EncodedPacketSink(track as InputVideoTrack).packets())).length;
	const made = openVideo(blob);
	assert.deepEqual([await count(await made.getPrimaryVideoTrack()), await count(await made.getPrimaryAudioTrack())], [3, 2]);
});

const engine = engineAtHand();
test('the web engine reads the numbers of things as it did when the rules for older levels were written', { skip: engine === null && 'TombEngine\'s source is not at hand (TOMBENGINE says where it is)' }, () => {
	const changes = numberChanges(keptNumbers(), numbersOfRepository(engine!));
	assert.equal(changes.join('\n'), '', 'See test/object-numbers.ts for what to do about these.');
});
