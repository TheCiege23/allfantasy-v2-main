/**
 * The rookie option: keep a drafted rookie one season past his rookie contract, at a price known in advance
 * (his salary plus the league's yearly cap growth). Decided while the rookie contract is in its final season.
 */
import { prisma } from '@/lib/prisma'
import { getEffectiveCap, getTotalCapHitForRoster, refreshContractLedgers } from './CapCalculationService'
import { requireOwnedSalaryContract, ownedContractVersion, ContractMutationRefused,
  contractMutationFailure, type ContractMutationResult } from './ContractMutationGuard'
import { rookieOptionPrice } from './contractTerms'

export const ROOKIE_OPTION_EVENT = 'rookie_option'

export async function applyRookieOption(leagueId: string, contractId: string, actorUserId: string): Promise<ContractMutationResult> {
  try {
    return await prisma.$transaction(async tx => {
      const { config, contract } = await requireOwnedSalaryContract(tx, leagueId, contractId, actorUserId)
      if (!config.rookieOptionEnabled) throw new ContractMutationRefused('This league does not use rookie options')
      const capYear = config.season ?? new Date().getFullYear()
      const salary = rookieOptionPrice(config, contract, capYear)
      if (salary == null) throw new ContractMutationRefused('Only a drafted rookie in the final season of their rookie contract has an option')
      const year = capYear + 1
      const [charges, ledger] = await Promise.all([
        getTotalCapHitForRoster(config, contract.rosterId, year, tx),
        tx.salaryCapTeamLedger.findUnique({
          where: { configId_rosterId_capYear: { configId: config.configId, rosterId: contract.rosterId, capYear: year } },
          select: { rolloverUsed: true },
        }),
      ])
      if (charges.totalCapHit + charges.deadMoneyHit + salary > getEffectiveCap(config, year, ledger?.rolloverUsed ?? 0)) {
        throw new ContractMutationRefused(`The option would exceed your ${year} cap`)
      }
      const exercisedAt = new Date()
      const changed = await tx.playerContract.updateMany({ where: ownedContractVersion(contract), data: { optionExercisedAt: exercisedAt } })
      if (changed.count !== 1) throw new ContractMutationRefused('Contract changed; refresh and try again', 409)
      const option = await tx.playerContract.create({ data: {
        leagueId, configId: config.configId, rosterId: contract.rosterId, playerId: contract.playerId,
        playerName: contract.playerName, position: contract.position, salary, yearSigned: year, yearsTotal: 1,
        contractYear: 1, status: 'option_exercised', source: 'rookie_option', optionExercisedAt: exercisedAt,
      } })
      await refreshContractLedgers(tx, config, contract.rosterId, year, 1)
      await tx.salaryCapEventLog.create({ data: {
        leagueId, configId: config.configId, eventType: ROOKIE_OPTION_EVENT,
        metadata: { contractId: option.id, rosterId: contract.rosterId, playerId: contract.playerId, capYear: year, salary, by: actorUserId },
      } })
      return { ok: true }
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (error) {
    return contractMutationFailure(error)
  }
}
