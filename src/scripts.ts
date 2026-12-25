// A game's Lua scripts, brought to the web engine's TombEngine version.
//
// TombEngine keeps most Lua names it renamed as aliases (View.SetPostProcessMode, ENTER...),
// so most scripts of 1.6 to 1.11 run unchanged in 2.0. The values of its name tables it
// renamed without aliases (ObjID.CROSSHAIR is ObjID.CROSSHAIR_GRAPHICS since 1.8) are given
// 2.0's names in the scripts' code. And settings added since do what they do by default:
// those standing for things the game's version didn't have are set as it played, after the
// game's own Settings.lua has given its settings (Scripts/Settings.lua of 2.0.2).
// Games of 1.5 and earlier also get, first in Gameflow.lua, what their scripts called that
// 2.0 has elsewhere (Flow.SetAnimations, Misc...).

// Settings for what TombEngine brought in a version with defaults that play otherwise than
// before it, set as games of earlier versions played: by the version that brought them.
const SETTINGS_SINCE: { since: readonly number[], lines: string[] }[] = [
	// The pickup notifier (67518589a, 2023-02-12).
	{ since: [1, 0, 8], lines: ['settings.Hud.pickupNotifier = false'] },
	// The target highlighter (ffeece371, 2023-05-27).
	{ since: [1, 2], lines: ['settings.Hud.targetHighlighter = false'] },
	// The vehicles' speedometer (0e3533023, 2023-12-10).
	{ since: [1, 3], lines: ['settings.Hud.speedometer = false'] },
	// Ambient occlusion (b63cf527b, 2024-01-05).
	{ since: [1, 4], lines: ['settings.Graphics.ambientOcclusion = false'] },
	// The glow at firearms' muzzles.
	{
		since: [1, 9],
		lines: [
			'for _, weapon in ipairs({ "PISTOLS", "UZIS", "REVOLVER", "SHOTGUN", "HK", "CROSSBOW", "GRENADE_LAUNCHER", "HARPOON_GUN", "ROCKET_LAUNCHER" }) do',
			'\tsettings.Weapons[TEN.Objects.WeaponType[weapon]].muzzleGlow = false',
			'end',
		],
	},
	// Lara stopped aiming at targets behind objects.
	{ since: [1, 10], lines: ['settings.Gameplay.targetObjectOcclusion = false'] },
	// 1.11's pathfinding (1.10's was breadth-first, without the penalty for creatures stuck on
	// each other, nor the vertical smoothing and avoidance of swimmers and fliers), poison that
	// kills (it left enemies at 1 hit point), and the interaction highlighter, which 2.0 can
	// turn off (levels before 1.11 have no sprites for it).
	{
		since: [1, 11],
		lines: [
			'settings.Pathfinding.mode = TEN.Flow.PathfindingMode.BFS',
			'settings.Pathfinding.collisionPenaltyThreshold = 0',
			'settings.Pathfinding.verticalMovementSmoothing = false',
			'settings.Pathfinding.verticalGeometryAvoidance = false',
			'settings.Pathfinding.waterSurfaceAvoidance = false',
			'settings.Gameplay.killPoisonedEnemies = false',
			'settings.Hud.interactionHighlighter = false',
		],
	},
	// 2.0's blending of the player's animations, flames' heat haze, the menus' blurred background.
	{
		since: [2, 0],
		lines: [
			'settings.Animations.internalBlendDuration = 0',
			'settings.Graphics.flameHeatHaze = false',
			'settings.UI.menuBackgroundBlur = 0',
		],
	},
];

// Whether a version is before another (missing numbers are 0).
function before(version: readonly number[], than: readonly number[]): boolean {
	for (let i = 0; i < Math.max(version.length, than.length); i++) {
		if ((version[i] ?? 0) !== (than[i] ?? 0))
			return (version[i] ?? 0) < (than[i] ?? 0);
	}
	return false;
}

