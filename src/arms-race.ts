// Arms Race (3457 on TRCustoms) plays in a TombEngine 1.0.0 its author, JesseG (wolfcheese),
// changed (https://github.com/wolfcheese/ArmsRace). The web engine has what its level uses of
// that behind one call, which only this game's scripts are given.

// No other engine had this field of a level.
const FIELD = /\bloadScreenFileFR\b/;

export function isArmsRace(gameflow: string): boolean {
	return FIELD.test(gameflow);
}

// Texts the web engine has under another name than 1.0, and those that came since, in the
// words of its own SystemStrings.lua.
const RENAMED_TEXTS = `
	actions_action = "controls_action", actions_backward = "controls_move_backward", actions_crouch = "controls_duck",
	actions_draw = "controls_draw_weapon", actions_flare = "controls_use_flare", actions_forward = "controls_move_forward",
	actions_inventory = "controls_inventory", actions_jump = "controls_jump", actions_left = "controls_move_left",
	actions_look = "controls_look", actions_pause = "controls_pause", actions_right = "controls_move_right",
	actions_roll = "controls_roll", actions_sprint = "controls_dash", actions_step_left = "controls_step_left",
	actions_step_right = "controls_step_right", actions_walk = "controls_walk", ammo_used = "used_ammos",
	auto_targeting = "auto_target", crossbow_explosive_ammo = "crossbow_ammo3", crossbow_normal_ammo = "crossbow_ammo1",
	crossbow_poison_ammo = "crossbow_ammo2", home_level = "lara_home", pistol_ammo = "pistols_ammo",
	reset_to_defaults = "controls_defaults", revolver_lasersight = "revolver_laser", rocket_launcher_ammo = "rocket_ammo",
	shotgun_normal_ammo = "shotgun_ammo1", shotgun_wideshot_ammo = "shotgun_ammo2", total_secrets_found = "secrets_found",
	uzis = "uzi", waiting_for_input = "waiting_for_key",
`;
const NEW_TEXTS = `
	unlimited = { "Unlimited %s", "", "", "%s Infinies" },
	actions_accelerate = { "Accelerate" }, actions_brake = { "Brake/Dismount" }, actions_deselect = { "Deselect" },
	actions_fire = { "Fire" }, actions_large_medipack = { "Large Medipack" }, actions_load = { "Load" },
	actions_next_weapon = { "Next Weapon" }, actions_previous_weapon = { "Previous Weapon" }, actions_reverse = { "Reverse" },
	actions_save = { "Save" }, actions_select = { "Select" }, actions_slow = { "Slower" },
	actions_small_medipack = { "Small Medipack" }, actions_speed = { "Faster" }, actions_weapon_1 = { "Weapon 1" },
	actions_weapon_2 = { "Weapon 2" }, actions_weapon_3 = { "Weapon 3" }, actions_weapon_4 = { "Weapon 4" },
	actions_weapon_5 = { "Weapon 5" }, actions_weapon_6 = { "Weapon 6" }, actions_weapon_7 = { "Weapon 7" },
	actions_weapon_8 = { "Weapon 8" }, actions_weapon_9 = { "Weapon 9" }, actions_weapon_10 = { "Weapon 10" },
	ambient_occlusion = { "Ambient Occlusion" }, antialiasing = { "Antialiasing" }, auto_monkey_swing_jump = { "Auto Monkey Jump" },
	decals = { "Weapon Decals" }, empty = { "Empty" }, gamma = { "Gamma Correction" }, general_actions = { "General Actions" },
	high = { "High" }, high_framerate = { "High Framerate" }, interaction_highlighter = { "Interaction Highlighter" },
	low = { "Low" }, medium = { "Medium" }, menu_actions = { "Menu Actions" }, menu_option_looping = { "Menu Option Looping" },
	menu_option_looping_all_menus = { "All Menus" }, menu_option_looping_disabled = { "Disabled" },
	menu_option_looping_save_load_only = { "Save/Load Only" }, mouse_sensitivity = { "Mouse Sensitivity" },
	quick_actions = { "Quick Actions" }, sound_device = { "Sound Output Device" }, subtitles = { "Subtitles" },
	target_highlighter = { "Target Highlighter" }, touch_button_scale = { "Touch Button Scale" }, touch_controls = { "Touch Controls" },
	touch_dpad_deadzone = { "Touch D-Pad Deadzone" }, touch_dpad_scale = { "Touch D-Pad Scale" }, touch_icons = { "Touch Icons" },
	touch_icons_high_res = { "High Res" }, touch_icons_low_res = { "Low Res" }, touch_opacity = { "Touch Opacity" },
	vehicle_actions = { "Vehicle Actions" }, view = { "View" },
`;

// What its Gameflow.lua is given. The engine reads that before Strings.lua, again after each level.
export const ARMS_RACE_SCRIPTING = `	TEN.Flow.EnableArmsRace()
	TEN.Flow.SetTotalSecretCount(5)
	TEN.Flow.EnableLevelSelect(false)
	TEN.Flow.EnableFlyCheat(false)
	if TEN.Flow.RenamedTexts == nil then
		TEN.Flow.RenamedTexts = {${RENAMED_TEXTS.replaceAll('\n', '\n\t\t')}}
		local setStrings = TEN.Flow.SetStrings
		TEN.Flow.SetStrings = function(strings)
			for name, former in pairs(TEN.Flow.RenamedTexts) do
				strings[name] = strings[name] or strings[former]
			end
			-- The time of a save comes without days here.
			for i, text in ipairs(strings.savegame_timestamp or {}) do
				strings.savegame_timestamp[i] = text:gsub("^%%02d (%a+ %%02d:%%02d:%%02d)$", "00 %1", 1)
			end
			setStrings(strings)
		end
	end
	TEN.Flow.SetStrings({${NEW_TEXTS.replaceAll('\n', '\n\t\t')}})
`;

// Its texts are in Windows' Western European letters, which its engine was changed to read;
// this one reads UTF-8.
export function armsRaceTexts(script: Uint8Array): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(new TextDecoder('windows-1252').decode(script));
}
