/**
 * Offseason calendar: phase transitions and enforcement (PROMPT 339). Deterministic only.
 */

import type { Prisma } from '@prisma/client'
import { applyRedraftRosterMoves, type RedraftRosterMove } from '@/lib/league-runtime/redraftRosterMoveSync'
import { rosterContainsPlayer, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'
import { getEffectiveCap, getTotalCapHitForRoster } from './CapCalculationService'
import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { processExpirations, decrementContractYears } from './ContractLifecycleService'
import type { SalaryCapRenewalSummary } from './capNotifications'

type OffseasonPhase =
  | 'lock'
  | 'expiration'
  | 'rollover'
  | 'extension'
  | 'tag'
  | 'draft'
  | 'fa_open'
  | 'in_season'

async function setPhase(
  leagueId: string,
  phase: OffseasonPhase,
  endsAt?: Date | null
): Promise<void> {
  const config = await getSalaryCapConfig(leagueId)
  if (!config) return
  await prisma.salaryCapLeagueConfig.update({
    where: { leagueId },
    data: { offseasonPhase: phase, offseasonPhaseEndsAt: endsAt ?? null },
  })
}

/**
 * Transition: run expiration for cap year, then advance phase.
 */
export async function runExpirationPhase(leagueId: string, capYear: number): Promise<{ processed: number }> {
  const result = await processExpirations(leagueId, capYear)
  await setPhase(leagueId, 'expiration')
  return result
}

/**
 * Apply rollover to next season: add unused cap space (up to rollover max) to each roster's next year.
 */
export async function runRolloverPhase(leagueId: string, fromCapYear: number): Promise<void> {
  const config = await getSalaryCapConfig(leagueId)
  if (!config || !config.rolloverEnabled) return
  const toCapYear = fromCapYear + 1
  const ledgers = await prisma.salaryCapTeamLedger.findMany({
    where: { configId: config.configId, capYear: fromCapYear },
  })
  for (const led of ledgers) {
    const rolloverAmount = Math.min(Math.max(0, led.capSpace), config.rolloverMax)
    if (rolloverAmount <= 0) continue
    const existing = await prisma.salaryCapTeamLedger.findUnique({
      where: {
        configId_rosterId_capYear: { configId: config.configId, rosterId: led.rosterId, capYear: toCapYear },
      },
    })
    if (existing) {
      await prisma.salaryCapTeamLedger.update({
        where: {
          configId_rosterId_capYear: { configId: config.configId, rosterId: led.rosterId, capYear: toCapYear },
        },
        data: { rolloverUsed: { increment: rolloverAmount }, capSpace: { increment: rolloverAmount } },
      })
    } else {
      await prisma.salaryCapTeamLedger.create({
        data: {
          leagueId: config.leagueId,
          configId: config.configId,
          rosterId: led.rosterId,
          capYear: toCapYear,
          totalCapHit: 0,
          deadMoneyHit: 0,
          rolloverUsed: rolloverAmount,
          capSpace: rolloverAmount,
        },
      })
    }
  }
  await setPhase(leagueId, 'rollover')
}

/**
 * Advance to new season: decrement contract years, set phase in_season.
 */
export async function advanceToNewSeason(leagueId: string, newCapYear: number): Promise<{ updated: number }> {
  const result = await decrementContractYears(leagueId, newCapYear)
  await setPhase(leagueId, 'in_season')
  return result
}

/**
 * Called by Commissioner OS in the transaction that advances the league season. Returns what changed
 * (expired contracts, rollover per team) so the caller can tell the managers once the transaction has
 * committed (`notifySalaryCapRenewal`); null when the league has no cap configuration.
 */
export async function applySalaryCapRenewal(
  tx: Prisma.TransactionClient,
  leagueId: string,
  closingYear: number,
  nextYear: number,
): Promise<SalaryCapRenewalSummary | null> {
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId) return null
  const active = ['active', 'tagged', 'option_exercised']
  const [rosters, contracts] = await Promise.all([
    tx.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true } }),
    tx.playerContract.findMany({ where: { leagueId, configId: config.configId, status: { in: active } },
      select: { id: true, playerId: true, playerName: true, salary: true, rosterId: true, yearSigned: true, yearsTotal: true } }),
  ])
  const expired = contracts.filter(c => c.yearSigned + c.yearsTotal <= nextYear)
  const retained = new Set(contracts.filter(c => c.yearSigned <= nextYear && c.yearSigned + c.yearsTotal > nextYear)
    .map(c => JSON.stringify([c.rosterId, c.playerId])))
  const rollover: SalaryCapRenewalSummary['rollover'] = []
  for (const roster of rosters) {
    const key = (capYear: number) => ({ configId: config.configId, rosterId: roster.id, capYear })
    const [priorCharges, priorLedger, nextCharges] = await Promise.all([
      getTotalCapHitForRoster(config.configId, roster.id, closingYear, tx),
      tx.salaryCapTeamLedger.findUnique({ where: { configId_rosterId_capYear: key(closingYear) }, select: { rolloverUsed: true } }),
      getTotalCapHitForRoster(config.configId, roster.id, nextYear, tx),
    ])
    const unused = getEffectiveCap(config, closingYear, priorLedger?.rolloverUsed ?? 0) -
      priorCharges.totalCapHit - priorCharges.deadMoneyHit
    const rolloverUsed = config.rolloverEnabled ? Math.min(config.rolloverMax, Math.max(0, unused)) : 0
    const capSpace = getEffectiveCap(config, nextYear, rolloverUsed) - nextCharges.totalCapHit - nextCharges.deadMoneyHit
    const amounts = { ...nextCharges, rolloverUsed, capSpace }
    if (rolloverUsed > 0) rollover.push({ rosterId: roster.id, amount: rolloverUsed })
    await tx.salaryCapTeamLedger.upsert({
      where: { configId_rosterId_capYear: key(nextYear) },
      create: { leagueId, ...key(nextYear), ...amounts }, update: amounts,
    })
    let playerData: unknown = roster.playerData
    const releases: RedraftRosterMove[] = []
    for (const contract of expired.filter(c => c.rosterId === roster.id)) {
      if (!retained.has(JSON.stringify([roster.id, contract.playerId])) && rosterContainsPlayer(playerData, contract.playerId)) {
        playerData = removePlayerFromRosterData(playerData, contract.playerId)
        releases.push({ playerId: contract.playerId, fromRosterId: roster.id, toRosterId: null })
      }
    }
    if (playerData !== roster.playerData) {
      await tx.roster.update({ where: { id: roster.id }, data: { playerData: playerData as Prisma.InputJsonValue } })
      await applyRedraftRosterMoves(tx, { leagueId, acquisitionType: 'contract_expired', moves: releases,
        playerDataByRoster: new Map([[roster.id, playerData]]) })
    }
  }
  if (expired.length) {
    await tx.playerContract.updateMany({
      where: { leagueId, configId: config.configId, id: { in: expired.map(c => c.id) } }, data: { status: 'expired' },
    })
  }
  for (const contract of contracts) {
    const contractYear = nextYear - contract.yearSigned + 1
    if (contractYear > 0 && contractYear <= contract.yearsTotal) {
      await tx.playerContract.update({ where: { id: contract.id }, data: { contractYear } })
    }
  }
  await tx.salaryCapLeagueConfig.update({ where: { leagueId }, data: { offseasonPhase: null, offseasonPhaseEndsAt: null } })
  return {
    leagueId, closingYear, nextYear, rollover,
    expired: expired.map(c => ({ rosterId: c.rosterId, playerId: c.playerId, playerName: c.playerName ?? null, salary: c.salary })),
  }
}
