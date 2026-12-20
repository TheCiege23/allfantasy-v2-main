import { reserveQuote } from '@/lib/salary-cap/pickReserves'
/**
 * GET: Salary Cap league summary for home/dashboard (config, ledger, contracts, projection, events).
 * Returns 404 when league is not a salary cap league. PROMPT 340.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft, getCurrentUserRosterIdForLeague } from '@/lib/live-draft-engine/auth'
import { isSalaryCapLeague, getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { canManageSalaryRoster } from '@/lib/salary-cap/ContractMutationGuard'
import { extensionTerms, CONTRACT_EXTENDED_EVENT } from '@/lib/salary-cap/ExtensionService'
import { isFranchiseTagWindowOpen } from '@/lib/salary-cap/FranchiseTagService'
import { isTenderWindowOpen, pickLabel } from '@/lib/salary-cap/TenderService'
import { projectSalaryBook } from '@/lib/salary-cap/FutureCapProjectionService'
import { loadPracticeSquads } from '@/lib/salary-cap/CapCalculationService'
import { CAP_ADJUSTMENT_SOURCE, DEFAULT_DEAD_MONEY_CURRENT_PERCENT, DEFAULT_PRACTICE_SQUAD_CAP_PERCENT, DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT,
  canTenderContract, isExtensionDeadlinePast, rookieOptionPrice, tenderConfigFields, tenderPrice, tenderRules } from '@/lib/salary-cap/contractTerms'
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

  const scope = { leagueId, configId: config.configId }
  const used = (eventType: string, year: number) => myRosterId ? prisma.salaryCapEventLog.count({
    where: { ...scope, eventType, AND: [
      { metadata: { path: ['rosterId'], equals: myRosterId } },
      { metadata: { path: ['capYear'], equals: year } },
    ] },
  }) : 0
  const extensionsOpen = config.extensionsEnabled && !isExtensionDeadlinePast(config)
  const [rosters, teams, book, credits, canManage, extended, tagged, events, lotteryRow, leagueRow, tenderRows] = await Promise.all([
    prisma.roster.findMany({ where: { leagueId }, orderBy: { id: 'asc' },
      select: { id: true, platformUserId: true, redraftRoster: { select: { teamName: true } } } }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: { platformUserId: true, teamName: true } }),
    prisma.playerContract.findMany({
      where: { ...scope, status: { in: ['active', 'tagged', 'option_exercised', 'cut'] } },
      orderBy: { salary: 'desc' },
      select: {
        id: true, rosterId: true, playerId: true, playerName: true, position: true, salary: true,
        yearsTotal: true, yearSigned: true, franchiseTagAt: true, optionExercisedAt: true, status: true, source: true, deadMoneyRemaining: true, metadata: true,
      },
    }),
    myRosterId ? prisma.salaryCapTeamLedger.findMany({ where: { ...scope, rosterId: myRosterId, capYear: { gte: capYear } },
      select: { capYear: true, rolloverUsed: true } }) : [],
    myRosterId ? canManageSalaryRoster(prisma, leagueId, myRosterId, userId) : false,
    config.extensionsEnabled ? used(CONTRACT_EXTENDED_EVENT, capYear) : 0,
    config.franchiseTagEnabled ? used('franchise_tag', capYear + 1) : 0,
    prisma.salaryCapEventLog.findMany({
      where: scope,
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { eventType: true, createdAt: true },
    }),
    config.weightedLotteryEnabled
      ? prisma.salaryCapLotteryResult.findUnique({
          where: { configId_capYear: { configId: config.configId, capYear } },
          select: { seed: true, order: true },
        })
      : null,
    prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, sport: true, season: true, leagueSize: true, platform: true, status: true, lifecycleState: true, settings: true } }),
    tenderRules(config).enabled ? prisma.salaryCapTender.findMany({
      where: { ...scope, capYear: capYear + 1, status: { in: ['open', 'offered', 'matched', 'moved'] } }, orderBy: [{ createdAt: 'asc' }],
    }) : [],
  ])
  const current = book.filter(c => c.status !== 'cut' && c.yearSigned <= capYear && c.yearSigned + c.yearsTotal > capYear)
  const imported = !isNativePlatform(leagueRow?.platform)
  const names = new Map(teams.filter(t => t.platformUserId).map(t => [t.platformUserId, t.teamName]))
  const row = (c: typeof current[number]) => ({
    id: c.id, playerId: c.playerId, playerName: c.playerName, position: c.position, salary: c.salary,
    yearsTotal: c.yearsTotal, contractYear: capYear - c.yearSigned + 1,
    yearsRemaining: c.yearSigned + c.yearsTotal - capYear - 1, status: c.status, source: c.source,
  })
  // Explicit display fields only. The league book never carries action permissions, owner IDs or event payloads.
  const leagueTeams = rosters.map((roster, index) => ({
    rosterId: roster.id,
    teamName: roster.redraftRoster?.teamName?.trim() || names.get(roster.platformUserId)?.trim() || 'Team ' + (index + 1),
    contracts: current.filter(c => c.rosterId === roster.id).map(row),
  }))
  const contracts = book.filter(c => c.rosterId === myRosterId)
  const activeContracts = current.filter(c => c.rosterId === myRosterId)
  const missing = imported && activeContracts.length === 0
  const squad = myRosterId ? (await loadPracticeSquads(config, [myRosterId])).get(myRosterId) : undefined
  const projection = myRosterId && config.configId && !missing ? projectSalaryBook(config, capYear, contracts, credits, squad) : []
  const first = projection[0]
  const tagWindowOpen = isFranchiseTagWindowOpen(config, leagueRow)
  const tenderWindowOpen = isTenderWindowOpen(config, leagueRow)
  const own = activeContracts.map(c => {
    const display = row(c)
    const final = display.yearsRemaining === 0
    const terms = extensionTerms(config, c.salary)
    const canExtend = final && extensionsOpen && !extended && c.source !== 'extension'
      && (!c.franchiseTagAt || c.status === 'tagged') && (!c.optionExercisedAt || c.status === 'option_exercised') && terms.maxExtensionYears >= Math.max(1, config.contractMinYears - 1)
    return {
      ...display,
      canPreviewTag: canManage && final && tagWindowOpen && !tagged && !c.franchiseTagAt && c.status !== 'tagged'
        && (!c.optionExercisedAt || c.status === 'option_exercised'),
      rookieOptionSalary: canManage ? rookieOptionPrice(config, c, capYear) ?? undefined : undefined,
      tenderSalary: canManage && tenderWindowOpen && canTenderContract(c, capYear) ? tenderPrice(config, c.salary) : undefined,
      practiceSquad: squad?.has(c.playerId) || undefined,
      extension: canManage && canExtend ? terms : undefined,
    }
  })
  const canEditRules = await canCommissionerAct(leagueId, userId, 'league').catch(() => false)
  const teamNames = new Map(leagueTeams.map(t => [t.rosterId, t.teamName]))
  // Charges and credits are public to the league: every one changes what a rival can spend.
  const adjustments = book.filter(c => c.source === CAP_ADJUSTMENT_SOURCE && c.status === 'cut').map(c => {
    const saved = c.metadata as { amount?: number; reason?: string } | null
    return { id: c.id, rosterId: c.rosterId, teamName: teamNames.get(c.rosterId) ?? 'Team', capYear: c.yearSigned,
      amount: Number(saved?.amount ?? 0), reason: String(saved?.reason ?? '') }
  })
  // Offers are public: the whole league can see who is restricted, what was offered and when it is settled.
  const liveTenders = new Map(book.filter(c => c.status === 'tagged').map(c => [c.id, c]))
  const tenders = tenderRows.flatMap(t => {
    const contract = liveTenders.get(t.tenderContractId)
    if (!contract) return []
    const name = (id: string | null) => (id ? teamNames.get(id) ?? 'Team' : null)
    return [{ id: t.id, playerId: t.playerId, playerName: t.playerName, position: t.position, status: t.status, capYear: t.capYear,
      ownerRosterId: contract.rosterId, ownerName: name(contract.rosterId)!, fromName: name(t.rosterId)!, tenderSalary: t.salary, compensationRound: t.compensationRound,
      offerRosterId: t.offerRosterId, offerName: name(t.offerRosterId), offerSalary: t.offerSalary, offerYears: t.offerYears,
      pick: pickLabel(t.offerPickRef), matchDeadline: t.matchDeadline?.toISOString() ?? null }]
  })

  const rookieReserve = myRosterId && first
    ? await reserveQuote(prisma, config, myRosterId).catch(() => 'unavailable' as const) : null
  return NextResponse.json({
    rookieReserve,
    config: {
      mode: config.mode,
      startupCap: config.startupCap,
      retentionAllowance: config.retentionAllowance ?? 0,
      retentionDeadline: config.retentionDeadline?.toISOString() ?? null,
      capGrowthPercent: config.capGrowthPercent,
      contractMinYears: config.contractMinYears,
      contractMaxYears: config.contractMaxYears,
      tagWindowOpen,
      rookieOptionEnabled: config.rookieOptionEnabled,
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
      offseasonPhaseEndsAt: config.offseasonPhaseEndsAt ? config.offseasonPhaseEndsAt.toISOString() : null,
      bidDiscountPercentPerYear: config.bidDiscountPercentPerYear ?? 0,
      practiceSquadCapPercent: config.practiceSquadCapPercent ?? DEFAULT_PRACTICE_SQUAD_CAP_PERCENT,
      deadMoneyCurrentPercent: config.deadMoneyCurrentPercent ?? DEFAULT_DEAD_MONEY_CURRENT_PERCENT,
      practiceSquadDeadPercent: config.practiceSquadDeadPercent ?? DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT,
      holdbackUntilDraftsFinish: config.holdbackUntilDraftsFinish ?? false,
      extensionWindowEndsAt: config.extensionWindowEndsAt ? config.extensionWindowEndsAt.toISOString() : null,
      ...tenderConfigFields(config),
      tenderWindowOpen,
    },
    myRosterId: myRosterId ?? undefined,
    leagueTeams,
    canManageContracts: canManage,
    contractsNote: importedCapContractsNote(leagueRow?.platform, current.length)
      ?? (missing && myRosterId ? 'Your team has no current contracts on file. Ask your commissioner to check the import before planning bids.' : null),
    canImportContracts: imported && canEditRules,
    adjustments,
    tenders,
    canEditRules,
    ledger: first ? {
      rosterId: myRosterId, capYear, totalCapHit: first.totalCapHit, deadMoneyHit: first.deadMoney,
      rolloverUsed: credits.find(c => c.capYear === capYear)?.rolloverUsed ?? 0, capSpace: first.projectedSpace,
    } : null,
    futureProjection: projection.slice(0, 5),
    bidProjection: projection.length > 5 ? projection : undefined,
    contracts: own,
    expiringCount: own.filter(c => c.yearsRemaining === 0).length,
    extensionCandidatesCount: own.filter(c => c.extension).length,
    tagCandidatesCount: own.filter(c => c.canPreviewTag).length,
    optionCandidatesCount: own.filter(c => c.rookieOptionSalary != null).length,
    deadMoneyTotal: first?.deadMoney ?? 0,
    rookieContractCount: activeContracts.filter((c) => c.source === 'rookie_draft').length,
    events: events.map((e) => ({
      eventType: e.eventType,
      createdAt: e.createdAt,
    })),
    league: leagueRow
      ? { name: leagueRow.name, sport: String(leagueRow.sport), season: leagueRow.season, teamCount: leagueRow.leagueSize, capYear }
      : null,
    deadContracts: contracts
      .filter((c) => c.status === 'cut' && c.source !== CAP_ADJUSTMENT_SOURCE && c.deadMoneyRemaining)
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
