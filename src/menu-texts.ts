// Texts of the menus an older game doesn't have, because TombEngine asked for them under
// another name or not at all: the menus would show their names. A game's own texts stay.

// Every text the web engine's menus and inventory ask for, in the words of its own
// SystemStrings.lua, then its Strings.lua. All of them, not only those that came after a game's
// version: some authors deleted texts, or kept the file of an earlier version.
const TEXTS = `
	actions_accelerate = { "Accelerate" }, actions_action = { "Action" }, actions_backward = { "Backward" },
	actions_brake = { "Brake/Dismount" }, actions_crouch = { "Crouch" }, actions_deselect = { "Deselect" },
	actions_draw = { "Draw" }, actions_fire = { "Fire" }, actions_flare = { "Flare" },
	actions_forward = { "Forward" }, actions_inventory = { "Inventory" }, actions_jump = { "Jump" },
	actions_large_medipack = { "Large Medipack" }, actions_left = { "Left" }, actions_load = { "Load" },
	actions_look = { "Look" }, actions_next_weapon = { "Next Weapon" }, actions_pause = { "Pause" },
	actions_previous_weapon = { "Previous Weapon" }, actions_reverse = { "Reverse" },
	actions_right = { "Right" }, actions_roll = { "Roll" }, actions_save = { "Save" },
	actions_select = { "Select" }, actions_slow = { "Slower" }, actions_small_medipack = { "Small Medipack" },
	actions_speed = { "Faster" }, actions_sprint = { "Sprint" }, actions_step_left = { "Step Left" },
	actions_step_right = { "Step Right" }, actions_walk = { "Walk" }, actions_weapon_1 = { "Weapon 1" },
	actions_weapon_10 = { "Weapon 10" }, actions_weapon_2 = { "Weapon 2" }, actions_weapon_3 = { "Weapon 3" },
	actions_weapon_4 = { "Weapon 4" }, actions_weapon_5 = { "Weapon 5" }, actions_weapon_6 = { "Weapon 6" },
	actions_weapon_7 = { "Weapon 7" }, actions_weapon_8 = { "Weapon 8" }, actions_weapon_9 = { "Weapon 9" },
	all = { "All" }, ambient_occlusion = { "Ambient Occlusion" }, ammo_used = { "Ammo Used" },
	antialiasing = { "Antialiasing" }, apply = { "Apply" }, auto_monkey_swing_jump = { "Auto Monkey Jump" },
	auto_targeting = { "Auto Targeting" }, back = { "Back" }, cancel = { "Cancel" },
	caustics = { "Underwater Caustics" }, choose_ammo = { "Choose Ammo" },
	choose_weapon = { "Choose Weapon" }, close = { "Close" }, combine = { "Combine" },
	combine_with = { "Combine With" }, controls = { "Controls" }, decals = { "Weapon Decals" },
	disabled = { "Disabled" }, display = { "Display Settings" }, display_adapter = { "Display Adapter" },
	distance_travelled = { "Distance Travelled" }, empty = { "Empty" }, enable_sound = { "Enable Sounds" },
	enabled = { "Enabled" }, equip = { "Equip" }, examine = { "Examine" }, exit_game = { "Exit Game" },
	exit_to_title = { "Exit to Title" }, gamma = { "Gamma Correction" },
	general_actions = { "General Actions" }, high = { "High" }, high_framerate = { "High Framerate" },
	interaction_highlighter = { "Interaction Highlighter" },
	level_secrets_found = { "Secrets Found in Level" }, load_game = { "Load Game" }, low = { "Low" },
	medium = { "Medium" }, menu_actions = { "Menu Actions" }, menu_option_looping = { "Menu Option Looping" },
	menu_option_looping_all_menus = { "All Menus" }, menu_option_looping_disabled = { "Disabled" },
	menu_option_looping_save_load_only = { "Save/Load Only" }, mouse_sensitivity = { "Mouse Sensitivity" },
	music_volume = { "Music Volume" }, new_game = { "New Game" }, none = { "None" }, ok = { "OK" },
	options = { "Options" }, other_settings = { "Sound and Gameplay" },
	output_settings = { "Output Settings" }, player = { "Player" }, quick_actions = { "Quick Actions" },
	render_options = { "Render Options" }, reset_to_defaults = { "Reset to Defaults" }, reverb = { "Reverb" },
	rumble = { "Rumble" }, save_game = { "Save Game" }, savegame_timestamp = { "%02d:%02d:%02d" },
	screen_resolution = { "Screen Resolution" }, select_level = { "Select Level" }, separate = { "Separate" },
	sfx_volume = { "SFX Volume" }, shadows = { "Shadows" }, sound = { "Sound" },
	sound_device = { "Sound Output Device" }, statistics = { "Statistics" }, subtitles = { "Subtitles" },
	target_highlighter = { "Target Highlighter" }, thumbstick_camera = { "Thumbstick Camera" },
	time_taken = { "Time Taken" }, touch_button_scale = { "Touch Button Scale" },
	touch_controls = { "Touch Controls" }, touch_dpad_deadzone = { "Touch D-Pad Deadzone" },
	touch_dpad_scale = { "Touch D-Pad Scale" }, touch_icons = { "Touch Icons" },
	touch_icons_high_res = { "High Res" }, touch_icons_low_res = { "Low Res" },
	touch_opacity = { "Touch Opacity" }, total_secrets_found = { "Secrets Found Total" }, use = { "Use" },
	used_medipacks = { "Medipacks Used" }, vehicle_actions = { "Vehicle Actions" }, view = { "View" },
	volumetric_fog = { "Volumetric Fog" }, waiting_for_input = { "Waiting For Input" },
	window_title = { "TombEngine" }, windowed = { "Windowed" }, unlimited = { "Unlimited %s" },
	binoculars = { "Binoculars" }, crossbow = { "Crossbow" },
	crossbow_explosive_ammo = { "Crossbow Explosive Ammo" },
	crossbow_lasersight = { "Crossbow + Lasersight" }, crossbow_normal_ammo = { "Crossbow Normal Ammo" },
	crossbow_poison_ammo = { "Crossbow Poison Ammo" }, crowbar = { "Crowbar" }, diary = { "Diary" },
	flares = { "Flares" }, grenade_launcher = { "Grenade Launcher" },
	grenade_launcher_flash_ammo = { "Grenade Launcher Flash Ammo" },
	grenade_launcher_normal_ammo = { "Grenade Launcher Normal Ammo" },
	grenade_launcher_super_ammo = { "Grenade Launcher Super Ammo" }, harpoon_gun = { "Harpoon Gun" },
	harpoon_gun_ammo = { "Harpoon Gun Ammo" }, headset = { "Headset" }, hk = { "HK" },
	hk_ammo = { "HK Ammo" }, hk_burst_mode = { "Burst Mode" }, hk_lasersight = { "HK + Lasersight" },
	hk_rapid_mode = { "Rapid Mode" }, hk_sniper_mode = { "Sniper Mode" },
	large_medipack = { "Large Medipack" }, lasersight = { "Lasersight" },
	mechanical_scarab = { "Mechanical Scarab With Winding Key" },
	mechanical_scarab_1 = { "Mechanical Scarab (No Winding Key)" },
	mechanical_scarab_2 = { "Mechanical Scarab Winding Key" }, passport = { "Passport" },
	pistol_ammo = { "Pistol Ammo" }, pistols = { "Pistols" }, revolver = { "Revolver" },
	revolver_ammo = { "Revolver Ammo" }, revolver_lasersight = { "Revolver + Lasersight" },
	rocket_launcher = { "Rocket Launcher" }, rocket_launcher_ammo = { "Rocket Launcher Ammo" },
	shotgun = { "Shotgun" }, shotgun_normal_ammo = { "Shotgun Normal Ammo" },
	shotgun_wideshot_ammo = { "Shotgun Wideshot Ammo" }, silencer = { "Silencer" },
	small_medipack = { "Small Medipack" }, torch = { "Torch" }, uzi_ammo = { "Uzi Ammo" }, uzis = { "Uzis" },
	waterskin_large_1l = { "Large Waterskin (1L)" }, waterskin_large_2l = { "Large Waterskin (2L)" },
	waterskin_large_3l = { "Large Waterskin (3L)" }, waterskin_large_4l = { "Large Waterskin (4L)" },
	waterskin_large_5l = { "Large Waterskin (5L)" }, waterskin_large_empty = { "Large Waterskin (Empty)" },
	waterskin_small_1l = { "Small Waterskin (1L)" }, waterskin_small_2l = { "Small Waterskin (2L)" },
	waterskin_small_3l = { "Small Waterskin (3L)" }, waterskin_small_empty = { "Small Waterskin (Empty)" },
	home_level = { "Home Level" },
`;

