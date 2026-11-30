/** Rookie draft rule values, client-safe (the settings card and the server check share them). */

/** `resolveRookieDraftRounds` (nativeFuturePicks.ts) clamps to 1-10; a save outside it is refused instead. */
export const ROOKIE_DRAFT_ROUNDS_MAX = 10

/** The rookie draft types `createNextLeagueDraft` builds; anything else would silently become linear. */
export const ROOKIE_DRAFT_TYPES = ['linear', 'snake', 'auction'] as const
export type RookieDraftType = (typeof ROOKIE_DRAFT_TYPES)[number]
