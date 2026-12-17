/**
 * Build deterministic context for Salary Cap AI prompts.
 * NO AI HERE — only data from salary-cap engine. PROMPT 341.
 */

import type { LeagueSport } from '@prisma/client'
import { getSalaryCapConfig } from '../SalaryCapLeagueConfig'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { loadPracticeSquads } from '@/lib/salary-cap/CapCalculationService'
import { projectSalaryBook } from '../FutureCapProjectionService'
import { getCurrentUserRosterIdForLeague } from '@/lib/live-draft-engine/auth'
import { prisma } from '@/lib/prisma'

export type SalaryCapAIContextType =
  | 'startup_auction'
  | 'cap_health'
  | 'extension_tag'
  | 'trade_cap'
  | 'bestball'
  | 'offseason_planning'
  | 'orphan_takeover'

export interface SalaryCapAIDeterministicContext {
  leagueId: string
  sport: LeagueSport
  mode: string
  /** Current cap year */
  capYear: number
  /** User's roster id (if any) */
  userRosterId: string | null
  /** Config summary */
  config: {
    startupCap: number
    capGrowthPercent: number
    contractMinYears: number
    contractMaxYears: number
    rookieContractYears: number
    minimumSalary: number
    deadMoneyEnabled: boolean
    rolloverEnabled: boolean
    rolloverMax: number
    extensionsEnabled: boolean
    franchiseTagEnabled: boolean
    startupDraftType: string
    futureDraftType: string
    auctionHoldback: number
    weightedLotteryEnabled: boolean
  }
  /** Ledger for user's roster (current year) */
  ledger: {
    totalCapHit: number
    deadMoneyHit: number
    rolloverUsed: number
    capSpace: number
  } | null
  /** Future cap projection (next 3–5 years) */
  futureProjection: Array<{
    capYear: number
    capCeiling: number
    totalCapHit: number
    deadMoney: number
    projectedSpace: number
    contractCount: number
  }>
  /** Active contracts for user's roster */
  contracts: Array<{
    playerName: string | null
    position: string | null
    salary: number
    yearsTotal: number
    contractYear: number
    yearsRemaining: number
    status: string
    source: string
  }>
  /** Counts */
  expiringCount: number
  extensionCandidatesCount: number
  tagCandidatesCount: number
  deadMoneyTotal: number
  rookieContractCount: number
  /** Recent events (last 10) */
  recentEvents: Array<{ eventType: string; createdAt: Date }>
  /** Lottery result if enabled */
  lottery: { seed: string | null; order: unknown } | null
}

/**
 * Load deterministic context for salary cap AI. Used by AI route to ground prompts.
 */
