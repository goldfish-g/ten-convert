// A game's Lua scripts, brought to the web engine's TombEngine version.
//
// TombEngine keeps most Lua names it renamed as aliases (View.SetPostProcessMode, ENTER...),
// so most scripts of 1.6 to 1.11 run unchanged in 2.0. The values of its name tables it
// renamed without aliases (ObjID.CROSSHAIR is ObjID.CROSSHAIR_GRAPHICS since 1.8) are given
// 2.0's names in the scripts' code. And settings added since do what they do by default:
// those standing for things the game's version didn't have are set as it played, after the
// game's own Settings.lua has given its settings (Scripts/Settings.lua of 2.0.2).

// Settings 2.0 added with defaults 1.11 played otherwise.
const SINCE_1_11 = [
	'settings.Animations.internalBlendDuration = 0 -- No blending between the player\'s animations.',
	'settings.Graphics.flameHeatHaze = false',
	'settings.UI.menuBackgroundBlur = 0',
];

// Settings 1.11 added with defaults 1.10 played otherwise: its pathfinding (breadth-first,
// without the penalty for creatures stuck on each other, nor the vertical smoothing and
// avoidance of swimmers and fliers), and poison that left enemies at 1 hit point. And 1.11's
// interaction highlighter, which 2.0 can turn off (levels before 1.11 have no sprites for it).
const SINCE_1_10 = [
	'settings.Pathfinding.mode = TEN.Flow.PathfindingMode.BFS',
	'settings.Pathfinding.collisionPenaltyThreshold = 0',
	'settings.Pathfinding.verticalMovementSmoothing = false',
	'settings.Pathfinding.verticalGeometryAvoidance = false',
	'settings.Pathfinding.waterSurfaceAvoidance = false',
	'settings.Gameplay.killPoisonedEnemies = false',
	'settings.Hud.interactionHighlighter = false',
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

// Values of TombEngine's Lua name tables that 1.6 to 1.11 had and 2.0.2 hasn't, with 2.0.2's
// names for the same values (the tables in Scripting/Internal at each version's tag; objects
// matched by their GAME_OBJECT_ID number, which didn't change). Without successors, and so
// left as they are: ObjID.TARGET_GRAPHICS and ObjID.PANEL_* (interface sprites of 1.6 and
// 1.7), LaraType.Bunhead, Catsuit and Invisible (1.6 to 1.8).
const RENAMED: Record<string, Record<string, string>> = {
	ObjID: {
		AUTOGUN: 'AUTO_GUN_VCI',
		UNDERWATER_WALL_SWITCH_1: 'WALL_SWITCH1', // 1.6, 1.7
		UNDERWATER_WALL_SWITCH_2: 'WALL_SWITCH2',
		UNDERWATER_CEILING_SWITCH_1: 'CEILING_SWITCH1',
		UNDERWATER_CEILING_SWITCH_2: 'CEILING_SWITCH2',
		UNDERWATER_WALL_SWITCH1: 'WALL_SWITCH1', // 1.8 to 1.11
		UNDERWATER_WALL_SWITCH2: 'WALL_SWITCH2',
		UNDERWATER_CEILING_SWITCH1: 'CEILING_SWITCH1',
		UNDERWATER_CEILING_SWITCH2: 'CEILING_SWITCH2',
		TIMEX_ITEM: 'STOPWATCH_ITEM',
		INVENTORY_POLAROID: 'INVENTORY_PHOTO',
		MESHSWAP_HITMAN: 'MESHSWAP_CYBORG',
		BINOCULAR_GRAPHIC: 'BINOCULAR_GRAPHICS',
		LASER_SIGHT_GRAPHIC: 'LASERSIGHT_GRAPHICS',
		CAUSTICS_TEXTURES: 'CAUSTIC_TEXTURES',
		BAR_BORDER_GRAPHIC: 'BAR_BORDER_GRAPHICS',
		CROSSHAIR: 'CROSSHAIR_GRAPHICS',
		SPEEDOMETER: 'SPEEDOMETER_GRAPHICS',
		CUSTOM_BAR_GRAPHIC: 'CUSTOM_BAR_GRAPHICS',
		CUSTOM_AMMO_GRAPHIC: 'CUSTOM_AMMO_GRAPHICS',
	},
	AmmoType: {
		BOLT_NORMAL: 'CROSSBOW_BOLT_NORMAL',
		BOLT_POISON: 'CROSSBOW_BOLT_POISON',
		BOLT_EXPLOSIVE: 'CROSSBOW_BOLT_EXPLOSIVE',
	},
};

// Where a Lua chunk's code is, as [start, end) ranges: what isn't in a comment or a string.
function codeRanges(text: string): [number, number][] {
	const ranges: [number, number][] = [];
	const longBracket = (at: number) => /^\[(=*)\[/.exec(text.slice(at, at + 64));
	const closeLong = (from: number, level: string) => {
		const end = text.indexOf(`]${level}]`, from);
		return end < 0 ? text.length : end + level.length + 2;
	};
	let start = 0;
	let i = 0;
	while (i < text.length) {
		const c = text[i];
		let end = -1;
		if (c === '-' && text[i + 1] === '-') {
			const long = longBracket(i + 2);
			if (long) {
				end = closeLong(i + 2 + long[0].length, long[1]);
			} else {
				const newline = text.indexOf('\n', i);
				end = newline < 0 ? text.length : newline;
			}
		} else if (c === '"' || c === '\'') {
			end = i + 1;
			while (end < text.length && text[end] !== c && text[end] !== '\n')
				end += text[end] === '\\' ? 2 : 1;
			end = Math.min(end + 1, text.length);
		} else if (c === '[') {
			const long = longBracket(i);
			if (long)
				end = closeLong(i + long[0].length, long[1]);
		}
		if (end < 0) {
			i++;
			continue;
		}
		if (i > start)
			ranges.push([start, i]);
		start = i = end;
	}
	if (start < text.length)
		ranges.push([start, text.length]);
	return ranges;
}

// A script with the values of name tables TombEngine renamed given 2.0.2's names where its
// code names them as the table's members (ObjID.CROSSHAIR, TEN.Objects.ObjID["CROSSHAIR"]),
// or null when it names none. Read as bytes (Latin-1), so the rest stays as it is.
export function renamedNames(script: Uint8Array): Uint8Array<ArrayBuffer> | null {
	const text = new TextDecoder('latin1').decode(script);
	const tables = Object.keys(RENAMED).join('|');
	const pattern = new RegExp(`\\b(${tables})(\\s*\\.\\s*|\\s*\\[\\s*(["']))([A-Za-z_][A-Za-z0-9_]*)\\b`, 'g');
	const ranges = codeRanges(text);
	const edits: { at: number, length: number, name: string }[] = [];
	let range = 0;
	for (const match of text.matchAll(pattern)) {
		while (range < ranges.length && ranges[range][1] <= match.index)
			range++;
		if (range >= ranges.length || ranges[range][0] > match.index)
			continue;
		const [whole, table, , quote, name] = match;
		const renamed = Object.hasOwn(RENAMED[table], name) ? RENAMED[table][name] : undefined;
		const at = match.index + whole.length - name.length;
		if (renamed === undefined || (quote !== undefined && text[at + name.length] !== quote))
			continue;
		edits.push({ at, length: name.length, name: renamed });
	}
	if (edits.length === 0)
		return null;

	const added = edits.reduce((sum, edit) => sum + edit.name.length - edit.length, 0);
	const out = new Uint8Array(script.length + added);
	let from = 0;
	let to = 0;
	for (const edit of edits) {
		out.set(script.subarray(from, edit.at), to);
		to += edit.at - from;
		out.set(new TextEncoder().encode(edit.name), to);
		to += edit.name.length;
		from = edit.at + edit.length;
	}
	out.set(script.subarray(from), to);
	return out;
}
