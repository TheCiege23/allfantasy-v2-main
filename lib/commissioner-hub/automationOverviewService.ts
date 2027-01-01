import 'server-only'

/** The facts `buildAutomationOverview` (./automationOverview.ts) needs, read for one league. */
import { prisma } from '@/lib/prisma'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/carryDynastyRosters'
import { ownerHasAfCommissionerPlan } from '@/lib/stat-corrections/applyStatCorrections'
import { autopilotEntitled } from '@/lib/inactive-manager/inactiveManagerService'
import { resolveRookieDraftAutoOpen } from '@/lib/dynasty-core/rookieDraftCalendar'
import { readLiveRookieOrderSettings } from '@/lib/rookie-order/liveRookieOrderService'
import { readTankingPenaltyPolicy } from '@/lib/integrity/tankingPenalties'
import { readHoldFlaggedTradesMode } from '@/lib/integrity/holdFlaggedTradesMode'

/** Everything "What runs itself", Chimmy's answers and the presets read about one league's automations. Native leagues only. */
export async function readAutomationFacts(leagueId: string) {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true, platform: true, settings: true, leagueType: true, isDynasty: true, season: true } })
  if (!league) return null
  if (resolveWriteAuthority(league) !== 'NATIVE') return { league, native: false as const }
  const [commissionerPlan, autopilotPlan, integrity] = await Promise.all([
    ownerHasAfCommissionerPlan(league.userId),
    autopilotEntitled(league.userId),
    prisma.leagueIntegritySettings.findUnique({ where: { leagueId }, select: { tankingMonitorEnabled: true } }).catch(() => null),
  ])
  return {
    league,
    native: true as const,
    facts: {
      leagueId,
      settings: league.settings,
      dynasty: isDynastyFamilyLeague(league),
      commissionerPlan,
      autopilotPlan,
      rookieDraftAutoOpen: resolveRookieDraftAutoOpen({ settings: league.settings, commissionerPlan, offseasonStartedAt: new Date() }).autoOpen,
      liveRookieOrderOn: readLiveRookieOrderSettings(league.settings).enabled,
      tankingMonitorOn: Boolean(integrity?.tankingMonitorEnabled),
      tankingPenaltiesOn: readTankingPenaltyPolicy(league.settings).enabled,
      holdFlaggedTradesMode: readHoldFlaggedTradesMode(league.settings),
    },
  }
}
