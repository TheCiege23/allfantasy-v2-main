/**
 * Which players a best ball team's Matchup tab lists as its starters for one week (best ball audit item C,
 * 2026-12-04).
 *
 * 🛑 THE MATCHUP TAB SHOWED THE SAVED LINEUP SLOTS. A best ball team never sets a lineup: scoring seats the
 * best legal lineup from everyone who has scored (`scoreRosterBestBall`, lib/redraft/scoringEngine.ts) and
 * never writes it back to `slotType`. Mid-week the tab listed whoever the draft had dropped into the starter
 * slots, then appended the players scoring had actually counted — so a team showed starters who were not
 * counting, plus extras, and the rows did not add up to the score beside them.
 *
 * The answer, in order:
 *   1. COUNTED — the week has been scored for this team: the players scoring counted
 *      (`LeaguePlayerWeeklyScore.isStarter`, which IS the optimizer's lineup). Their points add up to the
 *      team's score. Mid-week that is the best lineup from the games played so far, and it moves as games
 *      finish — exactly what the score beside it does.
 *   2. PROJECTED — nothing scored yet: the best lineup by this week's projections, seated by the same
 *      optimizer over the same slots, from every player who can count (not IR / reserve / taxi / devy).
 *   3. NONE — no score and no projection for anyone: the caller keeps the saved slots, as before.
 *
 * Pure: no DB. The slots come from `buildBestBallSlots`, the optimizer from `computeBestBallLineup`, the
 * eligibility rule from `isBestBallCandidateSlot` — the three things scoring itself uses.
 */
import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import { computeBestBallLineup, isBestBallCandidateSlot } from '@/lib/bestball/productionLineup'

export type BestBallStarterSource = 'counted' | 'projected' | 'none'

type Candidate = { playerId: string; position: string | null; playerName?: string | null; slotType: string | null; droppedAt?: Date | string | null }
type ScoreRow = { playerId: string; points: number; isStarter: boolean }

/** One team's best ball starters for the week, and where the list came from. */
export function bestBallWeekStarterIds(args: {
  /** The team's players with THIS week's slot already applied (the saved lineup's IR / taxi moves count). */
  players: readonly Candidate[]
  /** The week's stored points for this team, or null when it has not been scored. */
  scores: readonly ScoreRow[] | null
  slots: readonly LineupSlotSpec[]
  /** This week's projection per player (the matchup's AF projection); players without one project 0. */
  projections: ReadonlyMap<string, number>
}): { ids: Set<string>; source: BestBallStarterSource } {
  const counted = (args.scores ?? []).filter((s) => s.isStarter).map((s) => s.playerId)
  if (counted.length > 0) return { ids: new Set(counted), source: 'counted' }

  const candidates = args.players.filter((p) => p.droppedAt == null && isBestBallCandidateSlot(p.slotType))
  if (args.slots.length === 0 || !candidates.some((p) => args.projections.has(p.playerId))) {
    return { ids: new Set(), source: 'none' }
  }
  const lineup = computeBestBallLineup({
    slots: args.slots,
    players: candidates.map((p) => ({
      playerId: p.playerId,
      position: p.position,
      points: args.projections.get(p.playerId) ?? 0,
      playerName: p.playerName ?? null,
    })),
  })
  return { ids: new Set(lineup.assignments.map((a) => a.playerId)), source: 'projected' }
}

/**
 * The slot a best ball team's player sits in for the Matchup tab's bench: a player who can count but is not
 * in this week's lineup is on the bench; IR / reserve / taxi / devy keep their own slot, so they stay off it.
 */
export function bestBallMatchupSlot(slotType: string | null, starterIds: ReadonlySet<string>, playerId: string): string {
  if (!isBestBallCandidateSlot(slotType)) return String(slotType ?? '')
  return starterIds.has(playerId) ? 'starter' : 'bench'
}
