// What each version of the converter made better, and for which games, so that an app offers to
// convert a game again only when it gains from it: that takes a download of up to two
// gigabytes. This file loads nothing of the converter, for the page that lists the games.

// What a conversion found in a game, to be kept with it.
export interface GameTraits {
	// The TombEngine versions its levels were made with.
	levels: string[];
	// Whether its author edited the engine's shaders.
	shaders: boolean;
	// What was done with its videos, each once: keep, square, remux, transcode, or unsupported.
	videos: string[];
	// Whether it brought a readme or other documents.
	documents: boolean;
}

export interface Change {
	// The converter's version that made it (package.json).
	version: string;
	what: string;
	// Whether a game gains from it; left out, every game does.
	concerns?(game: GameTraits): boolean;
}

// Add a line with every version that changes what the converter makes.
export const CHANGES: Change[] = [
	{ version: '1.1.0', what: "The author's readme and other documents are kept.", concerns: game => game.documents },
	{
		version: '1.2.0',
		what: 'Games made before TombEngine 2.0 are lit as their own version lit them.',
		concerns: game => game.levels.some(level => compareVersions(level, '2.0') < 0),
	},
	// No game kept from before gains from it: it can't be played either way.
	{ version: '1.3.0', what: 'A game made for a newer TombEngine is told apart.', concerns: () => false },
	// The same: what it tells is for those who offer the games.
	{ version: '1.4.0', what: 'It tells what a game needs that not every device has, and any engine an author changed.', concerns: () => false },
	{
		version: '1.5.0',
		what: 'Escalators and the like in games made before TombEngine 1.5 no longer flicker once a turn.',
		// Levels for 1.5 say 1.7.2. A newer game may still have an older title level.
		concerns: game => game.levels.every(level => compareVersions(level, '1.7.2') < 0),
	},
	{
		version: '1.6.0',
		what: 'More of what an author changed in the shaders of a TombEngine before 1.10 is kept.',
		concerns: game => game.shaders && game.levels.every(level => compareVersions(level, '1.10') < 0),
	},
	{
		version: '1.7.0',
		what: 'Games made before TombEngine 1.8.1 that bring shaders of their own show the glare of the sun and of flares as their version did.',
		concerns: game => game.shaders && game.levels.every(level => compareVersions(level, '1.8.1') < 0),
	},
	{
		version: '1.8.0',
		what: 'Games that bring shaders of their own no longer have ground that is too dark on phones and tablets.',
		concerns: game => game.shaders,
	},
	// Not worth a download by itself: the films of a game converted before play as well, in 720p.
	{ version: '1.9.0', what: 'Films stay as their author sent them where the browser plays them.', concerns: () => false },
	{
		version: '1.10.0',
		what: 'Lara can climb the blocks of games made before TombEngine 1.2 again, and their keyholes take or leave the key as they did.',
		// Levels for 1.2 say 1.6.9. A newer game may still have an older title level.
		// The larger flames of a few games made before 1.10, and a wall of one, are not worth a download.
		concerns: game => game.levels.every(level => compareVersions(level, '1.6.9') < 0),
	},
];

// Below 0 when version a is older than b.
export function compareVersions(a: string, b: string): number {
	const [left, right] = [a, b].map(version => version.split('.').map(Number));
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const difference = (left[i] ?? 0) - (right[i] ?? 0);
		if (difference !== 0)
			return difference;
	}
	return 0;
}

// Whether converting a game again would make it better, from the version that converted it and
// what that found. A game nothing is known of counts for every change since.
export function gainsFrom(convertedWith: string | undefined, game: GameTraits | undefined, changes = CHANGES): boolean {
	return changes.some(change =>
		(convertedWith === undefined || compareVersions(change.version, convertedWith) > 0) &&
		(game === undefined || change.concerns === undefined || change.concerns(game)));
}
