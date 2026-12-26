/**
 * The survival outlook (./survivalOutlook.ts) for a BEST BALL Guilly team, whose lineup nobody sets.
 *
 * 🛑 A BEST BALL TEAM'S STORED STARTERS ARE ONLY THE PLAYERS WHO HAVE ALREADY PLAYED. Sleeper fills a best ball lineup
 * as games finish, so before Sunday the slots are empty ('0'). Read as a lineup, a team with Josh Allen and Jonathan
 * Taylor still to play showed "Done for the week, 1% safe" (a real league, week 16, 2026-12-25). Our own best ball
 * leagues had the same fault: the draft's starter slots are never updated, because scoring ignores them.
 *
 * So every player who can count is priced, and the team finishes on the best legal lineup from all of them, seated by
 * the optimizer that scores the league (lib/bestball/productionLineup.ts). What is still to come is that finish minus
 * the best lineup from the points already scored — adding every remaining projection up would count bench players twice
 * over, since a best ball team only keeps the best of them.
 *
 * Pure.
 */
import { computeBestBallLineup } from '@/lib/bestball/productionLineup'
import { isEligibleForSlot, startingSlotTemplate } from '@/lib/core-app/rosterSlots'
import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import type { TeamOutlook } from './survivalOutlook'

/** One player's week: what he has scored, and what his club still has to play. */
export type BestBallPlayerWeek = {
  /** Points already scored in this league, this week. */
  banked: number
  /** His whole week's projection; null when there is none. */
  projection: number | null
  games: number
  left: number
  /** Tonight (a daily-lineup league only): of `left`, the games on today's date. */
  leftToday?: number
}

export type BestBallPlayer = {
  playerId: string
  position: string | null
  /** One entry per week of the elimination period, in the same order for every player. */
  weeks: BestBallPlayerWeek[]
}

/** Every position the slot tables of lib/core-app/rosterSlots.ts know. */
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB', 'PG', 'SG', 'SF', 'PF', 'C']

/**
 * An imported league's starting slots, from the provider's own list. Null when it stores none, or names a slot we do
 * not know: a lineup with a seat nobody can fill would price every team too low.
 */
export function importedBestBallSlots(settings: unknown, sport?: string | null): LineupSlotSpec[] | null {
  const template = startingSlotTemplate(settings)
  if (!template) return null
  const counts = new Map<string, number>()
  for (const slot of template) counts.set(slot, (counts.get(slot) ?? 0) + 1)
  const slots = [...counts].map(([slot, count], slotOrder) => ({ slot, count, slotOrder, eligible: POSITIONS.filter((p) => isEligibleForSlot(slot, p, sport)) }))
  return slots.every((s) => s.eligible.length > 0) ? slots : null
}

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * What a player's games left are worth on top of what he has. With one game a week the points he has came from the game
 * still being played, so he finishes at whichever is higher: his projection or his score. With several, they came from
 * games that are over.
 */
function stillToCome(week: BestBallPlayerWeek, projection: number | null, gamesLeft: number): number {
  if (projection == null || gamesLeft <= 0 || week.games <= 0) return 0
  return week.games === 1 ? Math.max(0, projection - week.banked) : (projection * gamesLeft) / week.games
}

/** A week whose projection is not out yet borrows the player's from another week of the period, scaled by games. */
function projectionFor(player: BestBallPlayer, week: BestBallPlayerWeek): number | null {
  if (week.projection != null && Number.isFinite(week.projection)) return week.projection
  const known = player.weeks.find((w) => w.projection != null && Number.isFinite(w.projection) && w.games > 0)
  return known ? (known.projection! * week.games) / known.games : null
}

export function bestBallTeamOutlook(
  players: readonly BestBallPlayer[],
  slots: readonly LineupSlotSpec[],
  opts: {
    /** The team's score on the board. When given, the finish is measured from it, so the two always add up. */
    current?: number | null
    /** The loader counted tonight's games (a daily-lineup league). */
    tonight?: boolean
  } = {},
): TeamOutlook {
  const best = (points: (p: BestBallPlayer) => number) =>
    computeBestBallLineup({ slots, players: players.map((p) => ({ playerId: p.playerId, position: p.position, points: points(p) })) }).total

  const weeks = Math.max(0, ...players.map((p) => p.weeks.length))
  let banked = 0
  let finish = 0
  let withTonight = 0
  for (let i = 0; i < weeks; i++) {
    // Each week of a period is its own lineup, exactly as it is scored.
    const add = (p: BestBallPlayer, games: (w: BestBallPlayerWeek) => number) => {
      const w = p.weeks[i]
      return w ? w.banked + stillToCome(w, projectionFor(p, w), games(w)) : 0
    }
    banked += best((p) => p.weeks[i]?.banked ?? 0)
    finish += best((p) => add(p, (w) => Math.min(w.left, w.games)))
    if (opts.tonight) withTonight += best((p) => add(p, (w) => Math.min(w.leftToday ?? 0, w.left, w.games)))
  }

  const left = (p: BestBallPlayer) => p.weeks.reduce((n, w) => n + Math.max(0, Math.min(w.left, w.games)), 0)
  const today = (p: BestBallPlayer) => p.weeks.reduce((n, w) => n + Math.max(0, Math.min(w.leftToday ?? 0, w.left, w.games)), 0)
  const projected = (p: BestBallPlayer) => p.weeks.some((w) => projectionFor(p, w) != null)
  const playing = players.filter((p) => left(p) > 0)
  const priced = playing.filter(projected)
  /*
   * Who is "to play": every player who can still add points. A player nobody projects (ruled out, a practice-squad
   * stash) is left off that count, unless nobody on the team is projected — then the count is all there is to say.
   */
  const counted = priced.length > 0 ? priced : playing
  const tonightCounted = counted.filter((p) => today(p) > 0)
  const from = opts.current != null && Number.isFinite(opts.current) ? opts.current : banked
  return {
    playersLeft: counted.length,
    starters: players.length,
    gamesLeft: counted.reduce((n, p) => n + left(p), 0),
    remainingProjection: playing.length === 0 ? 0 : priced.length > 0 ? round1(Math.max(0, finish - from)) : null,
    partial: priced.length > 0 && priced.length < playing.length,
    ...(opts.tonight
      ? {
          playersTonight: tonightCounted.length,
          gamesTonight: tonightCounted.reduce((n, p) => n + today(p), 0),
          tonightProjection: tonightCounted.length === 0 ? 0 : tonightCounted.some(projected) ? round1(Math.max(0, withTonight - from)) : null,
        }
      : {}),
  }
}
