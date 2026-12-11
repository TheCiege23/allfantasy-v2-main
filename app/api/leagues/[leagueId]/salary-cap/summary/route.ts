import { extensionTerms, countTeamExtensions } from '@/lib/salary-cap/ExtensionService'
import { resolveRostersForTeams } from '@/lib/leagues/rosterTeamIdentity'
/**
 * GET: Salary Cap league summary for home/dashboard (config, ledger, contracts, projection, events).
 * Returns 404 when league is not a salary cap league. PROMPT 340.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft, getCurrentUserRosterIdForLeague } from '@/lib/live-draft-engine/auth'
import { isSalaryCapLeague, getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { getOrCreateLedger } from '@/lib/salary-cap/CapCalculationService'
import { isFranchiseTagWindowOpen } from '@/lib/salary-cap/FranchiseTagService'
import { getFutureCapProjection } from '@/lib/salary-cap/FutureCapProjectionService'
import { prisma } from '@/lib/prisma'

import { importedCapContractsNote } from '@/lib/salary-cap/importedContractsNote'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const isCap = await isSalaryCapLeague(leagueId)
  if (!isCap) return NextResponse.json({ error: 'Not a salary cap league' }, { status: 404 })

  const config = await getSalaryCapConfig(leagueId)
  if (!config) return NextResponse.json({ error: 'Config not found' }, { status: 500 })

  const myRosterId = await getCurrentUserRosterIdForLeague(leagueId, userId)
  const capYear = config.season ?? new Date().getFullYear()

  const [ledger, futureProjection, contracts, events, lotteryRow, leagueRow] = await Promise.all([
    myRosterId ? getOrCreateLedger(config, myRosterId, capYear) : null,
    myRosterId ? getFutureCapProjection(leagueId, myRosterId, [capYear, capYear + 1, capYear + 2, capYear + 3, capYear + 4]) : [],
    config.configId
      ? prisma.playerContract.findMany({
          where: { leagueId, configId: config.configId },
          orderBy: { salary: 'desc' },
          select: {
            id: true,
            rosterId: true,
            playerId: true,
            playerName: true,
            position: true,
            salary: true,
            yearsTotal: true,
            yearSigned: true,
            contractYear: true,
            franchiseTagAt: true,
            status: true,
            source: true,
            deadMoneyRemaining: true,
          },
        })
      : [],
    prisma.salaryCapEventLog.findMany({
      where: { leagueId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { eventType: true, metadata: true, createdAt: true },
    }),
    config.weightedLotteryEnabled
      ? prisma.salaryCapLotteryResult.findUnique({
          where: { configId_capYear: { configId: config.configId, capYear } },
          select: { seed: true, order: true },
        })
      : null,
    prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, sport: true, season: true, leagueSize: true, platform: true, status: true, lifecycleState: true, settings: true } }),
  ])
  // League-wide, not this manager's: an import with contracts entered for other teams is not "none on file".
  const contractsOnFile = await prisma.playerContract.count({ where: { configId: config.configId } }).catch(() => 0)

  const [canEditRules, rosters, teams] = await Promise.all([
    canCommissionerAct(leagueId, userId, 'league'),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, playerData: true } }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { id: true, externalId: true, teamName: true, platformUserId: true, claimedByUserId: true } }),
  ])
  const rosterByTeam = resolveRostersForTeams(teams, rosters, t => [t.platformUserId, t.claimedByUserId, t.externalId])
  const names = new Map(teams.map(team => [rosterByTeam.get(team.externalId)?.id, team.teamName]))
  const activeLeagueContracts = contracts.filter(
    (c) => ['active', 'tagged', 'option_exercised'].includes(c.status) &&
      c.yearSigned <= capYear && c.yearSigned + c.yearsTotal > capYear
  )
  const activeContracts = activeLeagueContracts.filter(c => c.rosterId === myRosterId)
  const expiringCount = activeContracts.filter(
    (c) => c.yearSigned + c.yearsTotal === capYear + 1
  ).length
  let extensionCandidatesCount = 0
  let tagCandidatesCount = 0
  const extensionAvailable = Boolean(myRosterId && config.extensionsEnabled && config.contractMaxYears > 1 &&
    !await countTeamExtensions(prisma, leagueId, config.configId, myRosterId, capYear))
  const canExtend = (c: typeof activeContracts[number]) => extensionAvailable && c.yearSigned + c.yearsTotal === capYear + 1 &&
    c.source !== 'extension' && (!c.franchiseTagAt || c.status === 'tagged')
  extensionCandidatesCount = activeContracts.filter(canExtend).length
  if (config.franchiseTagEnabled) {
    tagCandidatesCount = activeContracts.filter(c => c.yearSigned + c.yearsTotal === capYear + 1 && !c.franchiseTagAt && c.status !== 'tagged').length
  }
  const deadMoneyTotal = contracts
    .filter((c) => c.rosterId === myRosterId && c.status === 'cut' && c.deadMoneyRemaining)
    .reduce((sum, c) => {
      const dm = c.deadMoneyRemaining as Record<string, number> | null
      if (dm && typeof dm[String(capYear)] === 'number') return sum + dm[String(capYear)]
      return sum
    }, 0)

  // The commissioner of an imported league may upload its contract sheet (see contracts/import).
  const canImportContracts =
    !isNativePlatform(leagueRow?.platform) && canEditRules

  return NextResponse.json({
    config: {
      mode: config.mode,
      startupCap: config.startupCap,
      capGrowthPercent: config.capGrowthPercent,
      contractMinYears: config.contractMinYears,
      contractMaxYears: config.contractMaxYears,
      rookieContractYears: config.rookieContractYears,
      minimumSalary: config.minimumSalary,
      deadMoneyEnabled: config.deadMoneyEnabled,
      deadMoneyPercentPerYear: config.deadMoneyPercentPerYear,
      rolloverEnabled: config.rolloverEnabled,
      rolloverMax: config.rolloverMax,
      capFloorEnabled: config.capFloorEnabled,
      capFloorAmount: config.capFloorAmount,
      extensionsEnabled: config.extensionsEnabled,
      franchiseTagEnabled: config.franchiseTagEnabled,
      startupDraftType: config.startupDraftType,
      futureDraftType: config.futureDraftType,
      auctionHoldback: config.auctionHoldback,
      weightedLotteryEnabled: config.weightedLotteryEnabled,
      offseasonPhase: config.offseasonPhase,
    },
    myRosterId: myRosterId ?? undefined,
    contractsNote: importedCapContractsNote(leagueRow?.platform, contractsOnFile),
    canImportContracts,
    canEditRules,
    leagueContracts: activeLeagueContracts.map(c => ({
      id: c.id, rosterId: c.rosterId, team: names.get(c.rosterId) || 'Team ' + (rosters.findIndex(r => r.id === c.rosterId) + 1),
      playerName: c.playerName || c.playerId, position: c.position, salary: c.salary, lastSeason: c.yearSigned + c.yearsTotal - 1,
    })),
    ledger: ledger
      ? {
          rosterId: ledger.rosterId,
          capYear: ledger.capYear,
          totalCapHit: ledger.totalCapHit,
          deadMoneyHit: ledger.deadMoneyHit,
          rolloverUsed: ledger.rolloverUsed,
          capSpace: ledger.capSpace,
        }
      : null,
    futureProjection,
    contracts: activeContracts.map((c) => ({
      id: c.id,
      playerId: c.playerId,
      playerName: c.playerName,
      position: c.position,
      salary: c.salary,
      yearsTotal: c.yearsTotal,
      contractYear: c.contractYear,
      yearsRemaining: c.yearSigned + c.yearsTotal - capYear - 1,
      extension: canExtend(c) ? extensionTerms(config, c.salary) : undefined,
      canPreviewTag: isFranchiseTagWindowOpen(config, leagueRow) &&
        !c.franchiseTagAt && c.status !== 'tagged' && c.yearSigned + c.yearsTotal === capYear + 1,
      status: c.status,
      source: c.source,
    })),
    expiringCount,
    extensionCandidatesCount,
    tagCandidatesCount,
    deadMoneyTotal,
    rookieContractCount: activeContracts.filter((c) => c.source === 'rookie_draft').length,
    events: events.map((e) => ({
      eventType: e.eventType,
      metadata: e.metadata,
      createdAt: e.createdAt,
    })),
    league: leagueRow
      ? { name: leagueRow.name, sport: String(leagueRow.sport), season: leagueRow.season, teamCount: leagueRow.leagueSize, capYear }
      : null,
    deadContracts: contracts
      .filter((c) => c.rosterId === myRosterId && c.status === 'cut' && c.deadMoneyRemaining)
      .map((c) => {
        const dm = c.deadMoneyRemaining as Record<string, number> | null
        return { id: c.id, playerName: c.playerName, position: c.position, deadThisYear: dm && typeof dm[String(capYear)] === 'number' ? dm[String(capYear)] : 0 }
      })
      .filter((c) => c.deadThisYear > 0),
    lottery: lotteryRow
      ? { seed: lotteryRow.seed, order: lotteryRow.order }
      : null,
  })
}