// The names 1.0 and 1.1 had for some of them (LanguageScript.h; 116240586, 664a5cc24 and others
// of November 2022, c1b674be8), the latest first.
const FORMER_NAMES = `
	actions_accelerate = { "controls_accelerate" }, actions_action = { "controls_action" },
	actions_backward = { "controls_move_backward" }, actions_brake = { "controls_brake" },
	actions_crouch = { "controls_crouch", "controls_duck" }, actions_draw = { "controls_draw_weapon" },
	actions_fire = { "controls_fire" }, actions_flare = { "controls_use_flare" },
	actions_forward = { "controls_move_forward" }, actions_inventory = { "controls_inventory" },
	actions_jump = { "controls_jump" }, actions_left = { "controls_move_left" }, actions_look = { "controls_look" },
	actions_pause = { "controls_pause" }, actions_reverse = { "controls_reverse" },
	actions_right = { "controls_move_right" }, actions_roll = { "controls_roll" }, actions_slow = { "controls_slow" },
	actions_speed = { "controls_speed" }, actions_sprint = { "controls_sprint", "controls_dash" },
	actions_step_left = { "controls_step_left" }, actions_step_right = { "controls_step_right" },
	actions_walk = { "controls_walk" }, ammo_used = { "used_ammos" },
	auto_targeting = { "automatic_targeting", "auto_target" }, crossbow_explosive_ammo = { "crossbow_ammo3" },
	crossbow_lasersight = { "crossbow_laser" }, crossbow_normal_ammo = { "crossbow_ammo1" },
	crossbow_poison_ammo = { "crossbow_ammo2" }, empty = { "unused" },
	grenade_launcher_flash_ammo = { "grenade_launcher_ammo3" }, grenade_launcher_normal_ammo = { "grenade_launcher_ammo1" },
	grenade_launcher_super_ammo = { "grenade_launcher_ammo2" }, harpoon_gun_ammo = { "harpoon_ammo" },
	hk_lasersight = { "hk_with_lasersight" }, home_level = { "lara_home" }, mechanical_scarab = { "clockwork_beetle" },
	mechanical_scarab_1 = { "clockwork_beetle_combo1" }, mechanical_scarab_2 = { "clockwork_beetle_combo2" },
	pistol_ammo = { "pistols_ammo" }, reset_to_defaults = { "controls_defaults" }, revolver_lasersight = { "revolver_laser" },
	rocket_launcher_ammo = { "rocket_ammo" }, shotgun_normal_ammo = { "shotgun_ammo1" },
	shotgun_wideshot_ammo = { "shotgun_ammo2" }, total_secrets_found = { "secrets_found" }, uzis = { "uzi" },
	waiting_for_input = { "waiting_for_key" }, waterskin_large_1l = { "waterskin_large_1" },
	waterskin_large_2l = { "waterskin_large_2" }, waterskin_large_3l = { "waterskin_large_3" },
	waterskin_large_4l = { "waterskin_large_4" }, waterskin_large_5l = { "waterskin_large_5" },
	waterskin_small_1l = { "waterskin_small_1" }, waterskin_small_2l = { "waterskin_small_2" },
	waterskin_small_3l = { "waterskin_small_3" },
`;

