// A game's Lua scripts, brought to the web engine's TombEngine version.
//
// TombEngine keeps the Lua names it renamed as aliases (View.SetPostProcessMode, ENTER...), so
// scripts of 1.10 and 1.11 run unchanged in 2.0. What changes is what settings added since do
// by default: those standing for things the game's version didn't have are set as it played,
// after the game's own Settings.lua has given its settings (Scripts/Settings.lua of 2.0.2).

// Settings 2.0 added with defaults 1.11 played otherwise.
const SINCE_1_11 = [
	'settings.Animations.internalBlendDuration = 0 -- No blending between the player\'s animations.',
	'settings.Graphics.flameHeatHaze = false',
	'settings.UI.menuBackgroundBlur = 0',
];

// Settings 1.11 added with defaults 1.10 played otherwise: its pathfinding (breadth-first,
// without the penalty for creatures stuck on each other, nor the vertical smoothing and
// avoidance of swimmers and fliers), and poison that left enemies at 1 hit point.
const SINCE_1_10 = [
	'settings.Pathfinding.mode = TEN.Flow.PathfindingMode.BFS',
	'settings.Pathfinding.collisionPenaltyThreshold = 0',
	'settings.Pathfinding.verticalMovementSmoothing = false',
	'settings.Pathfinding.verticalGeometryAvoidance = false',
	'settings.Pathfinding.waterSurfaceAvoidance = false',
	'settings.Gameplay.killPoisonedEnemies = false',
];

// Settings 1.10 added with defaults 1.9 played otherwise: Lara aimed at targets whatever
// objects stood between.
const SINCE_1_9 = [
	'settings.Gameplay.targetObjectOcclusion = false',
];

// Settings 1.9 added with defaults 1.8 played otherwise: no glow at firearms' muzzles.
const SINCE_1_8 = [
	'for _, weapon in ipairs({ "PISTOLS", "UZIS", "REVOLVER", "SHOTGUN", "HK", "CROSSBOW", "GRENADE_LAUNCHER", "HARPOON_GUN", "ROCKET_LAUNCHER" }) do',
	'\tsettings.Weapons[TEN.Objects.WeaponType[weapon]].muzzleGlow = false',
	'end',
];

function settingsBlock(version: readonly number[]): string {
	const minor = version[0] === 1 ? version[1] : 99;
	const lines = [...(minor <= 8 ? SINCE_1_8 : []), ...(minor <= 9 ? SINCE_1_9 : []), ...(minor <= 10 ? SINCE_1_10 : []), ...SINCE_1_11];
	return `

-- Added when this game was converted for the browser: settings TombEngine ${version[0]}.${version[1]} had
-- no equivalent of, set as it played.
do
	local settings = TEN.Flow.GetSettings()
${lines.map(line => '\t' + line).join('\n')}
	TEN.Flow.SetSettings(settings)
end
`;
}

// Where a block of code can go at the end of a script: before a last top-level return,
// which must end a Lua chunk, else at its end. The script is read as bytes (Latin-1), so
// offsets are byte offsets.
function endOfCode(text: string): number {
	const lines = text.split('\n');
	let offset = text.length;
	for (let i = lines.length - 1; i >= 0; i--) {
		offset -= lines[i].length + (i < lines.length - 1 ? 1 : 0);
		const line = lines[i].trim();
		if (line === '' || line.startsWith('--'))
			continue;
		return /^return\b/.test(line) ? offset : text.length;
	}
	return text.length;
}

// Settings.lua of a game of TombEngine 1.10 or 1.11 (null when it has none), for 2.0.
export function migratedSettings(script: Uint8Array | null, version: readonly number[]): Uint8Array<ArrayBuffer> {
	const block = new TextEncoder().encode(settingsBlock(version));
	if (script === null)
		return block;
	const at = endOfCode(new TextDecoder('latin1').decode(script));
	const out = new Uint8Array(script.length + block.length);
	out.set(script.subarray(0, at), 0);
	out.set(block, at);
	out.set(script.subarray(at), at + block.length);
	return out;
}
