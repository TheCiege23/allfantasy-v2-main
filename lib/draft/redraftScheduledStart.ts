/**
 * Which leagues' drafts start at their scheduled time whatever "Autostart Draft" says.
 *
 * `startScheduledRedraftDrafts` (the minute draft tick) starts every scheduled native redraft
 * draft in the sports below at its time (owner's decision, 2026-10-20), so for those
 * leagues the Autostart toggle does nothing and the settings UI hides it. Survivor and
 * Guillotine leagues are started by `startScheduledSurvivorDrafts`, which still honours the
 * toggle; every other league keeps it too.
 *
 * Pure and client-safe (no prisma, no server-only): the tick and the settings panels share
 * this one predicate so the UI cannot drift from what the server does.
 */

import { resolveWriteAuthority } from '@/lib/league/write-authority'

/**
 * Redraft sports whose scheduled drafts start on the server: every sport a native league is made in.
 * College basketball, college football and soccer were missing until 2026-11-25, so their scheduled
 * redraft drafts waited for the commissioner to press Start, while the room showed a countdown to a
 * start that would never come by itself. Nothing in the starter is sport-specific; it refuses until
 * the player pool is ready.
 */
export const SCHEDULED_REDRAFT_SPORTS = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAB', 'NCAAF', 'SOCCER'] as const

/**
 * League types whose scheduled draft starts at its time, whatever "Autostart Draft" says.
 *
 * 🛑 CLASSIC BEST BALL WAS IN NEITHER STARTER. It is stored as `leagueType: 'best_ball'`, which the
 * redraft tick's `leagueType: 'redraft'` filter skipped, and it is not Survivor or Guillotine, which the
 * other starter covers. A Classic Best Ball draft therefore waited for the commissioner to press Start,
 * in the one format where the draft is the whole season. It is a standalone seasonal draft exactly like
 * redraft, so it takes redraft's rule (owner's decision, 2026-10-20): the draft time is the commitment.
 * Guilly + Best Ball is a guillotine league and stays with the Survivor/Guillotine starter.
 *
 * 🛑 PIRATE REDRAFT WAS IN NO STARTER EITHER (2026-12-23). A Pirate league keeps its base in this column:
 * `pirate` for Pirate Redraft, `best_ball` for Pirate Best Ball, `keeper` for Pirate Keeper
 * (lib/league-creation/canonical/createCanonicalLeagueInTransaction.ts). So Pirate Best Ball started at its
 * time and Pirate Redraft, the same standalone seasonal draft, waited for the commissioner while the room
 * counted down. It takes the same rule. Keeper leagues are `SCHEDULED_TOGGLE_LEAGUE_TYPES` below.
 *
 * Big Brother joined them 2026-12-30: one draft, one season, and the game itself waits for that draft
 * (lib/big-brother/startBigBrotherSeason.ts), so a draft nobody started held up the whole house.
 */
export const SCHEDULED_SEASONAL_LEAGUE_TYPES = ['redraft', 'best_ball', 'pirate', 'big_brother'] as const

/**
 * League types whose scheduled draft starts at its time only when "Autostart Draft" is on, started by
 * `startScheduledKeeperDrafts`. A keeper league (Pirate Keeper is stored as one) saved the switch and
 * nothing read it. The switch decides rather than the date alone because a keeper draft also waits for
 * the keeper deadline: `startDraftSession` refuses with KEEPERS_STILL_OPEN until keepers lock, and the
 * tick retries until then.
 */
export const SCHEDULED_TOGGLE_LEAGUE_TYPES = ['keeper'] as const

export type ScheduledStartLeague = {
  sport?: string | null
  leagueType?: string | null
  isDynasty?: boolean | null
  platform?: string | null
  /** `League.settings`, required: an imported league made official on AllFantasy runs its own draft (lib/league/switching). */
  settings: unknown
  survivorMode?: boolean | null
  guillotineMode?: boolean | null
  leagueVariant?: string | null
}

/**
 * True when the league's scheduled draft starts at its time regardless of `LeagueSettings.autostart`.
 * Mirrors the tick's SQL (`leagueType` redraft or best ball, `isDynasty: false`, sport in the list) plus its
 * in-code filter (not survivor, not guillotine, native platform). A missing league, type, dynasty
 * flag or sport reads as false, which keeps the toggle visible: a no-op toggle is safer than a
 * hidden live one. A missing platform is native, exactly as `resolveWriteAuthority` treats it on
 * the server.
 */
export function startsAtScheduledTimeRegardlessOfAutostart(league: ScheduledStartLeague | null | undefined): boolean {
  if (!league) return false
  if (!(SCHEDULED_SEASONAL_LEAGUE_TYPES as readonly string[]).includes(String(league.leagueType ?? '')) || league.isDynasty !== false) return false
  if (!(SCHEDULED_REDRAFT_SPORTS as readonly string[]).includes(String(league.sport ?? ''))) return false
  if (league.survivorMode === true || league.guillotineMode === true || league.leagueVariant === 'guillotine') return false
  return resolveWriteAuthority(league) === 'NATIVE'
}

/**
 * True when the league is one `startScheduledKeeperDrafts` starts at its scheduled time IF the
 * commissioner switched "Autostart Draft" on: a native keeper league that is not dynasty (the dynasty
 * starter has those), Survivor or Guillotine. The tick and the draft room's "Starting…" label share it.
 */
export function startsAtScheduledTimeWhenAutostartOn(league: ScheduledStartLeague | null | undefined): boolean {
  if (!league) return false
  if (!(SCHEDULED_TOGGLE_LEAGUE_TYPES as readonly string[]).includes(String(league.leagueType ?? '').toLowerCase())) return false
  if (league.isDynasty === true) return false
  if (league.survivorMode === true || league.guillotineMode === true || league.leagueVariant === 'guillotine') return false
  return resolveWriteAuthority(league) === 'NATIVE'
}
