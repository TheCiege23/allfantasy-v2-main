/**
 * Extension eligibility and pricing (PROMPT 339). Deterministic only.
 *
 * Rules (2026-12 audit): a contract in its final season may be extended by 1-3 seasons (never past the league's
 * longest contract), one extension per team per season, and only if the team stays under the cap in every season
 * the new contract covers. The new contract covers the current season plus the added seasons.
 */

import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import type { ExtensionEligibility } from './types'
import { contractCharge, getEffectiveCap, getTotalCapHitForRoster, loadPracticeSquads, refreshContractLedgers } from './CapCalculationService'
import { isExtensionDeadlinePast } from './contractTerms'
import type { Prisma } from '@prisma/client'
import { requireOwnedSalaryContract, ownedContractVersion, ContractMutationRefused,
  contractMutationFailure, type ContractMutationResult } from './ContractMutationGuard'

const DEFAULT_EXTENSION_LIMIT = 3
export const EXTENSIONS_PER_TEAM_PER_SEASON = 1
export const CONTRACT_EXTENDED_EVENT = 'contract_extended'

export function extensionTerms(config: { minimumSalary: number; capGrowthPercent: number; contractMaxYears: number }, salary: number) {
  return {
    extensionPrice: Math.ceil(Math.max(10, config.minimumSalary ?? 0, salary * (1 + config.capGrowthPercent / 100) - 1e-9)),
    maxExtensionYears: Math.max(0, Math.min(DEFAULT_EXTENSION_LIMIT, config.contractMaxYears - 1)),
  }
}

/** Check if a contract is extension-eligible and compute extension price. */
export async function getExtensionEligibility(
  leagueId: string,
  contractId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<ExtensionEligibility | null> {
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config || !config.extensionsEnabled) return null
  const contract = await db.playerContract.findFirst({
    where: { id: contractId, leagueId, configId: config.configId },
  })
  if (!contract) return null
  if (!['active', 'option_exercised', 'tagged'].includes(contract.status) || contract.source === 'extension'
    || (contract.franchiseTagAt && contract.status !== 'tagged') || (contract.optionExercisedAt && contract.status !== 'option_exercised')) {
    return { eligible: false, contractId, currentSalary: contract.salary, extensionPrice: 0, maxExtensionYears: 0, reason: 'Contract not active' }
  }
  if (isExtensionDeadlinePast(config)) {
    return { eligible: false, contractId, currentSalary: contract.salary, extensionPrice: 0, maxExtensionYears: 0, reason: 'The extension deadline has passed' }
  }
  const capYear = config.season ?? new Date().getFullYear()
  const inFinalYear = contract.yearSigned + contract.yearsTotal - 1 === capYear
  if (!inFinalYear) {
    return { eligible: false, contractId, currentSalary: contract.salary, extensionPrice: 0, maxExtensionYears: 0, reason: 'Not in final contract year' }
  }
  const terms = extensionTerms(config, contract.salary)
  return {
    eligible: true,
    contractId,
    currentSalary: contract.salary,
    ...terms,
    reason: undefined,
  }
}

/** Apply extension: new contract row or update; mark old as replaced. League-specific: here we create new contract. */
export async function applyExtension(
  leagueId: string,
  contractId: string,
  newYears: number,
  newSalary: number,
  actorUserId: string,
): Promise<ContractMutationResult> {
  try {
    return await prisma.$transaction(async tx => {
      const { config, contract } = await requireOwnedSalaryContract(tx, leagueId, contractId, actorUserId)
      const elig = await getExtensionEligibility(leagueId, contractId, tx)
      if (!elig?.eligible) throw new ContractMutationRefused(elig?.reason ?? 'Not eligible')
      if (elig.maxExtensionYears < 1) throw new ContractMutationRefused('This league\'s contracts are too short to extend')
      const minYears = Math.max(1, (config.contractMinYears ?? 1) - 1)
      if (!Number.isSafeInteger(newYears) || newYears < minYears || newYears > elig.maxExtensionYears) {
        throw new ContractMutationRefused(`Years must be ${minYears}-${elig.maxExtensionYears}`)
      }
      if (!Number.isSafeInteger(newSalary) || newSalary < elig.extensionPrice) {
        throw new ContractMutationRefused(`Salary must be at least ${elig.extensionPrice}`)
      }
      const capYear = config.season ?? new Date().getFullYear()
      const usedThisSeason = await tx.salaryCapEventLog.count({
        where: {
          leagueId,
          configId: config.configId,
          eventType: CONTRACT_EXTENDED_EVENT,
          AND: [
            { metadata: { path: ['rosterId'], equals: contract.rosterId } },
            { metadata: { path: ['capYear'], equals: capYear } },
          ],
        },
      })
      if (usedThisSeason >= EXTENSIONS_PER_TEAM_PER_SEASON) {
        throw new ContractMutationRefused('Your team already used its extension this season')
      }
      // The team must stay under the cap in every season the new contract covers.
      const squads = await loadPracticeSquads(config, [contract.rosterId], tx)
      for (let year = capYear; year <= capYear + newYears; year += 1) {
        const { totalCapHit, deadMoneyHit } = await getTotalCapHitForRoster(config, contract.rosterId, year, tx)
        const ledger = await tx.salaryCapTeamLedger.findUnique({
          where: { configId_rosterId_capYear: { configId: config.configId, rosterId: contract.rosterId, capYear: year } },
          select: { rolloverUsed: true },
        })
        const cap = getEffectiveCap(config, year, ledger?.rolloverUsed ?? 0)
        const squad = squads.get(contract.rosterId)
        const replaced = year === capYear ? contractCharge(contract, year, squad) : 0
        const after = totalCapHit - replaced + contractCharge({ ...contract, salary: newSalary }, year, squad) + deadMoneyHit
        if (after > cap) {
          throw new ContractMutationRefused(`This extension puts your team $${after - cap} over the ${year} cap`)
        }
      }
      const changed = await tx.playerContract.updateMany({
        where: ownedContractVersion(contract),
        data: { status: 'expired' },
      })
      if (changed.count !== 1) throw new ContractMutationRefused('Contract changed; refresh and try again', 409)
      const replacement = await tx.playerContract.create({
        data: {
          leagueId,
          configId: config.configId,
          rosterId: contract.rosterId,
          playerId: contract.playerId,
          playerName: contract.playerName,
          position: contract.position,
          salary: newSalary,
          // The current (final) season plus the added seasons. Writing only newYears dropped a season,
          // so the "extension" ended no later than the original contract.
          yearsTotal: newYears + 1,
          yearSigned: capYear,
          contractYear: 1,
          status: 'active',
          source: 'extension',
        },
      })
      await refreshContractLedgers(tx, config, contract.rosterId, capYear, newYears + 1)
      await tx.salaryCapEventLog.create({
        data: {
          leagueId,
          configId: config.configId,
          eventType: CONTRACT_EXTENDED_EVENT,
          metadata: {
            rosterId: contract.rosterId,
            capYear,
            playerId: contract.playerId,
            previousContractId: contract.id,
            newContractId: replacement.id,
            previousSalary: contract.salary,
            addedYears: newYears,
            newSalary,
            actorUserId,
          },
        },
      })
      return { ok: true }
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (error) {
    return contractMutationFailure(error)
  }
}