export async function buildSalaryCapAIContext(args: {
  leagueId: string
  userId: string
  type: SalaryCapAIContextType
}): Promise<SalaryCapAIDeterministicContext | null> {
  const { leagueId, userId } = args
  const config = await getSalaryCapConfig(leagueId)
  if (!config) return null

  const userRosterId = await getCurrentUserRosterIdForLeague(leagueId, userId)
  const capYear = config.season ?? new Date().getFullYear()
  if (!userRosterId || !config.configId) return null
  const where = { leagueId, configId: config.configId, rosterId: userRosterId }

  const contracts = await prisma.playerContract.findMany({
        where: {
          ...where,
          status: { in: ['active', 'tagged', 'option_exercised'] },
        },
        orderBy: { salary: 'desc' },
        select: {
          playerId: true,
          playerName: true,
          position: true,
          salary: true,
          yearsTotal: true,
          yearSigned: true,
          deadMoneyRemaining: true,
          status: true,
          source: true,
        },
      })

  const activeContracts = contracts.filter(c => c.yearSigned <= capYear && c.yearSigned + c.yearsTotal > capYear)
    .map(c => ({ ...c, contractYear: capYear - c.yearSigned + 1 }))
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } })
  if (isImportedPlatform(league?.platform) && !activeContracts.length) return null
  const yearsRemaining = (c: { yearsTotal: number; contractYear: number }) =>
    Math.max(0, c.yearsTotal - c.contractYear)
  const expiringCount = activeContracts.filter((c) => c.contractYear >= c.yearsTotal).length
  let extensionCandidatesCount = 0
  let tagCandidatesCount = 0
  if (config.extensionsEnabled) {
    extensionCandidatesCount = activeContracts.filter((c) => c.contractYear >= c.yearsTotal).length
  }
  if (config.franchiseTagEnabled && userRosterId) {
    const tagged = await prisma.playerContract.count({
      where: { ...where, status: 'tagged', yearSigned: capYear + 1 },
    })
    tagCandidatesCount = tagged > 0 ? 0 : activeContracts.filter((c) => c.contractYear >= c.yearsTotal).length
  }

  const [cuts, credits] = await Promise.all([
    prisma.playerContract.findMany({ where: { ...where, status: 'cut' },
      select: { yearSigned: true, yearsTotal: true, salary: true, status: true, deadMoneyRemaining: true } }),
    prisma.salaryCapTeamLedger.findMany({ where, select: { capYear: true, rolloverUsed: true } }),
  ])
  const squad = (await loadPracticeSquads(config, [userRosterId])).get(userRosterId)
  const futureProjection = projectSalaryBook(config, capYear, [...contracts, ...cuts], credits, squad).slice(0, 5)
  const current = futureProjection[0]
  const deadMoneyTotal = current.deadMoney
  const ledger = { totalCapHit: current.totalCapHit, deadMoneyHit: current.deadMoney,
    rolloverUsed: credits.find(c => c.capYear === capYear)?.rolloverUsed ?? 0, capSpace: current.projectedSpace }

  const recentEvents = await prisma.salaryCapEventLog.findMany({
    where: { leagueId, configId: config.configId },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { eventType: true, createdAt: true },
  })

  let lottery: { seed: string | null; order: unknown } | null = null
  if (config.weightedLotteryEnabled) {
    const row = await prisma.salaryCapLotteryResult.findUnique({
      where: { configId_capYear: { configId: config.configId, capYear } },
      select: { seed: true, order: true },
    })
    if (row) lottery = { seed: row.seed, order: row.order }
  }

  return {
    leagueId,
    sport: config.sport,
    mode: config.mode,
    capYear,
    userRosterId,
    config: {
      startupCap: config.startupCap,
      capGrowthPercent: config.capGrowthPercent,
      contractMinYears: config.contractMinYears,
      contractMaxYears: config.contractMaxYears,
      rookieContractYears: config.rookieContractYears,
      minimumSalary: config.minimumSalary,
      deadMoneyEnabled: config.deadMoneyEnabled,
      rolloverEnabled: config.rolloverEnabled,
      rolloverMax: config.rolloverMax,
      extensionsEnabled: config.extensionsEnabled,
      franchiseTagEnabled: config.franchiseTagEnabled,
      startupDraftType: config.startupDraftType,
      futureDraftType: config.futureDraftType,
      auctionHoldback: config.auctionHoldback,
      weightedLotteryEnabled: config.weightedLotteryEnabled,
    },
    ledger: ledger
      ? {
          totalCapHit: ledger.totalCapHit,
          deadMoneyHit: ledger.deadMoneyHit,
          rolloverUsed: ledger.rolloverUsed,
          capSpace: ledger.capSpace,
        }
      : null,
    futureProjection,
    contracts: activeContracts.map((c) => ({
      playerName: c.playerName,
      position: c.position,
      salary: c.salary,
      yearsTotal: c.yearsTotal,
      contractYear: c.contractYear,
      yearsRemaining: yearsRemaining(c),
      status: c.status,
      source: c.source,
    })),
    expiringCount,
    extensionCandidatesCount,
    tagCandidatesCount,
    deadMoneyTotal,
    rookieContractCount: activeContracts.filter((c) => c.source === 'rookie_draft').length,
    recentEvents: recentEvents.map((e) => ({ eventType: e.eventType, createdAt: e.createdAt })),
    lottery,
  }
}
