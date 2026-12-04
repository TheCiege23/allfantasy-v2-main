import { prisma } from '@/lib/prisma'
import { getRecentEvents } from '@/lib/guillotine/GuillotineEventLog'
import { resolveRosterDisplayNames } from '@/lib/guillotine/rosterDisplayNames'
import { readPeriodWeeks } from '@/lib/guillotine/eliminationPeriods'
import { chopsFromEvents } from './guillotineEscape'

/**
 * The shareable chop card (owner's list, 2026-12-02): "Week 7 chop · Team X chopped by 0.4 · 9 teams left".
 *
 * ⚠ ONLY A CHOP THAT HAPPENED, AND ONLY WHAT A MEMBER ALREADY SEES. The chopped teams come from
 * `GuillotineRosterState.choppedInPeriod` (the same source as the Chop page's chop moment,
 * lib/league-specialty/guillotineHome.ts) and the margin from that week's stored `GuillotinePeriodScore` rows —
 * never the live projection. The card carries the league name, the week, the chopped teams' display names (never an
 * email: ./rosterDisplayNames), the margin and the number of teams left. No survivor names, no rosters, no
 * players, no FAAB. The route serving it requires the same access as the Chop page itself
 * (`canAccessLeagueDraft` + a Guilly league), and the IMAGE is what is shared — the URL is auth-gated, so a
 * private league's card is never readable by someone outside it.
 *
 * The margin is the lowest SURVIVING score that week minus the highest CHOPPED score: how close the chop was.
 * Refused (null), rather than guessed, when the commissioner overrode the chop (a chopped team may have outscored
 * a survivor) or when either side has no score on file. In a roto-chop league the scores are roto totals, which
 * is what decided the chop, so the margin is still "by how much".
 *
 * Pure except `loadGuillotineChopCard`.
 */

export type ChopCardView = {
  leagueName: string
  week: number
  /** 'week' or 'period' (a two-week league's chop closes a period; ./eliminationPeriods.ts). */
  unit: 'week' | 'period'
  choppedNames: string[]
  /** Null: no honest margin (override, or a missing score). 0: decided on the tiebreaker. */
  margin: number | null
  teamsLeft: number
}

const round1 = (n: number) => Math.round(n * 10) / 10

export function chopCardView(input: {
  leagueName: string | null
  week: number
  periodWeeks?: number
  choppedRosterIds: readonly string[]
  /** That week's stored scores for every team that played it. */
  scores: ReadonlyArray<{ rosterId: string; periodPoints: number }>
  names: ReadonlyMap<string, string>
  teamsLeft: number
  commissionerOverride?: boolean
}): ChopCardView | null {
  if (input.choppedRosterIds.length === 0) return null
  const chopped = new Set(input.choppedRosterIds)
  const choppedScores = input.scores.filter((s) => chopped.has(s.rosterId) && Number.isFinite(s.periodPoints)).map((s) => s.periodPoints)
  const survivorScores = input.scores.filter((s) => !chopped.has(s.rosterId) && Number.isFinite(s.periodPoints)).map((s) => s.periodPoints)
  let margin: number | null = null
  if (!input.commissionerOverride && choppedScores.length === input.choppedRosterIds.length && survivorScores.length > 0) {
    const m = round1(Math.min(...survivorScores) - Math.max(...choppedScores))
    margin = m >= 0 ? m : null
  }
  return {
    leagueName: input.leagueName?.trim() || 'Guilly League',
    week: input.week,
    unit: (input.periodWeeks ?? 1) > 1 ? 'period' : 'week',
    choppedNames: input.choppedRosterIds.map((id) => input.names.get(id) ?? 'A team'),
    margin,
    teamsLeft: Math.max(0, input.teamsLeft),
  }
}

/** "Chopped by 0.4" / "Chopped on the tiebreaker" / "Chopped". */
export function chopMarginLine(view: Pick<ChopCardView, 'margin'>): string {
  if (view.margin == null) return 'Chopped'
  if (view.margin === 0) return 'Chopped on the tiebreaker'
  return `Chopped by ${view.margin.toFixed(1)}`
}

/** The latest chop (or week `week`'s) as a card, or null when that chop has not happened. Access is the caller's. */
export async function loadGuillotineChopCard(leagueId: string, week?: number | null): Promise<ChopCardView | null> {
  const [league, rosterCount, states] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, settings: true, season: true } }),
    prisma.roster.count({ where: { leagueId } }),
    prisma.guillotineRosterState.findMany({ where: { leagueId, choppedAt: { not: null } }, select: { rosterId: true, choppedInPeriod: true } }),
  ])
  if (!league) return null
  const weeks = [...new Set(states.map((s) => s.choppedInPeriod).filter((w): w is number => w != null))]
  if (weeks.length === 0) return null
  const target = week != null ? week : Math.max(...weeks)
  if (!weeks.includes(target)) return null
  const choppedRosterIds = states.filter((s) => s.choppedInPeriod === target).map((s) => s.rosterId)
  const choppedByThen = states.filter((s) => s.choppedInPeriod != null && s.choppedInPeriod <= target).length
  const [scores, names, events] = await Promise.all([
    prisma.guillotinePeriodScore.findMany({
      where: { leagueId, weekOrPeriod: target, ...(typeof league.season === 'number' ? { season: league.season } : {}) },
      select: { rosterId: true, periodPoints: true },
    }),
    resolveRosterDisplayNames(leagueId, choppedRosterIds),
    getRecentEvents(leagueId, { limit: 50, eventTypes: ['chop'] }).catch(() => []),
  ])
  const override = chopsFromEvents(events).find((c) => c.weekOrPeriod === target)?.commissionerOverride === true
  return chopCardView({
    leagueName: league.name,
    week: target,
    periodWeeks: readPeriodWeeks(league.settings),
    choppedRosterIds,
    scores,
    names,
    teamsLeft: rosterCount - choppedByThen,
    commissionerOverride: override,
  })
}
