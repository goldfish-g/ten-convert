// Arms Race (3457 on TRCustoms) plays in a TombEngine 1.0.0 its author, JesseG (wolfcheese),
// changed (https://github.com/wolfcheese/ArmsRace). The web engine has what its level uses of
// that behind one call, which only this game's scripts are given.

import { menuText } from './menu-texts.ts';

// No other engine had this field of a level.
const FIELD = /\bloadScreenFileFR\b/;

export function isArmsRace(gameflow: string): boolean {
	return FIELD.test(gameflow);
}

// Its menu offers French, which the engine then takes from the fourth place of a text. These
// are the menus' texts its author had none for (menu-texts.ts gives them in English).
const FRENCH_TEXTS: Record<string, string> = {
	actions_accelerate: 'Accélérer', actions_brake: 'Freiner/Descendre', actions_deselect: 'Désélectionner',
	actions_fire: 'Tirer', actions_large_medipack: 'Grande Trousse De Secours', actions_load: 'Charger',
	actions_next_weapon: 'Arme Suivante', actions_previous_weapon: 'Arme Précédente',
	actions_reverse: 'Marche Arrière', actions_save: 'Sauvegarder', actions_select: 'Sélectionner',
	actions_slow: 'Ralentir', actions_small_medipack: 'Petite Trousse De Secours', actions_speed: 'Plus Vite',
	actions_weapon_1: 'Arme 1', actions_weapon_2: 'Arme 2', actions_weapon_3: 'Arme 3', actions_weapon_4: 'Arme 4',
	actions_weapon_5: 'Arme 5', actions_weapon_6: 'Arme 6', actions_weapon_7: 'Arme 7', actions_weapon_8: 'Arme 8',
	actions_weapon_9: 'Arme 9', actions_weapon_10: 'Arme 10', ambient_occlusion: 'Occlusion Ambiante',
	antialiasing: 'Anticrénelage', auto_monkey_swing_jump: 'Saut Auto Aux Barreaux', decals: 'Impacts De Balles',
	gamma: 'Correction Gamma', general_actions: 'Actions Générales', high: 'Élevé', high_framerate: 'Images Fluides',
	interaction_highlighter: "Repère D'Interaction", level_secrets_found: 'Secrets Trouvés Dans Le Niveau',
	low: 'Faible', medium: 'Moyen', menu_actions: 'Actions Des Menus', menu_option_looping: 'Boucle Des Menus',
	menu_option_looping_all_menus: 'Tous Les Menus', menu_option_looping_disabled: 'Désactivé',
	menu_option_looping_save_load_only: 'Sauvegardes', mouse_sensitivity: 'Sensibilité De La Souris',
	quick_actions: 'Actions Rapides', sound_device: 'Sortie Audio', subtitles: 'Sous-Titres',
	target_highlighter: 'Repère De Cible', touch_button_scale: 'Taille Des Boutons',
	touch_controls: 'Commandes Tactiles', touch_dpad_deadzone: 'Zone Morte De La Croix',
	touch_dpad_scale: 'Taille De La Croix', touch_icons: 'Icônes', touch_icons_high_res: 'Haute Résolution',
	touch_icons_low_res: 'Basse Résolution', touch_opacity: 'Opacité', unlimited: '%s Infinies',
	vehicle_actions: 'Actions Des Véhicules', view: 'Voir',
};

const frenchTexts = Object.entries(FRENCH_TEXTS)
	.map(([name, french]) => `\t\t${name} = { "${menuText(name)}", "", "", "${french}" },\n`).join('');

// What its Gameflow.lua is given. The engine reads that before Strings.lua, again after each level.
export const ARMS_RACE_SCRIPTING = `	TEN.Flow.EnableArmsRace()
	TEN.Flow.SetTotalSecretCount(5)
	TEN.Flow.EnableLevelSelect(false)
	TEN.Flow.EnableFlyCheat(false)
	TEN.Flow.SetStrings({
${frenchTexts}	})
`;

// Its texts are in Windows' Western European letters, which its engine was changed to read;
// this one reads UTF-8.
export function armsRaceTexts(script: Uint8Array): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(new TextDecoder('windows-1252').decode(script));
}
