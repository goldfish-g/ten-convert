// Games that only run in an engine their author changed for them. This file loads nothing of the
// converter, for an app that keeps games an earlier version converted.

// A field of the game flow no release of TombEngine has: a level's loading screen in French,
// in the TombEngine 1.0.0 JesseG (wolfcheese) changed for Arms Race (3457 on TRCustoms).
// Up to version 1.1.0 the game was converted, for a web engine that had those changes.
const OWN_FIELDS = /\bloadScreenFileFR\b/;

export const OWN_ENGINE = 'This game only runs in an engine its author changed for it.';

export function needsOwnEngine(gameflow: string): boolean {
	return OWN_FIELDS.test(gameflow);
}
