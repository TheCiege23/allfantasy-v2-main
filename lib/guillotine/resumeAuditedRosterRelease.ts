import { prisma } from '@/lib/prisma'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { releaseChoppedRosters } from './GuillotineRosterReleaseEngine'
import { releaseNativeChoppedPlayers } from './nativeChopRelease'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { effectiveReleaseTiming, readFreeAgencyFromWeek } from './freeAgencyFromWeek'

/**
 * The league's release timing for a chop in `week`, as the first-time chop records it. This used to be hardcoded
 * 'immediate', so a resumed release logged "free agents now" in a "next waiver run" league. Unreadable = the default.
 */
async function releaseTimingFor(leagueId: string, week: number) {
  try {
    const [config, league] = await Promise.all([
      getGuillotineConfig(leagueId),
      prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    ])
    return effectiveReleaseTiming(config?.rosterReleaseTiming ?? 'next_waiver_run', readFreeAgencyFromWeek(league?.settings), week)
  } catch {
    return 'next_waiver_run' as const
  }
}

/**
 * Resume a release that failed after the chop audit committed. Never select another chop.
 *
 * `seasonId` is the GuillotineSeason id (the audit's own key). The redraft side goes through the same release as a
 * first-time chop (./nativeChopRelease.ts): the chopped team's players are listed BEFORE they are dropped. It used to
 * drop them directly, so a chop finished here had no release list — the home showed no Bid buttons and an undo
 * refused for want of the list. The listing is idempotent per team and week, so a chop already listed is untouched.
 */
export async function resumeAuditedRosterRelease(leagueId: string, seasonId: string, scoringPeriod: number): Promise<void> {
  const audit = await prisma.guillotineElimination.findMany({
    where: { leagueId, seasonId, scoringPeriod }, select: { eliminatedRosterId: true },
  })
  const redraftIds = audit.map(row => row.eliminatedRosterId)
  if (!redraftIds.length) return
  const rosters = await prisma.roster.findMany({
    where: { leagueId, redraftRosterId: { in: redraftIds } }, select: { id: true, playerData: true },
  })
  const pending = rosters.filter(row => getRosterPlayerIds(row.playerData).length > 0).map(row => row.id)
  if (pending.length) await releaseChoppedRosters({ leagueId, rosterIds: pending, releaseTiming: await releaseTimingFor(leagueId, scoringPeriod) })
  await releaseNativeChoppedPlayers({ leagueId, guillotineSeasonId: seasonId, week: scoringPeriod, redraftRosterIds: redraftIds, now: new Date() })
}
