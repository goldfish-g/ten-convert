// Games that only run in an engine their author changed for them. This file loads nothing of the
// converter, for an app that keeps games an earlier version converted.
//
// The game flow tells: it gives a level a field no release of TombEngine has, at which every
// other engine stops. (A loading screen in French is one, in the TombEngine 1.0.0 that Arms
// Race, 3457 on TRCustoms, came with. Up to version 1.1.0 it was converted, for a web engine
// that had those changes.) In a game as new as the web engine such a field may as well come from
// a newer TombEngine: that is for newer-engine.ts to say.

import { compareVersions } from './changes.ts';
import { TOMBENGINE } from './script-names.ts';

// The fields of a level in a game flow, in every release from 1.0.0 on.
const LEVEL_FIELDS = new Set(('nameKey scriptFile levelFile loadScreenFile ambientTrack layer1 layer2 horizon horizon1 horizon2 ' +
	'starfield lensFlare fog storm weather weatherStrength weatherClustering laraType rumble farView resetHub objects secrets ' +
	'unlimitedAir colAddHorizon mirror').split(' '));

export const OWN_ENGINE = 'This game only runs in an engine its author changed for it.';

// By the TombEngine versions of its levels, where they are known.
export function needsOwnEngine(gameflow: string, levels?: readonly string[]): boolean {
	return (levels === undefined || levels.every(version => compareVersions(version, TOMBENGINE) < 0)) && unknownLevelField(gameflow) !== null;
}

// The first field a game flow gives a level that no release has, or null.
export function unknownLevelField(gameflow: string): string | null {
	const script = gameflow.replace(/--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*/g, '');
	const levels = new Set([...script.matchAll(/\b(\w+)\s*=\s*(?:TEN\s*\.\s*)?(?:Flow\s*\.\s*)?Level(?:\s*\.\s*new)?\s*\(/g)].map(match => match[1]));
	for (const [, name, field] of script.matchAll(/(?<![\w.:])(\w+)\s*\.\s*(\w+)\s*=(?!=)/g)) {
		if (levels.has(name) && !LEVEL_FIELDS.has(field))
			return field;
	}
	return null;
}
