/**
 * Load and validate Salary Cap league config from DB. Sport-aware defaults (PROMPT 339).
 */

import { prisma } from '@/lib/prisma'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import type { LeagueSport, Prisma } from '@prisma/client'
import {
  SALARY_CAP_VARIANT,
  DEFAULT_STARTUP_CAP,
  DEFAULT_CAP_GROWTH_PERCENT,
  DEFAULT_CONTRACT_MIN_YEARS,
  DEFAULT_CONTRACT_MAX_YEARS,
  DEFAULT_ROOKIE_CONTRACT_YEARS,
  DEFAULT_MINIMUM_SALARY,
  DEFAULT_DEAD_MONEY_PERCENT,
  DEFAULT_ROLLOVER_MAX,
  DEFAULT_AUCTION_HOLDBACK,
  DEFAULT_STARTUP_CAP_BY_SPORT,
  DEFAULT_CAP_GROWTH_BY_SPORT,
  DEFAULT_CONTRACT_MAX_YEARS_BY_SPORT,
  DEFAULT_ROOKIE_CONTRACT_YEARS_BY_SPORT,
  DEFAULT_ROLLOVER_MAX_BY_SPORT,
} from './constants'
import type { SalaryCapConfig, StartupDraftType, FutureDraftType } from './types'

export async function isSalaryCapLeague(leagueId: string): Promise<boolean> {
  const config = await prisma.salaryCapLeagueConfig.findUnique({
    where: { leagueId },
    select: { id: true },
  })
  if (config) return true
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { leagueVariant: true, leagueType: true },
  })
  return league?.leagueVariant === SALARY_CAP_VARIANT || league?.leagueType === SALARY_CAP_VARIANT
}

function toStartupDraftType(s: unknown): StartupDraftType {
  if (s === 'snake' || s === 'offline' || s === 'auto') return 'snake'
  return 'auction'
}

function toFutureDraftType(s: unknown): FutureDraftType {
  if (s === 'auction' || s === 'weighted_lottery') return s
  if (s === 'linear') return 'linear'
  return 'snake'
}

