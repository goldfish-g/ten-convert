// Which TombEngine a game was made for.
//
// The web engine is 2.0.2, and the versions before 2.0 lit the same level otherwise: how bright a
// lamp could get, what a tint did, how deep a shadow was, how water moved. It does as they did
// when a migrated level tells it their version (MADE_FOR_1_1 and others in its Specific/level.h
// and Shaders/CBCamera.hlsli say what changed when), as one number: 10 * minor + patch of 1.x.
//
// The game's shaders tell, which every release has as text beside the program, by what changed
// in them. A level only has the number of the Tomb Editor that made it, which says less: until
// 1.8 it wasn't TombEngine's, levels of 1.10.0 came with TombEngine 1.10.1, and the author of one
// game gave its 1.11.1 the shaders of 1.10.0.

import { engineOfOldLevels } from '../scripts.ts';

const asNumber = (minor: number, patch: number) => 10 * minor + Math.min(patch, 9);

function fromLevel(level: readonly number[]): number {
	const [, minor, patch = 0] = level;
	if (minor >= 8)
		return asNumber(minor, patch);
	// Tomb Editor 1.7.3 and 1.7.4 came with TombEngine 1.7.0 and 1.7.1.
	if (minor === 7 && patch >= 3)
		return asNumber(7, patch - 3);
	const engine = engineOfOldLevels(level);
	return asNumber(engine[1], engine[2]);
}

// The first and last version that had the shaders, or null when that can't be told.
function fromShaders(shaders: ReadonlyMap<string, string>): [first: number, last: number] | null {
	// By name, as some games still have the shaders of the version before under their old names.
	const files = new Map([...shaders].map(([name, text]) => [name.toLowerCase().replace(/\.[^.]*$/, ''), text]));
	const has = (file: string, sign: string) => files.get(file)?.includes(sign) ?? false;
	const all = [...files.values()];

	if (!files.has('shaderlight') || has('shaderlight', 'COLOR_MODULATION_SCALE'))
		return null;
	if (all.some(text => text.includes('EnsureNormal')))
		return has('inventory', 'NormalNoise') ? [101, 109] : [110, 119];
	if (has('shaderlight', 'RoughnessToExpMul'))
		return [100, 100];
	if (!has('shaderlight', 'saturate(ambient - shadow)'))
		return [92, 99];
	if (all.some(text => text.includes('BlendBoneMatrices')))
		return [90, 91];
	if (has('sprites', 'Luma(input.FogBulbs'))
		return [80, 89];
	if (has('shaderlight', 'LT_MASK'))
		return has('shadows', 'shadowFactor + SHADOW_INTENSITY') ? [70, 70] : [71, 79];
	if (!has('shaderlight', 'DoFogBulb'))
		return [1, 9];
	return has('shaderlight', 'normalize(pos - lightPos)') ? [10, 10] : [11, 59];
}

export function madeFor(shaders: ReadonlyMap<string, string>, level: readonly number[]): number {
	const said = fromLevel(level);
	const [first, last] = fromShaders(shaders) ?? [said, said];
	return said >= first && said <= last ? said : first;
}
