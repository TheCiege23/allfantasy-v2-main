/**
 * Contract bid: create contract when waiver/FA bid wins (PROMPT 339). Deterministic only.
 */

import type { Prisma } from '@prisma/client'
import { findSportsPlayerByLeagueId } from '@/lib/player-identity/findSportsPlayerByLeagueId'
import { rosterContainsPlayer } from '@/lib/waiver-wire/roster-utils'
import { computeDeadMoney } from './DeadMoneyService'
import { refreshContractLedgers } from './CapCalculationService'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { SCHEDULED_STATUSES } from './ContractMutationGuard'
import { resolveContractYears, salaryForBid } from './contractTerms'
import type { SalaryCapConfig } from './types'
/** Settle cap terms in the same transaction as a native waiver or free-agent roster move. */
export async function settleSalaryCapAcquisition(tx: Prisma.TransactionClient, input: {
  leagueId: string
  rosterId: string
  addPlayerId: string
  dropPlayerId: string | null
  bid: number | null
  /** Seasons the manager offered. Not chosen = the league's shortest contract, as before. */
  contractYears?: number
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
  const years = resolveContractYears(config, input.contractYears, config.contractMinYears)
  if (years == null) throw new Error(`Contract length must be ${config.contractMinYears} to ${config.contractMaxYears} seasons.`)
  const salary = salaryForBid(config, input.bid ?? 0, years)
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
        status: { in: SCHEDULED_STATUSES }, yearSigned: { gt: capYear } }, data: { status: 'expired' },
    })
    await tx.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: 'contract_cut',
      metadata: { contractId: drop.id, rosterId, playerId: drop.playerId, capYear, deadMoney } } })
  }
  const player = await findSportsPlayerByLeagueId(config.sport, addPlayerId).catch(() => null)
  const signing = await tx.playerContract.create({ data: {
    leagueId, configId: config.configId, rosterId, playerId: addPlayerId, playerName: player?.name ?? null,
    position: player?.position ?? null, salary, yearsTotal: years,
    yearSigned: capYear, contractYear: 1, status: 'active', source: input.bid == null ? 'free_agent' : 'waiver_bid',
  } })
  const releasedYears = drop ? Math.max(drop.yearSigned + drop.yearsTotal - capYear, drop.franchiseTagAt || drop.optionExercisedAt ? 2 : 1) : 0
  const seasons = Math.max(years, releasedYears)
  await refreshContractLedgers(tx, config, rosterId, capYear, seasons, true)
  await assertHoldbackKept(tx, config, rosterId, capYear)
  const { checkReservedRoom } = await import('./pickReserves')
  await checkReservedRoom(tx, config, [rosterId])
  await tx.salaryCapEventLog.create({ data: {
    leagueId, configId: config.configId, eventType: 'contract_signed',
    metadata: { contractId: signing.id, rosterId, playerId: addPlayerId, capYear, salary,
      years, source: signing.source, ...(input.bid != null ? { bid: input.bid } : {}) },
  } })
}

/** When the league locks its holdback, spending into it waits until every draft this season is finished. */
async function assertHoldbackKept(tx: Prisma.TransactionClient, config: SalaryCapConfig, rosterId: string, capYear: number) {
  if (!config.holdbackUntilDraftsFinish || config.auctionHoldback <= 0) return
  const unfinished = await tx.draftSession.findFirst({
    where: { leagueId: config.leagueId, sessionKind: { not: 'mock' }, status: { not: 'completed' } }, select: { id: true },
  })
  if (!unfinished) return
  const ledger = await tx.salaryCapTeamLedger.findUnique({
    where: { configId_rosterId_capYear: { configId: config.configId, rosterId, capYear } }, select: { capSpace: true },
  })
  if ((ledger?.capSpace ?? 0) < config.auctionHoldback) {
    throw new Error(`$${config.auctionHoldback} of cap space is held back until the league's drafts finish.`)
  }
}
