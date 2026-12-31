/**
 * Player news LEVEL — how much a person hears about the players on their rosters.
 * Owner's call, 2026-10-22, after one day brought the owner 59 emails about everyone from starters
 * to deep bench players: "more notifications is not what users need".
 *
 * Stored as `notificationPreferences.playerNewsLevel` in the existing UserProfile JSON (no migration;
 * absent = DEFAULT_PLAYER_NEWS_LEVEL). Pure and client-safe: the settings screen renders the
 * definitions from here and every player-news sender routes through `routePlayerNews`.
 *
 * `starters` and `roster` are retained for saved profiles, but both now mean on: news that can change a
 * lineup, and news about players and teams they follow, reaches the phone. Other news about their own
 * players is the in-app bell only (`BELL_ONLY`, lib/notifications/playerNewsGate.ts). `off` silences it all.
 */

export type PlayerNewsLevel = 'starters' | 'roster' | 'off'
export const PLAYER_NEWS_LEVELS: readonly PlayerNewsLevel[] = ['starters', 'roster', 'off']
export const DEFAULT_PLAYER_NEWS_LEVEL: PlayerNewsLevel = 'starters'

/** How a person is connected to the player the news is about. */
export type PlayerNewsRelation = 'starter' | 'rostered' | 'player_follower' | 'team_follower'
type PlayerNewsRoute = 'instant' | 'digest' | 'drop'

export function routePlayerNews(level: PlayerNewsLevel, _relation: PlayerNewsRelation, _opts: { instantWorthy: boolean }): PlayerNewsRoute {
  if (level === 'off') return 'drop'
  return 'instant'
}

export function readPlayerNewsLevel(prefs: unknown): PlayerNewsLevel {
  const raw = prefs && typeof prefs === 'object' ? (prefs as { playerNewsLevel?: unknown }).playerNewsLevel : undefined
  return typeof raw === 'string' && (PLAYER_NEWS_LEVELS as readonly string[]).includes(raw) ? (raw as PlayerNewsLevel) : DEFAULT_PLAYER_NEWS_LEVEL
}

export const PLAYER_NEWS_LEVEL_LABEL_KEYS: Record<PlayerNewsLevel, { name: string; definition: string }> = {
  starters: { name: 'settings.notifications.playerNews.starters', definition: 'settings.notifications.playerNews.startersHint' },
  roster: { name: 'settings.notifications.playerNews.roster', definition: 'settings.notifications.playerNews.rosterHint' },
  off: { name: 'settings.notifications.playerNews.off', definition: 'settings.notifications.playerNews.offHint' },
}
