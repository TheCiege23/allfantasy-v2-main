/**
 * Who an imported Guilly league has chopped, and after which week, read from its weekly scores.
 *
 * A platform does not tell us about most chops: only Sleeper's own Chopped format flags them, and a league the
 * commissioner chops by hand, or an ESPN one, says nothing. The scores do say it, because a chopped team's roster
 * is cleared and it scores 0 from then on.
 *
 * THE RULE: what happened next decides, and the lowest score only speaks for a week with nothing after it.
 *   - A team is out after the last week it scored.
 *   - In the newest finished week everyone still in has just scored, so there the single lowest is out. If that team
 *     already has points in the week being played, it was kept, and nobody is marked yet.
 *   - A tie at the bottom marks nobody: the platform's tiebreak is not on file. The next week settles it.
 *
 * WHY NOT THE LOWEST SCORE EVERY WEEK, which is what this did until 2026-12-24. The platform does not always chop the
 * team our scores call lowest: a stat correction lands after the chop, a commissioner skips a week, a league starts
 * late. That team was then "chopped" here for the rest of the season while it kept playing, and its owner lost their
 * lineup alerts.
 *
 * WEEKS THAT DO NOT COUNT. Once its season is won, Sleeper scores every team again, and now and then chopped teams
 * score in a week mid-season. The field of a Guilly league never grows, so a week with more scorers than an earlier
 * one says nothing about who is out. (It may grow before its first full week: a league that starts late.)
 *
 * THE LAST TWO. A season ends when one of the last two falls, and a commissioner who chops by hand has no reason to
 * clear that team's roster: in all nine finished hand-run leagues on file both kept scoring to week 18. So the first
 * week they are alone decides it. And the last team is never chopped.
 *
 * Pure.
 */
export type ChopScoreRow = { week: number; rosterId: string | number; pointsFor: number }

export type ChopTimeline = {
  /** Chops by week, oldest first. */
  chops: Array<{ week: number; rosterIds: string[] }>
  /** Every team out → the week it was chopped after. */
  out: Map<string, number>
  /** Ties at the bottom that no later week has settled. */
  ties: Array<{ week: number; rosterIds: string[] }>
}

/** The teams with the lowest score of `ids` in one week's scores. */
function lowest(ids: Iterable<string>, points: ReadonlyMap<string, number>): string[] {
  const scored = [...ids].map((id) => ({ id, points: points.get(id) ?? 0 }))
  const low = Math.min(...scored.map((r) => r.points))
  return scored.filter((r) => r.points === low).map((r) => r.id).sort()
}

/** `currentWeek` is the week being played: the weeks before it are finished. */
export function chopTimeline(rows: ReadonlyArray<ChopScoreRow>, currentWeek: number): ChopTimeline {
  const byWeek = new Map<number, Map<string, number>>()
  const field = new Set<string>()
  for (const r of rows) {
    if (r.week > currentWeek) continue
    if (r.week < currentWeek) field.add(String(r.rosterId))
    if (!(r.pointsFor > 0)) continue
    const week = byWeek.get(r.week) ?? new Map<string, number>()
    week.set(String(r.rosterId), r.pointsFor)
    byWeek.set(r.week, week)
  }
  const out = new Map<string, number>()
  const ties: ChopTimeline['ties'] = []
  const done = (): ChopTimeline => {
    const chops = new Map<number, string[]>()
    for (const [id, week] of out) chops.set(week, [...(chops.get(week) ?? []), id])
    return { chops: [...chops].map(([week, rosterIds]) => ({ week, rosterIds: rosterIds.sort() })).sort((a, b) => a.week - b.week), out, ties }
  }

  const played = [...byWeek.keys()].filter((w) => w < currentWeek).sort((a, b) => a - b)
  if (played.length === 0) return done()
  const scorers = (week: number) => byWeek.get(week)!
  const fullest = Math.max(...played.map((w) => scorers(w).size))
  const start = played.find((w) => scorers(w).size === fullest)!
  let smallest = fullest
  const counted = played.filter((w) => {
    if (w < start) return true
    if (scorers(w).size > smallest) return false
    smallest = scorers(w).size
    return true
  })

  // Out after the last week it scored. `alive` is who scored in the newest week that counts.
  const newest = counted[counted.length - 1]!
  const alive = new Set(scorers(newest).keys())
  const lastWeekOf = new Map<string, number>()
  for (const week of counted) for (const id of scorers(week).keys()) lastWeekOf.set(id, week)
  for (const id of field) if (!lastWeekOf.has(id)) out.set(id, played[0]! - 1)
  counted.forEach((week, i) => {
    if (week === newest) return
    const gone = new Set([...lastWeekOf].filter(([, last]) => last === week).map(([id]) => id))
    // Weeks that do not count before the next one that does: these teams went over that whole stretch, lowest first.
    const stretch = played.filter((w) => w >= week && w < counted[i + 1]!)
    for (const w of stretch) {
      if (w === stretch[stretch.length - 1]) for (const id of gone) out.set(id, w)
      else {
        const low = lowest([...gone, ...alive], scorers(w))
        if (low.length === 1 && gone.delete(low[0]!)) out.set(low[0]!, w)
      }
    }
  })

  // Nothing after the newest week says who went, so its lowest score does; and the last two are settled the first
  // week they are alone.
  const lastTwo = alive.size === 2
  const from = lastTwo ? counted.find((w) => scorers(w).size === 2 && [...alive].every((id) => scorers(w).has(id)))! : newest
  const playing = byWeek.get(currentWeek)
  const playingCounts = playing != null && playing.size <= alive.size && [...playing.keys()].every((id) => alive.has(id))
  for (const week of played.filter((w) => w >= from)) {
    if (alive.size <= 1) break
    const points = scorers(week)
    if (![...alive].some((id) => points.has(id))) continue
    const low = lowest(alive, points)
    if (low.length > 1) {
      ties.push({ week, rosterIds: low })
      continue
    }
    const kept = !lastTwo && playingCounts && week === played[played.length - 1] && playing.has(low[0]!)
    if (kept) continue
    alive.delete(low[0]!)
    out.set(low[0]!, week)
  }
  return done()
}
