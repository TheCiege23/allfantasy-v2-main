import { normalCdf, projectedStdDev } from '@/lib/projections/winProbability'

/**
 * A matchup's win chance from two lineups' totals: the Matchup page's formula (`lib/projections/winProbability.ts`),
 * for a list that has no room to carry forty players per league.
 *
 * Pure. `railMatchups.ts` adds up the players; the /core home reads the result.
 */

/** A lineup's expected points and how far they can stray (variance). */
type Spread = { points: number; variance: number }

export type SideSpread = {
  /** The whole lineup, before anyone has played. */
  all: Spread
  /** Only the starters who have not kicked off. Null while one of them is playing, or we cannot tell. */
  left: Spread | null
}

export type StarterState = 'upcoming' | 'live' | 'final' | 'unknown' | 'bye'

/** Null when any starter has no projection: he would read as certain to score nothing. */
export function sideSpread(starters: ReadonlyArray<{ points: number | null; state: StarterState }>): SideSpread | null {
  if (starters.length === 0) return null
  const all: Spread = { points: 0, variance: 0 }
  const left: Spread = { points: 0, variance: 0 }
  let settled = true
  for (const s of starters) {
    if (s.points == null) {
      if (s.state === 'bye') continue
      return null
    }
    const variance = projectedStdDev(s.points) ** 2
    all.points += s.points
    all.variance += variance
    // A starter who is not playing at all has nothing left to score, whatever his club is doing.
    if (s.state === 'upcoming') {
      left.points += s.points
      left.variance += variance
    } else if (s.points > 0 && (s.state === 'live' || s.state === 'unknown')) settled = false
  }
  return { all, left: settled ? left : null }
}

export type ChanceSide = { score: number; spread: SideSpread | null | undefined }

const percent = (p: number) => Math.min(99, Math.max(1, Math.round(p * 100)))

/**
 * Your chance to win, 1 to 99, or null when it cannot be worked out: a starter without a projection, a game being
 * played, or nothing left to play. `adding`: the projections of players about to go into your lineup.
 */
export function winChance(args: { you: ChanceSide; them: ChanceSide; scored: boolean; adding?: readonly number[] }): number | null {
  const side = ({ score, spread }: ChanceSide): Spread | null => {
    if (!spread) return null
    if (!args.scored) return spread.all
    return spread.left ? { points: score + spread.left.points, variance: spread.left.variance } : null
  }
  const you = side(args.you)
  const them = side(args.them)
  if (!you || !them) return null
  const added = (args.adding ?? []).filter((p) => Number.isFinite(p) && p > 0)
  const margin = you.points + added.reduce((a, b) => a + b, 0) - them.points
  const variance = you.variance + them.variance + added.reduce((sum, p) => sum + projectedStdDev(p) ** 2, 0)
  return variance > 0 ? percent(normalCdf(margin / Math.sqrt(variance))) : null
}

/**
 * The most likely number of wins from each game's own chance, as the likeliest total and the next likeliest beside it:
 * "2 or 3". Null under two games. One number when it alone is more likely than not.
 */
export function likelyWins(chances: readonly number[]): { from: number; to: number } | null {
  if (chances.length < 2) return null
  let odds = [1]
  for (const c of chances) {
    const p = Math.min(1, Math.max(0, c / 100))
    const next = new Array<number>(odds.length + 1).fill(0)
    odds.forEach((o, wins) => {
      next[wins] += o * (1 - p)
      next[wins + 1] += o * p
    })
    odds = next
  }
  const best = odds.indexOf(Math.max(...odds))
  if (odds[best]! >= 0.5) return { from: best, to: best }
  const beside = (odds[best - 1] ?? -1) > (odds[best + 1] ?? -1) ? best - 1 : best + 1
  return { from: Math.min(best, beside), to: Math.max(best, beside) }
}
