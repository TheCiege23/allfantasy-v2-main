/**
 * Chopped managers' pick'em (2026-12-03): "Who's next?" (./nextChopPick.ts) gets a second weekly pick and the two
 * make one season table. A chopped manager keeps a reason to open the league every week; this doubles it.
 *
 * THE SECOND PICK — "Top scorer": which team still alive scores the most in the week. The rules are the chop
 * pick's, on purpose, so a manager learns one set:
 *  - Only a chopped manager picks; only a team still alive can be named.
 *  - It is for the same week as the chop pick (`openPickWeek`) and locks at the same moment (`pickLockWeek`): when
 *    that week — or, in a multi-week league, its period's first week — starts. Changeable until then; the latest
 *    pick counts (`latestPicks`).
 *  - One point when right. A tie at the top counts for EVERY tied team: a manager who named either was right.
 *  - Stored as league events (`GuillotineEventLog`, `top_scorer_pick`), exactly like the chop pick. No new table.
 *
 * WHERE "TOP SCORER" COMES FROM: `GuillotinePeriodScore`, the same rows the chop is decided on. A period is keyed by
 * its LAST week (./eliminationPeriods.ts) and its row is already the sum of the period's weeks, so a two-week league
 * needs nothing special here: the pick for "weeks 3–4" is keyed 4 and settles on the week-4 row.
 *
 * WHEN A WEEK SETTLES: once that week's chop has landed — the same signal the chop pick settles on. Until then the
 * scores can still move (a stat correction, a late game), and a pick shown as "right" on Sunday night and "wrong"
 * on Tuesday is worse than one shown as pending. Only teams alive in the week are counted: a team chopped before it
 * could still have a stray score row, and nobody could have picked it.
 *
 * THE SEASON TABLE (`pickemStandings`): season points = chops called + top scorers called. Ranked by points, then
 * by fewer settled picks (the same "needed fewer tries" rule the Ghost league already used), then roster id; level
 * on both shares a rank. The chop-call streak is kept as it was (`ghostLeagueStandings`).
 *
 * BADGES (`pickemBadges`), worked out at read time, nothing stored:
 *  - Oracle — three chops called in a row at some point this season (the Ghost league's `bestStreak` >= 3).
 *  - Sharpshooter — the most season points, at least one. Shared by everyone level at the top: a badge for
 *    "most" that two managers on the same number did not both get would be a coin flip.
 *
 * Pure. The reads and writes are in ./nextChopPickStore.ts.
 */
import { ghostLeagueStandings, latestPicks, type NextChopPick } from './nextChopPick'

export type TopScorerPick = NextChopPick

export type PickemBadge = 'oracle' | 'sharpshooter'

/** The streak that earns the Oracle badge. */
export const ORACLE_STREAK = 3

export const PICKEM_BADGE_LABELS: Record<PickemBadge, { label: string; title: string }> = {
  oracle: { label: 'Oracle', title: `Called ${ORACLE_STREAK} chops in a row this season` },
  sharpshooter: { label: 'Sharpshooter', title: 'Most pick’em points this season' },
}

/** The weeks a chop has landed in (both picks settle on this). */
export function settledWeeks(choppedWeekByRoster: ReadonlyMap<string, number>): Set<number> {
  return new Set(choppedWeekByRoster.values())
}

/**
 * The top scorer(s) of each settled week: every team alive in the week that matched the week's best score.
 * `scores` are GuillotinePeriodScore rows (`week` = weekOrPeriod). A week with no scored team has no entry.
 */
export function topScorersByWeek(
  scores: ReadonlyArray<{ rosterId: string; week: number; points: number }>,
  choppedWeekByRoster: ReadonlyMap<string, number>,
): Map<number, Set<string>> {
  const settled = settledWeeks(choppedWeekByRoster)
  const best = new Map<number, { points: number; rosters: Set<string> }>()
  for (const s of scores) {
    if (!settled.has(s.week) || !Number.isFinite(s.points)) continue
    // Alive in the week: never chopped, or chopped in this week or later.
    const chopped = choppedWeekByRoster.get(s.rosterId)
    if (chopped != null && chopped < s.week) continue
    // Two decimals, as the chop compares: 101.30000001 and 101.3 are one score.
    const points = Math.round(s.points * 100) / 100
    const cur = best.get(s.week)
    if (!cur || points > cur.points) best.set(s.week, { points, rosters: new Set([s.rosterId]) })
    else if (points === cur.points) cur.rosters.add(s.rosterId)
  }
  return new Map([...best].map(([week, b]) => [week, b.rosters]))
}

