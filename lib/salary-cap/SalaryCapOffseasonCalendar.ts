import { retentionLimit } from './financialPolicy'
/**
 * Offseason calendar: phase transitions and enforcement (PROMPT 339). Deterministic only.
 */

import type { Prisma } from '@prisma/client'
import { applyRedraftRosterMoves, type RedraftRosterMove } from '@/lib/league-runtime/redraftRosterMoveSync'
import { rosterContainsPlayer, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'
import { getEffectiveCap, getTotalCapHitForRoster, rolloverCarry } from './CapCalculationService'
import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { processExpirations, decrementContractYears } from './ContractLifecycleService'
import type { SalaryCapRenewalSummary } from './capNotifications'
import { activateTenderedContracts, settleTendersForRenewal } from './TenderService'

type ManualPhase = 'expiration' | 'rollover' | 'in_season'
type Config = NonNullable<Awaited<ReturnType<typeof getSalaryCapConfig>>>

/** Serialize commissioner retries per league. A delayed request must not rewind the phase. */
async function runPhase(
  leagueId: string, phase: ManualPhase, capYear: number,
  apply: (tx: Prisma.TransactionClient, config: Config) => Promise<number>,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM salary_cap_league_configs WHERE "leagueId" = ${leagueId} FOR UPDATE`
    const config = await getSalaryCapConfig(leagueId, tx)
    if (!config?.configId || (phase === 'rollover' && !config.rolloverEnabled)) return 0
    const key = { leagueId, configId: config.configId, eventType: 'offseason_' + phase }
    if (await renewed(tx, leagueId, config.configId, phase === 'in_season' ? capYear - 1 : capYear)) return 0
    const receipt = await tx.salaryCapEventLog.findFirst({
      where: { ...key, metadata: { path: ['capYear'], equals: capYear } }, select: { id: true },
    })
    if (receipt) return 0
    const changed = await apply(tx, config)
    await tx.salaryCapLeagueConfig.update({
      where: { leagueId }, data: { offseasonPhase: phase, offseasonPhaseEndsAt: null },
    })
    await tx.salaryCapEventLog.create({ data: { ...key, metadata: { capYear, changed } } })
    return changed
  }, { timeout: 30000 })
}

export async function runExpirationPhase(leagueId: string, capYear: number): Promise<{ processed: number }> {
  const processed = await runPhase(leagueId, 'expiration', capYear, async (tx, config) =>
    (await processExpirations(leagueId, capYear, tx, config.configId)).processed)
  return { processed }
}

export async function runRolloverPhase(leagueId: string, fromCapYear: number): Promise<void> {
  const capYear = fromCapYear + 1
  await runPhase(leagueId, 'rollover', fromCapYear, async (tx, config) => {
    const configId = config.configId
    const ledgers = await tx.salaryCapTeamLedger.findMany({
      where: { configId, capYear: fromCapYear }, select: { rosterId: true, rolloverUsed: true },
    })
    for (const { rosterId, rolloverUsed: credited } of ledgers) {
      // Price the closing season from the contract book: a stored ledger can predate a practice-squad move.
      const closing = await getTotalCapHitForRoster(config, rosterId, fromCapYear, tx)
      const rolloverUsed = rolloverCarry(config, getEffectiveCap(config, fromCapYear, credited) - closing.totalCapHit - closing.deadMoneyHit)
      const charges = await getTotalCapHitForRoster(config, rosterId, capYear, tx)
      const amounts = {
        ...charges, rolloverUsed,
        capSpace: getEffectiveCap(config, capYear, rolloverUsed) - charges.totalCapHit - charges.deadMoneyHit,
      }
      const key = { configId, rosterId, capYear }
      await tx.salaryCapTeamLedger.upsert({
        where: { configId_rosterId_capYear: key }, create: { leagueId, ...key, ...amounts }, update: amounts,
      })
    }
    return ledgers.length
  })
}

export async function advanceToNewSeason(leagueId: string, newCapYear: number): Promise<{ updated: number }> {
  const updated = await runPhase(leagueId, 'in_season', newCapYear, async (tx, config) => {
    await activateTenderedContracts(tx, config.configId, newCapYear)
    return (await decrementContractYears(leagueId, newCapYear, tx, config.configId)).updated
  })
  return { updated }
}

function renewed(tx: Prisma.TransactionClient, leagueId: string, configId: string, closingYear: number) {
  return tx.salaryCapEventLog.findFirst({
    where: { leagueId, configId, eventType: 'salary_cap_renewed', metadata: { path: ['closingYear'], equals: closingYear } },
    select: { id: true },
  })
}

/**
 * Called by Commissioner OS in the transaction that advances the league season. Returns what changed
 * (expired contracts, rollover per team) so the caller can tell the managers once the transaction has
 * committed (`notifySalaryCapRenewal`); null when already applied or unconfigured.
 */
export async function applySalaryCapRenewal(
  tx: Prisma.TransactionClient,
  leagueId: string,
  closingYear: number,
  nextYear: number,
): Promise<SalaryCapRenewalSummary | null> {
  await tx.$queryRaw`SELECT id FROM salary_cap_league_configs WHERE "leagueId" = ${leagueId} FOR UPDATE`
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId || await renewed(tx, leagueId, config.configId, closingYear)) return null
  // Restricted free agents change teams before anyone's season is closed out.
  await settleTendersForRenewal(tx, config)
  await activateTenderedContracts(tx, config.configId, nextYear)
  const rolled = await tx.salaryCapEventLog.findFirst({
    where: { leagueId, configId: config.configId, eventType: 'offseason_rollover', metadata: { path: ['capYear'], equals: closingYear } },
    select: { id: true },
  })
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
      getTotalCapHitForRoster(config, roster.id, closingYear, tx),
      tx.salaryCapTeamLedger.findUnique({ where: { configId_rosterId_capYear: key(closingYear) }, select: { rolloverUsed: true } }),
      getTotalCapHitForRoster(config, roster.id, nextYear, tx),
    ])
    const unused = getEffectiveCap(config, closingYear, priorLedger?.rolloverUsed ?? 0) -
      priorCharges.totalCapHit - priorCharges.deadMoneyHit
    const credited = rolled && await tx.salaryCapTeamLedger.findUnique({
      where: { configId_rosterId_capYear: key(nextYear) }, select: { rolloverUsed: true },
    })
    const rolloverUsed = credited?.rolloverUsed ?? rolloverCarry(config, unused)
    const capSpace = getEffectiveCap(config, nextYear, rolloverUsed) - nextCharges.totalCapHit - nextCharges.deadMoneyHit
    if (capSpace < 0 && -capSpace > retentionLimit(0, config.retentionAllowance ?? 0, true, config.retentionDeadline ?? null)) {
      throw new Error('Resolve excess retained salaries on roster ' + roster.id + ' before renewal.')
    }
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
  await tx.salaryCapLeagueConfig.update({ where: { leagueId }, data: { offseasonPhase: null, offseasonPhaseEndsAt: null, extensionWindowEndsAt: null } })
  await tx.salaryCapEventLog.create({
    data: { leagueId, configId: config.configId, eventType: 'salary_cap_renewed', metadata: { closingYear, nextYear } },
  })
  return {
    leagueId, closingYear, nextYear, rollover,
    expired: expired.map(c => ({ rosterId: c.rosterId, playerId: c.playerId, playerName: c.playerName ?? null, salary: c.salary })),
  }
}
