import 'server-only'

import { loadLeagueManagerRecords } from '@/lib/competitive-edge/managerRecordLoader'
import { resolveLeagueMembership } from '@/lib/league-access'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { matchMockHistoryProfiles, type MockHistoryResponse } from './historyProfile'
import { mockNewsAdjustment } from './mockPlayerNews'
import { readMockRosterDepth } from './mockRosterDepth'

export async function readLeagueMockHistory(leagueId: string, userId: string, includeWeekly = false, now?: Date): Promise<MockHistoryResponse | null> {
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) return null

  const access = await new EntitlementResolver().resolveForUser(userId, 'pro_draft_ai')
  if (!access.hasAccess) return { status: 'locked' }

  const [history, teams] = await Promise.all([
    loadLeagueManagerRecords({ leagueId, userId, includeViewer: true, ...(now ? { now } : {}) }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { externalId: true, platformUserId: true } }),
  ])
  if (!history.available) return { status: 'unavailable' }
  const profiles = matchMockHistoryProfiles(history.data.records, teams, isNativePlatform(history.data.league.platform))
  if (!includeWeekly) return { status: 'ready', leagueId, profiles }
  const platform = history.data.league.platform.toLowerCase()
  const [weekly, playerNews, positions] = await Promise.all([
    import('./weeklyRefresh').then(({ readMockWeeklyRefreshStatus }) =>
      readMockWeeklyRefreshStatus(leagueId, membership.access.isCommissioner)).catch(() => undefined),
    readMockNews(membership.access.leagueSport).catch(() => undefined),
    prisma.league.findUnique({ where: { id: leagueId }, select: { isDynasty: true } })
      .then((league) => league?.isDynasty ? readMockRosterDepth(leagueId, membership.access.leagueSport, platform) : undefined)
      .catch(() => undefined),
  ])
  return {
    status: 'ready', leagueId, profiles,
    ...(weekly ? { weekly } : {}),
    ...(playerNews ? { playerNews } : {}),
    ...(positions ? { dynastyRosterDepth: { keyedBy: isNativePlatform(platform) ? 'manager' : 'team', positions } } : {}),
  }
}

export async function readMockNews(sport: string, now = new Date()) {
  const articles = await prisma.playerNewsRecord.findMany({
    where: { sport: { equals: sport, mode: 'insensitive' }, fantasyRelevant: true,
      publishedAt: { gt: new Date(now.getTime() - 7 * 86_400_000), lte: now } },
    orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], take: 150,
    select: { playerId: true, playerName: true, team: true, headline: true },
  })
  return articles.flatMap(({ headline, ...player }) => {
    const adjustment = mockNewsAdjustment(headline)
    return adjustment === null ? [] : [{ ...player, adjustment }]
  })
}
