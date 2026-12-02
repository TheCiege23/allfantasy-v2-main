import 'server-only'

/**
 * The Chop page's Redemption card: who is in line to come back (./redemption.ts). Reads only; never restores.
 * Never throws: null when redemption is off, the league is missing, or a read fails.
 */
import { prisma } from '@/lib/prisma'
import { resolveRosterDisplayNames } from './rosterDisplayNames'
import { describeRedemption, planRedemption, readRedemption } from './redemption'

export type RedemptionView = {
  week: number
  lookbackWeeks: number
  rule: string
  /** The team that would return on today's chops; null until a team has been chopped before the redemption week. */
  returning: { rosterId: string; name: string; total: number; weeksCounted: number; choppedInPeriod: number; isMe: boolean } | null
  /** The eligible chopped teams, best first (the top five). */
  standings: Array<{ rosterId: string; name: string; total: number; weeksCounted: number; choppedInPeriod: number; isMe: boolean }>
}

export async function loadRedemptionView(leagueId: string, viewerRosterId: string | null): Promise<RedemptionView | null> {
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, season: true } })
    if (!league) return null
    const redemption = readRedemption(league.settings)
    if (!redemption.enabled) return null
    const chopped = await prisma.guillotineRosterState.findMany({ where: { leagueId, choppedAt: { not: null } }, select: { rosterId: true, choppedInPeriod: true } })
    const ids = chopped.map((c) => c.rosterId)
    const scores = ids.length
      ? await prisma.guillotinePeriodScore.findMany({
          where: { leagueId, rosterId: { in: ids }, ...(typeof league.season === 'number' ? { OR: [{ season: league.season }, { season: null }] } : {}) },
          select: { rosterId: true, weekOrPeriod: true, periodPoints: true },
        })
      : []
    const plan = planRedemption({ redemption, chopped, scores: scores.map((s) => ({ rosterId: s.rosterId, week: s.weekOrPeriod, points: s.periodPoints })) })
    if (!plan) return null
    const top = plan.standings.slice(0, 5)
    const names = top.length ? await resolveRosterDisplayNames(leagueId, top.map((c) => c.rosterId)) : new Map<string, string>()
    const named = top.map((c) => ({ ...c, name: names.get(c.rosterId) ?? 'A team', isMe: c.rosterId === viewerRosterId }))
    return { week: plan.week, lookbackWeeks: plan.lookbackWeeks, rule: describeRedemption(redemption), returning: named[0] ?? null, standings: named }
  } catch {
    return null
  }
}