function settingsBlock(version: readonly number[]): string {
	const lines = SETTINGS_SINCE.filter(part => before(version, part.since)).flatMap(part => part.lines);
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

// Settings.lua of a game of an older TombEngine (null when it has none), for 2.0.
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

// What scripts of TombEngine 1.5 and earlier called that 2.0 has elsewhere or not at all, for
// games of those versions, by the version that last had it (Scripting/Internal at each
// release's commit). It goes first in Gameflow.lua, which 2.0 runs before Settings.lua and
// level scripts, in the same Lua state; before a level script runs, 2.0 copies TEN's members
// to globals (Misc too, which, being empty with a lookup, adds nothing else).
const LEGACY_SCRIPTING: { upTo: readonly number[], lua: string }[] = [
	{
		// Flow.Animations and Flow.SetAnimations became settings.Animations (1.6, f4763bd4a), the
		// fields keeping their names, but those a script left unset were off (the struct's
		// zeroed default), pose was the AFK pose after 20 s (PLAYER_POSE_TIME), and
		// monkeyAutoJump did nothing (the player's menu option decided).
		upTo: [1, 5],
		lua: `	if TEN.Flow.Animations == nil then
		TEN.Flow.Animations = { new = function() return {} end }
	end
	if TEN.Flow.SetAnimations == nil then
		TEN.Flow.SetAnimations = function(animations)
			local settings = TEN.Flow.GetSettings()
			for _, name in ipairs({ "crawlExtended", "crouchRoll", "crawlspaceSwandive", "overhangClimb", "slideExtended", "sprintJump", "ledgeJumps" }) do
				settings.Animations[name] = animations[name] == true
			end
			settings.Animations.poseTimeout = animations.pose == true and 20 or 0
			TEN.Flow.SetSettings(settings)
		end
	end
`,
	},
	{
		// Misc (up to 1.1): 1.2 moved its functions to Util, View, Sound, Input and Flow, some
		// renamed since; CalculateDistance rounded to an integer.
		upTo: [1, 1],
		lua: `	if TEN.Misc == nil then
		local renamed = {
			CalculateDistance = function(a, b) return math.floor(a:Distance(b) + 0.5) end,
			KeyIsHeld = TEN.Input.IsKeyHeld,
			KeyIsHit = TEN.Input.IsKeyHit,
			KeyPush = TEN.Input.PushKey,
			KeyClear = TEN.Input.ClearKey,
			PlayFlyBy = TEN.View.PlayFlyby,
			FlipMap = TEN.Flow.FlipMap,
		}
		local modules = { TEN.Util, TEN.View, TEN.Sound, TEN.Input }
		TEN.Misc = setmetatable({}, { __index = function(_, name)
			if renamed[name] ~= nil then
				return renamed[name]
			end
			for _, module in ipairs(modules) do
				if module[name] ~= nil then
					return module[name]
				end
			end
		end })
	end
`,
	},
	{
		// Moveable's ShowMesh, HideMesh and MeshIsVisible (up to 1.0.6): SetMeshVisible and
		// GetMeshVisible since (6ca9b1068).
		upTo: [1, 0, 6],
		lua: `	local Moveable = TEN.Objects.Moveable
	if Moveable.ShowMesh == nil then
		Moveable.ShowMesh = function(self, index) self:SetMeshVisible(index, true) end
		Moveable.HideMesh = function(self, index) self:SetMeshVisible(index, false) end
		Moveable.MeshIsVisible = function(self, index) return self:GetMeshVisible(index) end
	end
`,
	},
];

// The engine version of levels for TombEngine 1.5 and earlier, which say the version of Tomb
// Editor that made them: the two were released in pairs (Tomb Editor 1.6.4 with TombEngine
// 1.0.7, 1.6.6 with 1.0.8, 1.6.8 with 1.1, 1.6.9 with 1.2, 1.7.0 to 1.7.2 with 1.3 to 1.5; what
// scripts and settings tell apart).
export function engineOfOldLevels(stamp: readonly number[]): [number, number, number] {
	if (stamp[0] === 1 && stamp[1] >= 7)
		return [1, 3 + Math.min(stamp[2], 2), 0];
	if (stamp[0] !== 1 || stamp[1] !== 6)
		return [1, 0, 6];
	return stamp[2] >= 8 ? [1, stamp[2] - 7, 0] : stamp[2] >= 6 ? [1, 0, 8] : stamp[2] >= 4 ? [1, 0, 7] : [1, 0, 6];
}

// Flow.InvID, the inventory's own list of items (up to 1.0.1): objects' names since
// (691be5dfd), these ones written otherwise. Only for games that name it.
const INVENTORY_NAMES = /\bInvID\b/;
const INVENTORY_SCRIPTING = `	if TEN.Flow.InvID == nil then
		local renamed = { TIMEX_ITEM = "STOPWATCH_ITEM", PC_LOAD_SAVE_ITEM = "PC_SAVE_INV_ITEM" }
		TEN.Flow.InvID = setmetatable({}, { __index = function(_, name)
			if type(name) == "string" and name:sub(1, 2) ~= "__" then
				return TEN.Objects.ObjID[renamed[name] or name:gsub("^EXAMINE_ITEM", "EXAMINE")]
			end
		end })
	end
`;

// Arms Race (3457 on TRCustoms) plays in a TombEngine 1.0.0 its author, JesseG (wolfcheese),
// changed (https://github.com/wolfcheese/ArmsRace). The web engine has what its level uses of
// that behind this call, which nothing else makes. No other engine had this field of a level.
const ARMS_RACE_FIELD = /\bloadScreenFileFR\b/;
const ARMS_RACE_SCRIPTING = `	TEN.Flow.EnableArmsRace()
`;

// Gameflow.lua of a game of this TombEngine version, for 2.0 (unchanged from 1.6 on).
export function migratedGameflow(script: Uint8Array, version: readonly number[]): Uint8Array<ArrayBuffer> | null {
	const parts = LEGACY_SCRIPTING.filter(part => !before(part.upTo, version)).map(part => part.lua);
	if (parts.length === 0)
		return null;
	const text = new TextDecoder('latin1').decode(script);
	if (INVENTORY_NAMES.test(text))
		parts.push(INVENTORY_SCRIPTING);
	if (ARMS_RACE_FIELD.test(text))
		parts.push(ARMS_RACE_SCRIPTING);
	const lua = `-- Added when this game was converted for the browser: what TombEngine ${version[0]}.${version[1]} had for
-- this game's scripts and this one has elsewhere.
do
${parts.join('')}end

`;
	// After a UTF-8 byte order mark, which Lua skips only at the very start.
	const at = script[0] === 0xef && script[1] === 0xbb && script[2] === 0xbf ? 3 : 0;
	const block = new TextEncoder().encode(lua);
	const out = new Uint8Array(script.length + block.length);
	out.set(script.subarray(0, at), 0);
	out.set(block, at);
	out.set(script.subarray(at), at + block.length);
	return out;
}
