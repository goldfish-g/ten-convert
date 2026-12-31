// What needs no game to be tested: node --test test/unit.test.ts

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHANGES, compareVersions, gainsFrom, type Change, type GameTraits } from '../src/changes.ts';
import { documentsOf } from '../src/documents.ts';
import { convertGame, UnplayableGameError, type GameFile } from '../src/game.ts';
import { madeFor } from '../src/level/index.ts';
import { findJumps, type PlayedAnimation } from '../src/level/jumps.ts';
import { missingCommand, needsNewerEngine, NEWER_ENGINE } from '../src/newer-engine.ts';
import { hasOnlinePlay, unpackedSize } from '../src/needs.ts';
import { needsOwnEngine, OWN_ENGINE, unknownLevelField } from '../src/own-engine.ts';
import { portEdits } from '../src/shaders/port.ts';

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
