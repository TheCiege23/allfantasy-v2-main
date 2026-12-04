/**
 * A season-total best ball week (2026-12-04, best ball audit item B).
 *
 * In a best ball league ranked on points — "most points wins" (`competition: 'cumulative'`) or a tournament —
 * the schedule still pairs teams each week, but the pairing decides nothing: standings are points scored
 * (`seeding_rules: 'points_only'`). The Matchup tab still showed "you vs them" with a win probability, and the
 * week-end push said "Week 4 final — you won". This is what those two say instead: your points, and where they
 * rank in the league that week.
 *
 * The question is asked of the best ball read model, so a redraft league that happens to seed its playoffs on
 * points (its games still count for a record) is not caught. Pure and client-safe.
 */

import { resolveBestBallLeagueState } from './bestBallLeagueState'

type LeagueRow = Parameters<typeof resolveBestBallLeagueState>[0]

/** True for a best ball league ranked on points: weekly pairings decide nothing. */
export function isSeasonTotalBestBall(league: LeagueRow): boolean {
  const competition = resolveBestBallLeagueState(league).competition
  return competition === 'cumulative' || competition === 'tournament'
}

export type WeekScore = { rosterId: string; points: number | null }

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export function ordinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

/**
 * One score per team for the week, from the week's games (a team appears once; a bye still scores). A team
 * listed twice keeps its higher number, so a duplicated row can never push it down the order.
 */
export function weekScoresFromGames(
  games: ReadonlyArray<{ home: { rosterId: string; totalPoints: number | null }; away: { rosterId: string; totalPoints: number | null } | null }>,
): WeekScore[] {
  const best = new Map<string, number | null>()
  const add = (rosterId: string, points: number | null) => {
    const prev = best.get(rosterId)
    if (prev === undefined || (points != null && (prev == null || points > prev))) best.set(rosterId, points)
  }
  for (const g of games) {
    add(g.home.rosterId, g.home.totalPoints)
    if (g.away) add(g.away.rosterId, g.away.totalPoints)
  }
  return [...best].map(([rosterId, points]) => ({ rosterId, points }))
}

/**
 * Where one team's points rank among teams that have a score. Ties share a place (two teams on 140.0 are both
 * 2nd, the next is 4th). Null when that team has no score yet.
 */
export function rankByPoints(scores: readonly WeekScore[], rosterId: string): { rank: number; of: number; points: number } | null {
  const scored = scores.filter((s): s is { rosterId: string; points: number } => s.points != null && Number.isFinite(s.points))
  const mine = scored.find((s) => s.rosterId === rosterId)
  if (!mine) return null
  return { rank: 1 + scored.filter((s) => s.points > mine.points).length, of: scored.length, points: mine.points }
}

const pts = (n: number) => (Math.round(n * 10) / 10).toFixed(1)

/**
 * The week-end push for a season-total league: one per person, their points and their place that week —
 * never "you won" or "you lost". Pure; exported for tests.
 */
export function seasonTotalResultMessages(args: {
  teams: ReadonlyArray<{ ownerId: string; rosterId: string; score: number }>
  people: ReadonlySet<string>
  leagueName: string
  week: number
}): Array<{ userId: string; title: string; body: string }> {
  const scores = args.teams.map((t) => ({ rosterId: t.rosterId, points: t.score }))
  const out: Array<{ userId: string; title: string; body: string }> = []
  const seen = new Set<string>()
  for (const t of args.teams) {
    if (!args.people.has(t.ownerId) || seen.has(t.ownerId)) continue
    const place = rankByPoints(scores, t.rosterId)
    if (!place) continue
    seen.add(t.ownerId)
    const top = place.rank === 1
    const shared = scores.filter((s) => s.points === place.points).length > 1
    out.push({
      userId: t.ownerId,
      title: `Week ${args.week} final — ${top ? (shared ? 'tied for top score' : 'top score') : `${ordinal(place.rank)} of ${place.of}`}`,
      body: `${args.leagueName}: you scored ${pts(place.points)}, ${top ? (shared ? 'tied for the most in the league' : 'the most in the league') : `${ordinal(place.rank)} of ${place.of} teams`} this week.`,
    })
  }
  return out
}
