/**
 * Franchise tag eligibility and application (PROMPT 339). Deterministic only.
 */

import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { isSeasonOverForRenewal } from '@/lib/leagues/renewalPolicy'
import type { FranchiseTagEligibility, SalaryCapConfig } from './types'
import type { Prisma } from '@prisma/client'
import { getEffectiveCap, getTotalCapHitForRoster, refreshContractLedgers } from './CapCalculationService'
import { requireOwnedSalaryContract, ownedContractVersion, ContractMutationRefused,
  contractMutationFailure, type ContractMutationResult } from './ContractMutationGuard'

const TAG_MARKET_SAMPLE_SIZE = 8
const ACTIVE_STATUSES = ['active', 'tagged', 'option_exercised']

export function isFranchiseTagWindowOpen(config: SalaryCapConfig, league?: {
  status?: string | null; lifecycleState?: string | null; settings?: unknown
} | null, now = new Date()): boolean {
  if (!config.franchiseTagEnabled || (config.offseasonPhaseEndsAt && config.offseasonPhaseEndsAt <= now)) return false
  if (config.offseasonPhase === 'tag' || config.offseasonPhase === 'expiration') return true
  if (!league || ['pre_draft', 'setup', 'drafting'].includes(league.status ?? '')) return false
  const settings = league.settings as Record<string, unknown> | null
  return isSeasonOverForRenewal({ status: league.status, lifecycleState: league.lifecycleState,
    dynastySeasonPhase: typeof settings?.dynastySeasonPhase === 'string' ? settings.dynastySeasonPhase : null,
    seasonPhase: typeof settings?.season_phase === 'string' ? settings.season_phase : null })
}

export async function getFranchiseTagEligibility(
  leagueId: string,
  rosterId: string,
  contractId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<FranchiseTagEligibility | null> {
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config || !config.franchiseTagEnabled) return null
  const capYear = config.season ?? new Date().getFullYear()
  const explicitWindow = config.offseasonPhase === 'tag' || config.offseasonPhase === 'expiration'
  const league = explicitWindow ? null : await db.league.findUnique({
    where: { id: leagueId }, select: { status: true, lifecycleState: true, settings: true },
  })
  if (!isFranchiseTagWindowOpen(config, league)) {
    return { eligible: false, tagCost: 0, alreadyUsed: false, reason: 'The offseason tag window is closed' }
  }
  const contract = await db.playerContract.findFirst({
    where: { id: contractId, leagueId, configId: config.configId, rosterId },
  })
  if (!contract) return null
  if (!ACTIVE_STATUSES.includes(contract.status) || contract.yearSigned + contract.yearsTotal - 1 !== capYear) {
    return { eligible: false, tagCost: 0, alreadyUsed: false, reason: 'Only current expiring contracts can be tagged' }
  }
  if (contract.franchiseTagAt || contract.status === 'tagged') {
    return { eligible: false, tagCost: 0, alreadyUsed: true, reason: 'This player has already been tagged on this contract' }
  }
  if (contract.optionExercisedAt && contract.status !== 'option_exercised') {
    return { eligible: false, tagCost: 0, alreadyUsed: false, reason: 'This player\u2019s rookie option already covers next season' }
  }
  const alreadyUsed = await db.salaryCapEventLog.count({
    where: { leagueId, configId: config.configId, eventType: 'franchise_tag',
      AND: [{ metadata: { path: ['rosterId'], equals: rosterId } }, { metadata: { path: ['capYear'], equals: capYear + 1 } }] },
  })
  if (alreadyUsed) {
    return { eligible: false, tagCost: 0, alreadyUsed: true, reason: 'This team has already used its tag for next season' }
  }
  const market = contract.position ? await db.playerContract.findMany({
    where: { leagueId, configId: config.configId, position: contract.position,
      status: { in: ACTIVE_STATUSES }, yearSigned: { lte: capYear } },
    select: { salary: true, yearSigned: true, yearsTotal: true },
    orderBy: { salary: 'desc' },
  }) : []
  const sample = market.filter(c => c.yearSigned + c.yearsTotal > capYear).slice(0, TAG_MARKET_SAMPLE_SIZE)
  const average = sample.reduce((total, row) => total + row.salary, 0) / (sample.length || 1)
  const tagCost = Math.max(Math.round(average), Math.ceil(contract.salary * (1 + config.capGrowthPercent / 100) - 1e-9))
  const tagYear = capYear + 1
  const [charges, ledger] = await Promise.all([
    getTotalCapHitForRoster(config, rosterId, tagYear, db),
    db.salaryCapTeamLedger.findUnique({
      where: { configId_rosterId_capYear: { configId: config.configId, rosterId, capYear: tagYear } },
      select: { rolloverUsed: true },
    }),
  ])
  if (charges.totalCapHit + charges.deadMoneyHit + tagCost > getEffectiveCap(config, tagYear, ledger?.rolloverUsed ?? 0)) {
    return { eligible: false, tagCost, alreadyUsed: false, reason: 'The tag would exceed next season’s cap' }
  }
  return { eligible: true, tagCost, alreadyUsed: false, reason: undefined }
}

export async function applyFranchiseTag(
  leagueId: string,
  contractId: string,
  actorUserId: string,
): Promise<ContractMutationResult> {
  try {
    return await prisma.$transaction(async tx => {
      const { config, contract } = await requireOwnedSalaryContract(tx, leagueId, contractId, actorUserId)
      const elig = await getFranchiseTagEligibility(leagueId, contract.rosterId, contractId, tx)
      if (!elig?.eligible) throw new ContractMutationRefused(elig?.reason ?? 'Not eligible')
      const changed = await tx.playerContract.updateMany({
        where: ownedContractVersion(contract),
        data: { franchiseTagAt: new Date() },
      })
      if (changed.count !== 1) throw new ContractMutationRefused('Contract changed; refresh and try again', 409)
      const capYear = (config.season ?? new Date().getFullYear()) + 1
      await tx.playerContract.create({ data: {
        leagueId, configId: config.configId, rosterId: contract.rosterId, playerId: contract.playerId,
        playerName: contract.playerName, position: contract.position, salary: elig.tagCost,
        yearSigned: capYear, yearsTotal: 1, contractYear: 1, status: 'tagged', source: 'franchise_tag',
        franchiseTagAt: new Date(),
      } })
      await refreshContractLedgers(tx, config, contract.rosterId, capYear, 1)
      await tx.salaryCapEventLog.create({ data: {
        leagueId, configId: config.configId, eventType: 'franchise_tag',
        metadata: { rosterId: contract.rosterId, playerId: contract.playerId, capYear, salary: elig.tagCost },
      } })
      return { ok: true }
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (error) {
    return contractMutationFailure(error)
  }
}