// The engine's own words for one of them.
export function menuText(name: string): string {
	const text = new RegExp(`\\b${name} = \\{ "(.*?)" \\}`).exec(TEXTS);
	if (text === null)
		throw new Error(`The menus have no text ${name}.`);
	return text[1];
}

const indented = (list: string) => list.replaceAll('\n', '\n\t\t');

// Lua for the start of Gameflow.lua, which the engine runs before SystemStrings.lua and
// Strings.lua, and again with them after each level: what these set comes later and stays.
export function menuTextsScripting(withFormerNames: boolean): string {
	return `	if TEN.Flow.FillMenuTexts == nil then
		local setStrings = TEN.Flow.SetStrings
		local texts = {${indented(TEXTS)}}
		local formerNames = {${withFormerNames ? indented(FORMER_NAMES) : ''}}
		local given = {}
		TEN.Flow.FillMenuTexts = function() setStrings(texts) end
		TEN.Flow.SetStrings = function(strings)
			local own = {}
			for name, text in pairs(strings) do
				own[name] = text
				given[name] = true
			end
			for name, formers in pairs(formerNames) do
				for _, former in ipairs(formers) do
					if not given[name] and own[name] == nil then
						own[name] = strings[former]
					end
				end
			end
			-- The time of a save came with days before its hours up to TombEngine 1.5.
			if type(own.savegame_timestamp) == "table" then
				local times = {}
				for i, text in ipairs(own.savegame_timestamp) do
					local _, numbers = text:gsub("%%%d*d", "")
					times[i] = numbers > 3 and text:gsub("%%%d*d", "00", numbers - 3) or text
				end
				own.savegame_timestamp = times
			end
			setStrings(own)
		end
	end
	TEN.Flow.FillMenuTexts()
`;
}
