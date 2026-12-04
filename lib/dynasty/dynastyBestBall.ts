/**
 * Dynasty best ball (2026-12-03): a dynasty league whose lineups set themselves. Each week every team is
 * scored on the best lineup its players' points could have filled — the same optimizer a Best Ball league
 * and a best ball Guilly league use (lib/redraft/scoringEngine.ts `scoreRosterBestBall`).
 *
 * Built the way best ball Guilly is built (lib/guillotine/guillotineBestBall.ts), and for the same reason:
 *
 * ⚠ NOT `League.bestBallMode` AND NOT `leagueType: 'best_ball'`. Those make a league a Best Ball league
 * everywhere: draft-only rosters, no trades, Best Ball tabs and playoffs. A dynasty best ball league must
 * stay a dynasty league — rookie drafts, taxi, future picks and trades (on by default, as in any dynasty)
 * — and only its lineups change.
 *
 * Stored as TWO settings keys, written together at creation (createCanonicalLeagueInTransaction):
 *
 *   `settings.best_ball: true`          the existing "lineups set themselves" flag every lineup reader
 *                                       already reads (lib/core-app/lineupMode.ts): auto-bench, lineup
 *                                       alerts, My Team, Chimmy's lineup tools.
 *   `settings.dynasty_best_ball: true`  the AllFantasy marker. An imported Sleeper best ball league also
 *                                       carries `best_ball`, and its provider sets that lineup, so scoring
 *                                       must NOT treat it as best ball. Only AllFantasy's create writes
 *                                       this key, so it is what separates the two without needing the
 *                                       league's platform (most callers do not select it).
 *
 * Both keys are required. One without the other is not a dynasty best ball league.
 */

import { isBestBallSettings } from '@/lib/core-app/lineupMode'
import { resolveLeagueStage } from '@/lib/league-stage/leagueStage'

export const DYNASTY_BEST_BALL_KEY = 'dynasty_best_ball'

/** The AllFantasy marker alone. Absent = off. */
export function readDynastyBestBall(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object') return false
  return (settings as Record<string, unknown>)[DYNASTY_BEST_BALL_KEY] === true && isBestBallSettings(settings)
}

/** A guillotine row is a Guilly league, never this one, whatever its settings carry. */
function isGuillotineRow(league: { leagueType?: string | null; leagueVariant?: string | null; guillotineMode?: boolean | null }): boolean {
  return league.guillotineMode === true || league.leagueType === 'guillotine' || league.leagueVariant === 'guillotine'
}

/** A dynasty league whose lineups set themselves each week. */
export function isBestBallDynasty(
  league:
    | {
        leagueType?: string | null
        leagueVariant?: string | null
        guillotineMode?: boolean | null
        settings?: unknown
      }
    | null
    | undefined,
): boolean {
  if (!league) return false
  return !isGuillotineRow(league) && readDynastyBestBall(league.settings)
}

/**
 * A pro dynasty league: the only kind that can switch best ball on. Not devy or C2C (their college side has a
 * lineup of its own), not salary cap, not a Best Ball or Guilly league (each has its own best ball).
 */
export function isProDynastyRow(league: {
  leagueType?: string | null
  leagueVariant?: string | null
  bestBallMode?: boolean | null
  guillotineMode?: boolean | null
}): boolean {
  if (league.bestBallMode === true || isGuillotineRow(league)) return false
  const type = String(league.leagueType ?? '').toLowerCase()
  const variant = String(league.leagueVariant ?? '').toLowerCase()
  if (['devy', 'c2c', 'salary_cap', 'best_ball'].some((k) => type === k || variant === k)) return false
  return type === 'dynasty' || variant === 'dynasty'
}

/** The settings both keys go into. Spread into the league's settings at creation. */
export function dynastyBestBallSettings(): Record<string, true> {
  return { best_ball: true, [DYNASTY_BEST_BALL_KEY]: true }
}

/** Stages before the first pick of the startup draft. After that, teams were built for one way of scoring. */
const BEFORE_DRAFT_STAGES = new Set(['setup', 'pre_draft', 'predraft'])

/** Best ball can be switched only before the startup draft (the same rule as best ball Guilly). */
export function canChangeDynastyBestBall(league: { status?: string | null; lifecycleState?: string | null }): boolean {
  const stage = resolveLeagueStage(league)
  return stage !== null && BEFORE_DRAFT_STAGES.has(stage)
}
