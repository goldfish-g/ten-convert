// What needs no game to be tested: node --test test/unit.test.ts

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHANGES, compareVersions, gainsFrom, type Change, type GameTraits } from '../src/changes.ts';
import { documentsOf } from '../src/documents.ts';
import type { GameFile } from '../src/game.ts';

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

test('the version has a line that says what it changed', () => {
	const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	assert.equal(CHANGES.at(-1)!.version, version);
	assert.deepEqual(CHANGES.map(change => change.version), CHANGES.map(change => change.version).sort(compareVersions));
});
