import 'server-only'

/**
 * The Chop page's Redemption card: who is in line to come back (./redemption.ts), and once the re-entry draft has
 * run (./reentryDraftRun.ts) who came back and the draft room's link. Reads only.
 * Never throws: null when redemption is off, the league is missing, or a read fails.
 */
import { prisma } from '@/lib/prisma'
import { resolveRosterDisplayNames } from './rosterDisplayNames'
import { describeRedemption, planRedemption, readRedemption } from './redemption'
import { reentryRunForSeason, type ReentryRunStatus } from './reentryDraft'
import { reentrySeasonRef, resolveGuillySeasonScope } from './guillySeasonScope'
import { loadPickemSeasonPoints } from './nextChopPickStore'

export type ReentryView = {
  status: ReentryRunStatus
  /** The teams that came back, best total first. */
  returned: Array<{ rosterId: string; name: string; isMe: boolean }>
  draftId: string | null
  /** The draft row's own status; null when no draft row was opened. */
  draftStatus: 'pending' | 'configuring' | 'in_progress' | 'completed' | 'cancelled' | null
  href: string | null
}

export type RedemptionView = {
  week: number
  lookbackWeeks: number
  rule: string
  /** The team that would return on today's chops; null until a team has been chopped before the redemption week. */
  returning: { rosterId: string; name: string; total: number; weeksCounted: number; choppedInPeriod: number; isMe: boolean } | null
  /** The eligible chopped teams, best first (the top five). */
  standings: Array<{ rosterId: string; name: string; total: number; weeksCounted: number; choppedInPeriod: number; isMe: boolean }>
  /** How many teams come back. */
  returningTeams: number
  /** The re-entry draft, once it has run for this redemption week. */
  reentry: ReentryView | null
}

export async function loadRedemptionView(leagueId: string, viewerRosterId: string | null): Promise<RedemptionView | null> {
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, season: true } })
    if (!league) return null
    const redemption = readRedemption(league.settings)
    if (!redemption.enabled) return null
    // 2026-12-15: this season's run only. Last season's record used to show last season's comeback as this one's.
    const scope = await resolveGuillySeasonScope(leagueId)
    const run = reentryRunForSeason(league.settings, reentrySeasonRef(scope))
    if (run && run.week === redemption.week) {
      const names = run.rosterIds.length ? await resolveRosterDisplayNames(leagueId, run.rosterIds) : new Map<string, string>()
      const draft = run.draftId ? await prisma.dispersalDraft.findUnique({ where: { id: run.draftId }, select: { status: true } }) : null
      return {
        week: redemption.week!,
        lookbackWeeks: redemption.lookbackWeeks,
        rule: describeRedemption(redemption),
        returning: null,
        standings: [],
        returningTeams: redemption.returningTeams,
        reentry: {
          status: run.status,
          returned: run.rosterIds.map((id) => ({ rosterId: id, name: names.get(id) ?? 'A team', isMe: id === viewerRosterId })),
          draftId: run.draftId,
          draftStatus: (draft?.status as ReentryView['draftStatus']) ?? null,
          href: run.draftId ? `/league/${leagueId}/dispersal-draft/${run.draftId}` : null,
        },
      }
    }
    // In line to return: this season's chopped teams. A renewed league that has not drafted still holds last season's
    // chopped rows (they are cleared when the new Guilly season is created), and nobody is in line in it yet.
    const chopped = scope?.notStarted
      ? []
      : await prisma.guillotineRosterState.findMany({
          where: { leagueId, choppedAt: scope?.since ? { not: null, gte: scope.since } : { not: null } },
          select: { rosterId: true, choppedInPeriod: true },
        })
    const ids = chopped.map((c) => c.rosterId)
    const scores = ids.length
      ? await prisma.guillotinePeriodScore.findMany({
          where: { leagueId, rosterId: { in: ids }, ...(typeof league.season === 'number' ? { OR: [{ season: league.season }, { season: null }] } : {}) },
          select: { rosterId: true, weekOrPeriod: true, periodPoints: true },
        })
      : []
    // Pick'em season points: the first tie-break after total (./redemption.ts). Never throws; empty = no tie-break.
    const pickemPoints = ids.length ? await loadPickemSeasonPoints(leagueId, typeof league.season === 'number' ? league.season : null) : new Map<string, number>()
    const plan = planRedemption({ redemption, chopped, scores: scores.map((s) => ({ rosterId: s.rosterId, week: s.weekOrPeriod, points: s.periodPoints })), pickemPoints })
    if (!plan) return null
    const top = plan.standings.slice(0, 5)
    const names = top.length ? await resolveRosterDisplayNames(leagueId, top.map((c) => c.rosterId)) : new Map<string, string>()
    const named = top.map((c) => ({ ...c, name: names.get(c.rosterId) ?? 'A team', isMe: c.rosterId === viewerRosterId }))
    return { week: plan.week, lookbackWeeks: plan.lookbackWeeks, rule: describeRedemption(redemption), returning: named[0] ?? null, standings: named, returningTeams: redemption.returningTeams, reentry: null }
  } catch {
    return null
  }
}
