import 'server-only'

import { loadLeagueManagerRecords } from '@/lib/competitive-edge/managerRecordLoader'
import { resolveLeagueMembership } from '@/lib/league-access'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { matchMockHistoryProfiles, type MockHistoryResponse } from './historyProfile'

export async function readLeagueMockHistory(leagueId: string, userId: string): Promise<MockHistoryResponse | null> {
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok) return null

  const access = await new EntitlementResolver().resolveForUser(userId, 'pro_draft_ai')
  if (!access.hasAccess) return { status: 'locked' }

  const [history, teams] = await Promise.all([
    loadLeagueManagerRecords({ leagueId, userId, includeViewer: true }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { externalId: true, platformUserId: true } }),
  ])
  if (!history.available) return { status: 'unavailable' }
  const profiles = matchMockHistoryProfiles(history.data.records, teams, isNativePlatform(history.data.league.platform))
  return { status: 'ready', leagueId, profiles }
}