export async function getSalaryCapConfig(
  leagueId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<SalaryCapConfig | null> {
  const league = await db.league.findUnique({
    where: { id: leagueId },
    select: { id: true, sport: true, leagueVariant: true, leagueType: true, settings: true, season: true },
  })
  if (!league) return null
  const sport = normalizeToSupportedSport(league.sport) as LeagueSport
  const settings = (league.settings ?? {}) as Record<string, unknown>
  const declaredStartYear = typeof settings.capStartYear === 'number'
    && Number.isInteger(settings.capStartYear) && settings.capStartYear >= 1900 && settings.capStartYear <= 3000
    ? settings.capStartYear : undefined

  const row = await db.salaryCapLeagueConfig.findUnique({
    where: { leagueId },
  })
  if (row) {
    return {
      leagueId: row.leagueId,
      configId: row.id,
      sport,
      mode: 'dynasty',
      startupCap: row.startupCap,
      capStartYear: declaredStartYear ?? (row.createdAt instanceof Date ? row.createdAt.getUTCFullYear() : undefined),
      season: league.season,
      retentionAllowance: row.retentionAllowance,
      retentionDeadline: row.retentionDeadline,
      capHistory: Array.isArray(settings.capPolicyHistory) ? settings.capPolicyHistory as SalaryCapConfig['capHistory'] : undefined,
      capGrowthPercent: row.capGrowthPercent,
      contractMinYears: row.contractMinYears,
      contractMaxYears: row.contractMaxYears,
      rookieContractYears: row.rookieContractYears,
      minimumSalary: row.minimumSalary,
      deadMoneyEnabled: row.deadMoneyEnabled,
      deadMoneyPercentPerYear: row.deadMoneyPercentPerYear,
      rolloverEnabled: row.rolloverEnabled,
      rolloverMax: row.rolloverMax,
      capFloorEnabled: row.capFloorEnabled,
      capFloorAmount: row.capFloorAmount,
      extensionsEnabled: row.extensionsEnabled,
      franchiseTagEnabled: row.franchiseTagEnabled,
      rookieOptionEnabled: row.rookieOptionEnabled,
      startupDraftType: toStartupDraftType(row.startupDraftType),
      futureDraftType: toFutureDraftType(row.futureDraftType),
      auctionHoldback: row.auctionHoldback,
      weightedLotteryEnabled: row.weightedLotteryEnabled,
      lotteryOddsConfig: row.lotteryOddsConfig ?? undefined,
      compPickEnabled: row.compPickEnabled,
      compPickFormula: row.compPickFormula ?? undefined,
      offseasonPhase: row.offseasonPhase,
      offseasonPhaseEndsAt: row.offseasonPhaseEndsAt,
      bidDiscountPercentPerYear: row.bidDiscountPercentPerYear,
      practiceSquadCapPercent: row.practiceSquadCapPercent,
      deadMoneyCurrentPercent: row.deadMoneyCurrentPercent,
      practiceSquadDeadPercent: row.practiceSquadDeadPercent,
      holdbackUntilDraftsFinish: row.holdbackUntilDraftsFinish,
      extensionWindowEndsAt: row.extensionWindowEndsAt,
      restrictedFreeAgencyEnabled: row.restrictedFreeAgencyEnabled,
      tenderRaisePercent: row.tenderRaisePercent,
      tenderCompensationRound: row.tenderCompensationRound,
      tenderMatchDays: row.tenderMatchDays,
    }
  }

  if (league.leagueVariant !== SALARY_CAP_VARIANT && league.leagueType !== SALARY_CAP_VARIANT) return null

  const startupCap =
    ((settings.startupCap ?? settings.salary_cap_startup_cap) as number) ??
    DEFAULT_STARTUP_CAP_BY_SPORT[sport] ??
    DEFAULT_STARTUP_CAP
  return {
    leagueId: league.id,
    configId: '',
    sport,
    mode: 'dynasty',
    startupCap,
    capStartYear: declaredStartYear,
    season: league.season,
    capGrowthPercent:
      (settings.capGrowthPercent as number) ??
      DEFAULT_CAP_GROWTH_BY_SPORT[sport] ??
      DEFAULT_CAP_GROWTH_PERCENT,
    contractMinYears: (settings.contractMinYears as number) ?? DEFAULT_CONTRACT_MIN_YEARS,
    contractMaxYears:
      (settings.contractMaxYears as number) ??
      DEFAULT_CONTRACT_MAX_YEARS_BY_SPORT[sport] ??
      DEFAULT_CONTRACT_MAX_YEARS,
    rookieContractYears:
      (settings.rookieContractYears as number) ??
      DEFAULT_ROOKIE_CONTRACT_YEARS_BY_SPORT[sport] ??
      DEFAULT_ROOKIE_CONTRACT_YEARS,
    minimumSalary: (settings.minimumSalary as number) ?? DEFAULT_MINIMUM_SALARY,
    deadMoneyEnabled: (settings.deadMoneyEnabled as boolean) ?? true,
    deadMoneyPercentPerYear: (settings.deadMoneyPercentPerYear as number) ?? DEFAULT_DEAD_MONEY_PERCENT,
    rolloverEnabled: (settings.rolloverEnabled as boolean) ?? true,
    rolloverMax:
      (settings.rolloverMax as number) ??
      DEFAULT_ROLLOVER_MAX_BY_SPORT[sport] ??
      DEFAULT_ROLLOVER_MAX,
    capFloorEnabled: (settings.capFloorEnabled as boolean) ?? false,
    capFloorAmount: (settings.capFloorAmount as number) ?? null,
    extensionsEnabled: (settings.extensionsEnabled as boolean) ?? true,
    franchiseTagEnabled: (settings.franchiseTagEnabled as boolean) ?? false,
    rookieOptionEnabled: (settings.rookieOptionEnabled as boolean) ?? false,
    startupDraftType: toStartupDraftType(settings.startupDraftType ?? 'auction'),
    futureDraftType: toFutureDraftType(settings.futureDraftType ?? 'linear'),
    auctionHoldback: (settings.auctionHoldback as number) ?? DEFAULT_AUCTION_HOLDBACK,
    weightedLotteryEnabled: (settings.weightedLotteryEnabled as boolean) ?? false,
    lotteryOddsConfig: (settings.lotteryOddsConfig as object) ?? undefined,
    compPickEnabled: (settings.compPickEnabled as boolean) ?? false,
    compPickFormula: (settings.compPickFormula as object) ?? undefined,
    offseasonPhase: null,
    offseasonPhaseEndsAt: null,
  }
}

const CONTRACT_RULE_COLUMNS = ['retentionAllowance', 'retentionDeadline', 'bidDiscountPercentPerYear', 'practiceSquadCapPercent', 'deadMoneyCurrentPercent',
  'practiceSquadDeadPercent', 'holdbackUntilDraftsFinish', 'extensionWindowEndsAt',
  'restrictedFreeAgencyEnabled', 'tenderRaisePercent', 'tenderCompensationRound', 'tenderMatchDays'] as const

/** Only the optional contract rules the caller named; the database defaults cover the rest. */
function contractRuleColumns(input: Record<string, unknown>) {
  return Object.fromEntries(CONTRACT_RULE_COLUMNS.filter(key => input[key] !== undefined).map(key => [key, input[key]]))
}

export async function upsertSalaryCapConfig(
  leagueId: string,
  input: Partial<{
    mode: string
    startupCap: number
    retentionAllowance: number
    retentionDeadline: Date | null
    capGrowthPercent: number
    contractMinYears: number
    contractMaxYears: number
    rookieContractYears: number
    minimumSalary: number
    deadMoneyEnabled: boolean
    deadMoneyPercentPerYear: number
    rolloverEnabled: boolean
    rolloverMax: number
    capFloorEnabled: boolean
    capFloorAmount: number | null
    extensionsEnabled: boolean
    franchiseTagEnabled: boolean
    rookieOptionEnabled: boolean
    startupDraftType: string
    futureDraftType: string
    auctionHoldback: number
    weightedLotteryEnabled: boolean
    lotteryOddsConfig: object
    compPickEnabled: boolean
    compPickFormula: object
    offseasonPhase: string | null
    offseasonPhaseEndsAt: Date | null
    bidDiscountPercentPerYear: number
    practiceSquadCapPercent: number
    deadMoneyCurrentPercent: number
    practiceSquadDeadPercent: number
    holdbackUntilDraftsFinish: boolean
    extensionWindowEndsAt: Date | null
    restrictedFreeAgencyEnabled: boolean
    tenderRaisePercent: number
    tenderCompensationRound: number
    tenderMatchDays: number
  }>,
  db: import('@prisma/client').Prisma.TransactionClient = prisma,
): Promise<SalaryCapConfig | null> {
  const league = await db.league.findUnique({
    where: { id: leagueId },
    select: { sport: true },
  })
  if (!league) return null
  const sport = normalizeToSupportedSport(league.sport) as LeagueSport

  const defaults = {
    startupCap: DEFAULT_STARTUP_CAP_BY_SPORT[sport] ?? DEFAULT_STARTUP_CAP,
    capGrowthPercent: DEFAULT_CAP_GROWTH_BY_SPORT[sport] ?? DEFAULT_CAP_GROWTH_PERCENT,
    contractMaxYears: DEFAULT_CONTRACT_MAX_YEARS_BY_SPORT[sport] ?? DEFAULT_CONTRACT_MAX_YEARS,
    rookieContractYears: DEFAULT_ROOKIE_CONTRACT_YEARS_BY_SPORT[sport] ?? DEFAULT_ROOKIE_CONTRACT_YEARS,
    rolloverMax: DEFAULT_ROLLOVER_MAX_BY_SPORT[sport] ?? DEFAULT_ROLLOVER_MAX,
  }

  await db.salaryCapLeagueConfig.upsert({
    where: { leagueId },
    create: {
      leagueId,
      mode: 'dynasty',
      startupCap: input.startupCap ?? defaults.startupCap,
      capGrowthPercent: input.capGrowthPercent ?? defaults.capGrowthPercent,
      contractMinYears: input.contractMinYears ?? DEFAULT_CONTRACT_MIN_YEARS,
      contractMaxYears: input.contractMaxYears ?? defaults.contractMaxYears,
      rookieContractYears: input.rookieContractYears ?? defaults.rookieContractYears,
      minimumSalary: input.minimumSalary ?? DEFAULT_MINIMUM_SALARY,
      deadMoneyEnabled: input.deadMoneyEnabled ?? true,
      deadMoneyPercentPerYear: input.deadMoneyPercentPerYear ?? DEFAULT_DEAD_MONEY_PERCENT,
      rolloverEnabled: input.rolloverEnabled ?? true,
      rolloverMax: input.rolloverMax ?? defaults.rolloverMax,
      capFloorEnabled: input.capFloorEnabled ?? false,
      capFloorAmount: input.capFloorAmount ?? null,
      extensionsEnabled: input.extensionsEnabled ?? true,
      franchiseTagEnabled: input.franchiseTagEnabled ?? false,
      rookieOptionEnabled: input.rookieOptionEnabled ?? false,
      startupDraftType: input.startupDraftType ?? 'auction',
      futureDraftType: input.futureDraftType ?? 'linear',
      auctionHoldback: input.auctionHoldback ?? DEFAULT_AUCTION_HOLDBACK,
      weightedLotteryEnabled: input.weightedLotteryEnabled ?? false,
      lotteryOddsConfig: (input.lotteryOddsConfig ?? undefined) as object | undefined,
      compPickEnabled: input.compPickEnabled ?? false,
      compPickFormula: (input.compPickFormula ?? undefined) as object | undefined,
      offseasonPhase: input.offseasonPhase ?? null,
      offseasonPhaseEndsAt: input.offseasonPhaseEndsAt ?? null,
      ...contractRuleColumns(input),
    },
    update: {
      ...(input.mode != null && { mode: 'dynasty' }),
      ...(input.startupCap != null && { startupCap: input.startupCap }),
      ...(input.capGrowthPercent != null && { capGrowthPercent: input.capGrowthPercent }),
      ...(input.contractMinYears != null && { contractMinYears: input.contractMinYears }),
      ...(input.contractMaxYears != null && { contractMaxYears: input.contractMaxYears }),
      ...(input.rookieContractYears != null && { rookieContractYears: input.rookieContractYears }),
      ...(input.minimumSalary != null && { minimumSalary: input.minimumSalary }),
      ...(input.deadMoneyEnabled != null && { deadMoneyEnabled: input.deadMoneyEnabled }),
      ...(input.deadMoneyPercentPerYear != null && { deadMoneyPercentPerYear: input.deadMoneyPercentPerYear }),
      ...(input.rolloverEnabled != null && { rolloverEnabled: input.rolloverEnabled }),
      ...(input.rolloverMax != null && { rolloverMax: input.rolloverMax }),
      ...(input.capFloorEnabled != null && { capFloorEnabled: input.capFloorEnabled }),
      ...(input.capFloorAmount !== undefined && { capFloorAmount: input.capFloorAmount }),
      ...(input.extensionsEnabled != null && { extensionsEnabled: input.extensionsEnabled }),
      ...(input.franchiseTagEnabled != null && { franchiseTagEnabled: input.franchiseTagEnabled }),
      ...(input.rookieOptionEnabled != null && { rookieOptionEnabled: input.rookieOptionEnabled }),
      ...(input.startupDraftType != null && { startupDraftType: input.startupDraftType }),
      ...(input.futureDraftType != null && { futureDraftType: input.futureDraftType }),
      ...(input.auctionHoldback != null && { auctionHoldback: input.auctionHoldback }),
      ...(input.weightedLotteryEnabled != null && { weightedLotteryEnabled: input.weightedLotteryEnabled }),
      ...(input.lotteryOddsConfig !== undefined && { lotteryOddsConfig: input.lotteryOddsConfig as object }),
      ...(input.compPickEnabled != null && { compPickEnabled: input.compPickEnabled }),
      ...(input.compPickFormula !== undefined && { compPickFormula: input.compPickFormula as object }),
      ...(input.offseasonPhase !== undefined && { offseasonPhase: input.offseasonPhase }),
      ...(input.offseasonPhaseEndsAt !== undefined && { offseasonPhaseEndsAt: input.offseasonPhaseEndsAt }),
      ...contractRuleColumns(input),
    },
  })
  if (input.futureDraftType || input.weightedLotteryEnabled != null) {
    const lottery = input.futureDraftType === 'weighted_lottery' ? true : input.weightedLotteryEnabled
    const rules = {
      ...(input.futureDraftType && { rookieDraftType: input.futureDraftType === 'weighted_lottery' ? 'snake' : input.futureDraftType }),
      ...(lottery != null && { rookiePickOrderMethod: lottery ? 'weighted_lottery' : 'reverse_standings' }),
    }
    await db.dynastyLeagueConfig.upsert({ where: { leagueId }, create: { leagueId, ...rules }, update: rules })
  }
  return getSalaryCapConfig(leagueId, db)
}
