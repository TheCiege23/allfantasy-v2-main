/**
 * Who won a FINISHED Guilly season on another platform, and who went out last.
 *
 * WHY. Every season winner is read from the platform's playoff bracket, and a Guilly league has none. On 2026-12-24
 * all 18 finished Sleeper Guilly seasons on file had no champion, five of them from this year, in a format whose
 * whole point is being the last team left.
 *
 *   1. The platform says who it chopped (Sleeper's Chopped format, `settings.eliminated`): the one team it never
 *      chopped won, and the team chopped last is second. If a season ended with more than one team left, the
 *      platform's own winner decides, and nobody is second.
 *   2. A commissioner chopped by hand, so the platform says nothing: the weekly scores do (./importedChopTimeline.ts).
 *
 * The caller must know the season is over. Null: no last team can be named, which includes every league that is not a
 * Guilly one. A head-to-head league ends with its whole field scoring, so nobody is last standing in it.
 *
 * Pure.
 */
import { chopTimeline, type ChopScoreRow } from './importedChopTimeline'

export type LastTeamStanding = { champion: string; runnerUp: string | null }

/** Fewer teams or chop weeks than this is not enough to call the scores a season of chops. */
const MIN_TEAMS = 4
const MIN_CHOP_WEEKS = 3

export function lastTeamStanding(args: {
  /** Every team in the league, with the week the platform says it chopped it (null: it never did). */
  teams: ReadonlyArray<{ rosterId: string; choppedAfter: number | null }>
  /** The season's weekly scores. */
  rows: ReadonlyArray<ChopScoreRow>
  /** The platform's own winner. Sleeper carries last season's into the next one, so it never decides on its own. */
  platformWinner?: string | null
}): LastTeamStanding | null {
  const chopped = args.teams.filter((t) => t.choppedAfter != null)
  if (chopped.length > 0) {
    const left = args.teams.filter((t) => t.choppedAfter == null).map((t) => t.rosterId)
    if (left.length !== 1) {
      const winner = args.platformWinner != null && left.includes(args.platformWinner) ? args.platformWinner : null
      return winner == null ? null : { champion: winner, runnerUp: null }
    }
    return { champion: left[0]!, runnerUp: onlyOne(chopped.map((t) => ({ rosterId: t.rosterId, week: t.choppedAfter! }))) }
  }

  if (args.teams.length < MIN_TEAMS) return null
  const lastScored = Math.max(0, ...args.rows.filter((r) => r.pointsFor > 0).map((r) => r.week))
  if (lastScored === 0) return null
  const { out, chops } = chopTimeline(args.rows, lastScored + 1)
  const left = args.teams.filter((t) => !out.has(t.rosterId))
  if (left.length !== 1 || chops.length < MIN_CHOP_WEEKS) return null
  return { champion: left[0]!.rosterId, runnerUp: onlyOne([...out].map(([rosterId, week]) => ({ rosterId, week }))) }
}

/** The team chopped last, when it went alone. */
function onlyOne(outs: ReadonlyArray<{ rosterId: string; week: number }>): string | null {
  const last = Math.max(...outs.map((o) => o.week))
  const lastOut = outs.filter((o) => o.week === last)
  return lastOut.length === 1 ? lastOut[0]!.rosterId : null
}