type PickTally = { correct: number; settled: number }

function tally(picks: readonly NextChopPick[], rightIn: ReadonlyMap<number, ReadonlySet<string>>): Map<string, PickTally> {
  const out = new Map<string, PickTally>()
  for (const p of latestPicks(picks)) {
    const row = out.get(p.pickerRosterId) ?? { correct: 0, settled: 0 }
    const right = rightIn.get(p.week)
    if (right) {
      row.settled += 1
      if (right.has(p.pickedRosterId)) row.correct += 1
    }
    out.set(p.pickerRosterId, row)
  }
  return out
}

/** Top-scorer calls per manager: right picks, and picks whose week has settled. */
export function topScorerTally(picks: readonly TopScorerPick[], topByWeek: ReadonlyMap<number, ReadonlySet<string>>): Map<string, PickTally> {
  return tally(picks, topByWeek)
}

export type PickemRow = {
  rosterId: string
  /** Chops called, and chop picks settled. */
  correct: number
  settled: number
  /** Top scorers called, and top-scorer picks settled. */
  topCorrect: number
  topSettled: number
  /** Season points: chops called + top scorers called. */
  points: number
  rank: number
  /** Chops called in a row up to now, and the best run this season (./nextChopPick.ts `ghostLeagueStandings`). */
  streak: number
  bestStreak: number
  badges: PickemBadge[]
}

/** The badges, from rows that already carry points and streaks. */
export function pickemBadges(rows: ReadonlyArray<{ rosterId: string; points: number; bestStreak: number }>): Map<string, PickemBadge[]> {
  const top = rows.reduce((m, r) => Math.max(m, r.points), 0)
  const out = new Map<string, PickemBadge[]>()
  for (const r of rows) {
    const badges: PickemBadge[] = []
    if (r.bestStreak >= ORACLE_STREAK) badges.push('oracle')
    if (top > 0 && r.points === top) badges.push('sharpshooter')
    out.set(r.rosterId, badges)
  }
  return out
}

/** The season table: both picks, one row per manager who has made either. */
export function pickemStandings(args: {
  chopPicks: readonly NextChopPick[]
  topPicks: readonly TopScorerPick[]
  choppedWeekByRoster: ReadonlyMap<string, number>
  topByWeek: ReadonlyMap<number, ReadonlySet<string>>
}): PickemRow[] {
  const ghost = new Map(ghostLeagueStandings(args.chopPicks, args.choppedWeekByRoster).map((r) => [r.rosterId, r]))
  const tops = topScorerTally(args.topPicks, args.topByWeek)
  const ids = new Set([...ghost.keys(), ...tops.keys()])
  const rows = [...ids].map((rosterId) => {
    const g = ghost.get(rosterId)
    const t = tops.get(rosterId) ?? { correct: 0, settled: 0 }
    const correct = g?.correct ?? 0
    return {
      rosterId,
      correct,
      settled: g?.settled ?? 0,
      topCorrect: t.correct,
      topSettled: t.settled,
      points: correct + t.correct,
      rank: 0,
      streak: g?.streak ?? 0,
      bestStreak: g?.bestStreak ?? 0,
      badges: [] as PickemBadge[],
    }
  })
  rows.sort((a, b) => b.points - a.points || a.settled + a.topSettled - (b.settled + b.topSettled) || a.rosterId.localeCompare(b.rosterId))
  const badges = pickemBadges(rows)
  let rank = 0
  return rows.map((r, i) => {
    const prev = rows[i - 1]
    if (!prev || prev.points !== r.points || prev.settled + prev.topSettled !== r.settled + r.topSettled) rank = i + 1
    return { ...r, rank, badges: badges.get(r.rosterId) ?? [] }
  })
}

/** Season points per manager — Redemption's first tie-break after total (./redemption.ts). */
export function pickemSeasonPoints(rows: ReadonlyArray<{ rosterId: string; points: number }>): Map<string, number> {
  return new Map(rows.map((r) => [r.rosterId, r.points]))
}
