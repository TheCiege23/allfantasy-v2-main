/**
 * Contract bid: create contract when waiver/FA bid wins (PROMPT 339). Deterministic only.
 */

import type { Prisma } from '@prisma/client'
import { findSportsPlayerByLeagueId } from '@/lib/player-identity/findSportsPlayerByLeagueId'
import { rosterContainsPlayer } from '@/lib/waiver-wire/roster-utils'
import { computeDeadMoney } from './DeadMoneyService'
import { getOrCreateLedger, refreshContractLedgers } from './CapCalculationService'
import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { validateContractBid } from './ContractValidationEngine'
import type { ContractBidInput } from './types'

/**
 * Process winning contract bid: create PlayerContract and update ledger.
 * Call after waiver/FA processing determines winner.
 */
export async function processWinningContractBid(
  leagueId: string,
  bid: ContractBidInput,
  playerName?: string | null,
  position?: string | null,
  source: 'startup_auction' | 'waiver_bid' = 'waiver_bid',
): Promise<{ ok: boolean; contractId?: string; error?: string }> {
  const validation = await validateContractBid(leagueId, bid)
  if (!validation.valid) {
    return { ok: false, error: validation.errors.join('; ') }
  }
  const config = await getSalaryCapConfig(leagueId)
  if (!config?.configId) return { ok: false, error: 'Not a salary cap league' }
  const capYear = config.season ?? new Date().getFullYear()
  const contract = await prisma.playerContract.create({
    data: {
      leagueId,
      configId: config.configId,
      rosterId: bid.rosterId,
      playerId: bid.playerId,
      playerName: playerName ?? null,
      position: position ?? null,
      salary: bid.salary,
      yearsTotal: bid.years,
      yearSigned: capYear,
      contractYear: 1,
      status: 'active',
      source,
    },
  })
  await getOrCreateLedger(config, bid.rosterId, capYear)
  return { ok: true, contractId: contract.id }
}

/** Settle cap terms in the same transaction as a native waiver or free-agent roster move. */
export async function settleSalaryCapAcquisition(tx: Prisma.TransactionClient, input: {
  leagueId: string
  rosterId: string
  addPlayerId: string
  dropPlayerId: string | null
  bid: number | null
  previousRosterData: unknown
}): Promise<void> {
  const { leagueId, rosterId, addPlayerId, dropPlayerId } = input
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId) throw new Error('Save the Salary Cap rules before acquiring players.')
  const capYear = config.season ?? new Date().getFullYear()
  if (!Number.isSafeInteger(config.contractMinYears) || config.contractMinYears < 1
    || config.contractMinYears > config.contractMaxYears || config.minimumSalary < 0) {
    throw new Error('Invalid minimum contract terms.')
  }
  const salary = Math.max(config.minimumSalary, input.bid ?? 0)
  if (!Number.isSafeInteger(salary)) throw new Error('Offer a whole-dollar salary.')
  const statuses = ['active', 'tagged', 'option_exercised']
  const contracts = await tx.playerContract.findMany({
    where: { leagueId, configId: config.configId, status: { in: statuses },
      playerId: { in: dropPlayerId ? [addPlayerId, dropPlayerId] : [addPlayerId] } },
  })
  if (contracts.some(c => c.playerId === addPlayerId && c.yearSigned + c.yearsTotal > capYear)) {
    throw new Error('This player already has a live contract in this league.')
  }
  const dropping = contracts.filter(c => c.playerId === dropPlayerId && c.rosterId === rosterId
    && c.yearSigned <= capYear && c.yearSigned + c.yearsTotal > capYear)
  if (dropPlayerId && dropping.length !== 1) throw new Error('The released player needs one current contract on your roster.')
  const drop = dropping[0]
  const taxi = (input.previousRosterData as { lineup_sections?: { taxi?: unknown[] } } | null)?.lineup_sections?.taxi
  const deadMoney = drop ? computeDeadMoney(config, drop.salary, drop.yearSigned + drop.yearsTotal - capYear, capYear,
    rosterContainsPlayer(taxi, drop.playerId)) : {}
  if (drop) {
    await tx.playerContract.update({ where: { id: drop.id },
      data: { status: 'cut', cutAt: new Date(), deadMoneyRemaining: deadMoney } })
    await tx.playerContract.updateMany({
      where: { leagueId, configId: config.configId, rosterId, playerId: drop.playerId,
        status: 'tagged', yearSigned: { gt: capYear } }, data: { status: 'expired' },
    })
    await tx.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: 'contract_cut',
      metadata: { contractId: drop.id, rosterId, playerId: drop.playerId, capYear, deadMoney } } })
  }
  const player = await findSportsPlayerByLeagueId(config.sport, addPlayerId).catch(() => null)
  const signing = await tx.playerContract.create({ data: {
    leagueId, configId: config.configId, rosterId, playerId: addPlayerId, playerName: player?.name ?? null,
    position: player?.position ?? null, salary, yearsTotal: config.contractMinYears,
    yearSigned: capYear, contractYear: 1, status: 'active', source: input.bid == null ? 'free_agent' : 'waiver_bid',
  } })
  const releasedYears = drop ? Math.max(drop.yearSigned + drop.yearsTotal - capYear, drop.franchiseTagAt ? 2 : 1) : 0
  const seasons = Math.max(config.contractMinYears, releasedYears)
  await refreshContractLedgers(tx, config, rosterId, capYear, seasons, true)
  await tx.salaryCapEventLog.create({ data: {
    leagueId, configId: config.configId, eventType: 'contract_signed',
    metadata: { contractId: signing.id, rosterId, playerId: addPlayerId, capYear, salary,
      years: config.contractMinYears, source: signing.source },
  } })
}
