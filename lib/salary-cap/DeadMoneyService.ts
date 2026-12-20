/**
 * Dead money: compute and apply on cut/release (PROMPT 339). Deterministic only.
 */

import { prisma } from '@/lib/prisma'
import { getOrCreateLedger, refreshContractLedgers } from './CapCalculationService'
import type { Prisma } from '@prisma/client'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { removePlayerFromRosterData, rosterContainsPlayer } from '@/lib/waiver-wire/roster-utils'
import type { SalaryCapConfig } from './types'
import { DEFAULT_DEAD_MONEY_CURRENT_PERCENT, DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT } from './contractTerms'
import { requireOwnedSalaryContract, ownedContractVersion, ContractMutationRefused, hasScheduledSeason, SCHEDULED_STATUSES,
  contractMutationFailure, type ContractMutationResult } from './ContractMutationGuard'

/** Compute a current-year charge and one next-year charge. Years remaining includes this season. */
export function computeDeadMoney(
  config: SalaryCapConfig,
  salary: number,
  yearsRemaining: number,
  fromCapYear: number,
  practiceSquad = false,
): Record<number, number> {
  if (!config.deadMoneyEnabled || yearsRemaining <= 0) return {}
  const currentPercent = practiceSquad
    ? config.practiceSquadDeadPercent ?? DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT
    : config.deadMoneyCurrentPercent ?? DEFAULT_DEAD_MONEY_CURRENT_PERCENT
  const current = Math.ceil((salary * currentPercent) / 100 - 1e-9)
  const future = practiceSquad ? 0 : Math.ceil(salary * (yearsRemaining - 1) * config.deadMoneyPercentPerYear / 100)
  return { [fromCapYear]: current, ...(future > 0 ? { [fromCapYear + 1]: future } : {}) }
}

/**
 * Apply cut: mark contract as cut, set deadMoneyRemaining, create event.
 */
export async function applyCut(
  leagueId: string,
  contractId: string,
  capYear: number,
  actorUserId: string,
): Promise<ContractMutationResult> {
  try {
    return await prisma.$transaction(async tx => {
      const { config, contract } = await requireOwnedSalaryContract(tx, leagueId, contractId, actorUserId)
      if (!Number.isInteger(capYear) || capYear !== (config.season ?? new Date().getFullYear())) {
        throw new ContractMutationRefused('Cut year must match the current league season')
      }
      if (contract.status !== 'active' && contract.status !== 'tagged' && contract.status !== 'option_exercised') {
        throw new ContractMutationRefused('Contract not in cuttable state')
      }
      const yearsRemaining = contract.yearSigned + contract.yearsTotal - capYear
      if (contract.yearSigned > capYear || yearsRemaining <= 0) throw new ContractMutationRefused('Contract has no current commitment')
      const roster = await tx.roster.findFirst({ where: { id: contract.rosterId, leagueId }, select: { id: true, playerData: true } })
      const playerData = roster?.playerData as { lineup_sections?: { taxi?: unknown } } | null | undefined
      const onPracticeSquad = rosterContainsPlayer(playerData?.lineup_sections?.taxi, contract.playerId)
      const deadMoney = computeDeadMoney(config, contract.salary, yearsRemaining, capYear, onPracticeSquad)
      const before = new Map<number, number>()
      for (const y of Object.keys(deadMoney).map(Number)) {
        before.set(y, (await getOrCreateLedger(config, contract.rosterId, y, tx)).capSpace)
      }
      const changed = await tx.playerContract.updateMany({
        where: ownedContractVersion(contract),
        data: {
          status: 'cut',
          cutAt: new Date(),
          deadMoneyRemaining: deadMoney as object,
        },
      })
      if (changed.count !== 1) throw new ContractMutationRefused('Contract changed; refresh and try again', 409)
      if (roster && rosterContainsPlayer(roster.playerData, contract.playerId)) {
        const playerData = removePlayerFromRosterData(roster.playerData, contract.playerId)
        await tx.roster.update({ where: { id: roster.id }, data: { playerData: playerData as Prisma.InputJsonValue } })
        await applyRedraftRosterMoves(tx, { leagueId, acquisitionType: 'free_agent',
          moves: [{ playerId: contract.playerId, fromRosterId: roster.id, toRosterId: null }],
          playerDataByRoster: new Map([[roster.id, playerData]]) })
      }
      // A tag or rookie option already scheduled for next season leaves with the player.
      const scheduled = hasScheduledSeason(contract, capYear)
      if (scheduled) {
        await tx.playerContract.updateMany({ where: { leagueId, configId: config.configId, rosterId: contract.rosterId,
          playerId: contract.playerId, status: { in: SCHEDULED_STATUSES }, yearSigned: { gt: capYear } }, data: { status: 'expired' } })
      }
      const releasedYears = scheduled ? Math.max(2, yearsRemaining) : yearsRemaining
      await refreshContractLedgers(tx, config, contract.rosterId, capYear, releasedYears)
      for (const [year, room] of before) {
        const after = await getOrCreateLedger(config, contract.rosterId, year, tx)
        if (after.capSpace < Math.min(0, room)) throw new ContractMutationRefused('Dead money would exceed the ' + year + ' cap.')
      }
      await tx.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: 'contract_cut', metadata: {
        contractId,
        rosterId: contract.rosterId,
        playerId: contract.playerId,
        capYear,
        deadMoney,
      } } })
      return { ok: true }
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (error) {
    return contractMutationFailure(error)
  }
}
