/**
 * [UPDATED] lib/big-brother/BigBrotherRosterReleaseEngine.ts
 * Release evicted roster's players to waivers per config timing.
 * Archives roster snapshot before clearing for historical record.
 */

import { prisma } from '@/lib/prisma'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { cancelEvictedTeamTrades, releaseEvictedTeamInTransaction } from './releaseEvictedTeam'
import type { WaiverReleaseTiming } from './types'

/**
 * Release an evicted team's players again, for the commissioner's repair button: the same release an eviction makes
 * (./releaseEvictedTeam.ts), so both copies of the roster are cleared and what was removed is archived first.
 */
export async function releaseEvictedRoster(
  leagueId: string,
  rosterId: string,
  options?: { week?: number; cycleId?: string }
): Promise<void> {
  const [config, evictedIn] = await Promise.all([
    prisma.bigBrotherLeagueConfig.findUnique({ where: { leagueId }, select: { id: true } }),
    prisma.bigBrotherCycle.findFirst({ where: { leagueId, evictedRosterId: rosterId }, select: { id: true, week: true } }),
  ])
  if (!config) return
  // Filed under the round that evicted this team, not the one being played now: that is where an undo looks for it.
  const cycleId = evictedIn?.id ?? options?.cycleId ?? ''
  const released = await prisma.$transaction((tx) =>
    releaseEvictedTeamInTransaction(tx, { leagueId, configId: config.id, cycleId, round: evictedIn?.week ?? options?.week ?? 0, rosterId, now: new Date() }),
  )
  await cancelEvictedTeamTrades(leagueId, rosterId, released.redraftRosterId)
}

/**
 * Get waiver release timing for league (for scheduler/caller to act on).
 */
export async function getWaiverReleaseTiming(leagueId: string): Promise<WaiverReleaseTiming> {
  const config = await getBigBrotherConfig(leagueId)
  return config?.waiverReleaseTiming ?? 'next_waiver_run'
}
