import { competitionStatus, competitionStatusSelect } from '@/lib/league/competitionStatus'
import { readEliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import 'server-only'

import { prisma } from '@/lib/prisma'
import { getLeagueManagerHealth } from '@/lib/commissioner-hub/managerHealth'
import { commissionerActivityRules } from '@/lib/commissioner-hub/activityRules'
import { readActivityWindow, readManagerActivity } from '@/lib/league-history/leagueWarehouseReads'
import { MANAGER_INACTIVE_AFTER_DAYS } from '@/lib/decision-os/behavioral/manager-intelligence'
import type { MemberActivityReads } from './activity'

export async function readMemberActivityInputs(leagueId: string, native: boolean): Promise<MemberActivityReads> {
  const competition = await prisma.league.findUnique({ where: { id: leagueId }, select: competitionStatusSelect }).catch(() => null)
  if (competition && competitionStatus(competition).suppressed) {
    return native ? { native: true, rows: [] } : { native: false, managers: null, window: null, eliminated: null, inactivityExpected: false }
  }
  if (native) {
    const health = await getLeagueManagerHealth(leagueId).catch(() => null)
    return { native: true, rows: health?.rows ?? null }
  }

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: {
    platform: true, status: true, lifecycleState: true, settings: true, leagueType: true, leagueVariant: true,
    isDynasty: true, bestBallMode: true, guillotineMode: true, lockAllMoves: true, bbWaiversEnabled: true, bbFaEnabled: true,
  } }).catch(() => null)
  const rules = league ? commissionerActivityRules(league) : null
  const windowDays = rules?.inactivityDays || MANAGER_INACTIVE_AFTER_DAYS
  const [managers, window, eliminated] = await Promise.all([
    readManagerActivity(leagueId, windowDays).catch(() => null),
    readActivityWindow(leagueId, true).catch(() => null),
    readEliminatedTeams(leagueId).catch(() => null),
  ])
  return {
    native: false,
    managers: eliminated && league ? managers : null,
    window,
    eliminated,
    windowDays,
    inactivityExpected: rules?.inactivityExpected === true && eliminated?.eligibilityKnown !== false,
  }
}
