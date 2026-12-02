/**
 * "Who's next?" (2026-10-29): a chopped manager's weekly pick of the team the next chop takes, and the
 * leaderboard of who calls it best. A chopped manager keeps their league but had nothing left to do in
 * it; this gives them a reason to come back every week and something to say in league chat.
 *
 * The rules, and why:
 *  - Only a manager whose team has been chopped picks. It is their game, not a side bet for survivors.
 *  - A pick is for NEXT week's chop and locks when that week starts, so nobody picks with the week's
 *    scores in front of them (the live chop line shows them all week). In an MLB two-week league it is
 *    for the next PERIOD's chop and locks when the period's first week starts (`openPickWeek`).
 *  - One pick a week, changeable until it locks; only a team still alive can be picked.
 *  - One point when the pick is chopped; on a double chop, either team counts.
 *
 * Picks are league events (`GuillotineEventLog`, `next_chop_pick`), so there is no new table; the
 * leaderboard is worked out at read time from the picks and the week each team was chopped. Pure here;
 * the reads and writes are in ./nextChopPickStore.ts.
 */

export type NextChopPick = { pickerRosterId: string; week: number; pickedRosterId: string; at: string }

type NextChopLeaderRow = {
  rosterId: string
  /** Picks that were right. */
  correct: number
  /** Picks whose week has been chopped (right or wrong). */
  settled: number
}

/** The pick that counts for each picker and week: the latest one made. */
export function latestPicks(picks: readonly NextChopPick[]): NextChopPick[] {
  const byKey = new Map<string, NextChopPick>()
  for (const p of picks) {
    const key = `${p.pickerRosterId}:${p.week}`
    const prior = byKey.get(key)
    if (!prior || p.at > prior.at) byKey.set(key, p)
  }
  return [...byKey.values()]
}

/**
 * Most right first; then the fewer picks needed to get there; then roster id, so ties do not reshuffle
 * between loads. A week counts once a team has been chopped in it.
 */
export function nextChopLeaderboard(
  picks: readonly NextChopPick[],
  choppedWeekByRoster: ReadonlyMap<string, number>,
): NextChopLeaderRow[] {
  const choppedInWeek = new Map<number, Set<string>>()
  for (const [rosterId, week] of choppedWeekByRoster) {
    choppedInWeek.set(week, (choppedInWeek.get(week) ?? new Set()).add(rosterId))
  }
  const rows = new Map<string, NextChopLeaderRow>()
  for (const p of latestPicks(picks)) {
    const row = rows.get(p.pickerRosterId) ?? { rosterId: p.pickerRosterId, correct: 0, settled: 0 }
    const fell = choppedInWeek.get(p.week)
    if (fell) {
      row.settled += 1
      if (fell.has(p.pickedRosterId)) row.correct += 1
    }
    rows.set(p.pickerRosterId, row)
  }
  return [...rows.values()].sort((a, b) => b.correct - a.correct || a.settled - b.settled || a.rosterId.localeCompare(b.rosterId))
}

/**
 * The week a pick can be made for: the one after the week being played, from the first chop week to
 * the last. Null when the chops are over.
 *
 * Two-week periods (MLB, ./eliminationPeriods.ts): a pick is for the next PERIOD that has not started,
 * keyed by its last week (the week its chop lands, which is what `choppedInPeriod` records), and it
 * locks when that period's FIRST week starts. A week in the middle of a period never chops, so it is
 * never offered. `periodWeeks` absent or 1 is the one-week rule above, unchanged.
 */
export function openPickWeek(args: { calendarWeek: number; eliminationStartWeek: number; eliminationEndWeek: number | null; periodWeeks?: number }): number | null {
  const n = Math.max(1, args.periodWeeks ?? 1)
  let first = Math.max(args.calendarWeek + 1, args.eliminationStartWeek)
  // Already inside a period that has begun: the next one is the first that has not.
  const offset = (first - args.eliminationStartWeek) % n
  if (offset !== 0) first += n - offset
  const week = first + n - 1
  return args.eliminationEndWeek != null && week > args.eliminationEndWeek ? null : week
}

/** The first week of the period keyed `week` — the week a pick for it locks. */
export function pickLockWeek(week: number, periodWeeks?: number): number {
  return week - Math.max(1, periodWeeks ?? 1) + 1
}

/**
 * The Ghost league (2026-12-02): the season-long table of "Who's next?" picks, on the Chop page under the
 * graveyard for everyone. Same picks, same scoring as `nextChopLeaderboard` (one point a call), plus streaks.
 *
 *  - `rank`: by calls, then fewer settled picks — managers level on both share a rank (1, 2, 2, 4).
 *  - `streak`: chops called in a row up to now; `bestStreak`: the longest run this season.
 *  - A chop week the manager let pass without a pick, once they have started picking, ends a streak — a
 *    streak means calling chop after chop, not two lucky calls a month apart. Weeks before their first pick
 *    never count against them (they were alive, or had just been chopped and could not pick yet).
 *
 * Scored from the chop records (GuillotineRosterState.choppedInPeriod → `choppedWeekByRoster`), never from
 * anything the page holds.
 */
export type GhostLeagueRow = NextChopLeaderRow & { rank: number; streak: number; bestStreak: number }

export function ghostLeagueStandings(
  picks: readonly NextChopPick[],
  choppedWeekByRoster: ReadonlyMap<string, number>,
): GhostLeagueRow[] {
  const choppedInWeek = new Map<number, Set<string>>()
  for (const [rosterId, week] of choppedWeekByRoster) {
    choppedInWeek.set(week, (choppedInWeek.get(week) ?? new Set()).add(rosterId))
  }
  const chopWeeks = [...choppedInWeek.keys()].sort((a, b) => a - b)
  const byPicker = new Map<string, Map<number, string>>()
  for (const p of latestPicks(picks)) {
    const m = byPicker.get(p.pickerRosterId) ?? new Map<number, string>()
    m.set(p.week, p.pickedRosterId)
    byPicker.set(p.pickerRosterId, m)
  }
  const streaks = new Map<string, { streak: number; bestStreak: number }>()
  for (const [picker, weeks] of byPicker) {
    const first = Math.min(...weeks.keys())
    let streak = 0
    let bestStreak = 0
    for (const w of chopWeeks) {
      if (w < first) continue
      const picked = weeks.get(w)
      streak = picked != null && choppedInWeek.get(w)!.has(picked) ? streak + 1 : 0
      bestStreak = Math.max(bestStreak, streak)
    }
    streaks.set(picker, { streak, bestStreak })
  }
  const board = nextChopLeaderboard(picks, choppedWeekByRoster)
  let rank = 0
  return board.map((r, i) => {
    const prev = board[i - 1]
    if (!prev || prev.correct !== r.correct || prev.settled !== r.settled) rank = i + 1
    return { ...r, rank, ...(streaks.get(r.rosterId) ?? { streak: 0, bestStreak: 0 }) }
  })
}
