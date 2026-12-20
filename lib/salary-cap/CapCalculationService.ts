import { annualCap } from './financialPolicy'
/**
 * Cap calculation: current cap hit, cap space, legality (PROMPT 339). Deterministic only.
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SalaryCapConfig } from './types'
import type { CapLegalityResult, TeamLedgerRow } from './types'
import { getRosterPlayerIds, rosterContainsPlayer } from '@/lib/waiver-wire/roster-utils'
import { DEFAULT_PRACTICE_SQUAD_CAP_PERCENT } from './contractTerms'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'

/** Get effective cap for a given year (startup cap + growth + rollover used). */
export function getEffectiveCap(config: SalaryCapConfig, capYear: number, rolloverUsed: number): number {
  const policy = config.capHistory?.filter(p => p.year <= capYear).sort((a,b) => b.year - a.year)[0]
  if (policy) return annualCap(policy.base, policy.growth, capYear - policy.year) + rolloverUsed
  return annualCap(config.startupCap, config.capGrowthPercent, Math.max(0, capYear - (config.capStartYear ?? new Date().getFullYear()))) + rolloverUsed
}

/**
 * What a team carries into next season from this season's unused cap: nothing when rollover is off,
 * else the unused amount capped at the league's maximum. The renewal applies exactly this, and the
 * Commissioner Hub projects it, so the two cannot disagree.
 */
export function rolloverCarry(config: Pick<SalaryCapConfig, 'rolloverEnabled' | 'rolloverMax'>, unusedCap: number): number {
  return config.rolloverEnabled ? Math.min(config.rolloverMax, Math.max(0, unusedCap)) : 0
}

type ChargeConfig = Pick<SalaryCapConfig, 'configId' | 'season' | 'practiceSquadCapPercent'>

/** A team's practice squad when the league discounts it. It applies to the league's current season only: nobody
 * knows who will be on the practice squad in a later season, so later seasons count full salary. */
export type PracticeSquad = { capYear: number; percent: number; has: (playerId: string) => boolean }

/** Practice squads by roster, or an empty map (and no query) when they count in full. */
export async function loadPracticeSquads(
  config: ChargeConfig,
  rosterIds: string[],
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<Map<string, PracticeSquad>> {
  const percent = config.practiceSquadCapPercent ?? DEFAULT_PRACTICE_SQUAD_CAP_PERCENT
  if (percent >= 100 || !rosterIds.length) return new Map()
  const rosters = await db.roster.findMany({ where: { id: { in: rosterIds } }, select: { id: true, playerData: true } })
  return new Map(rosters.map(r => [r.id, practiceSquadOf(config, r.playerData)!]))
}

/** The same squad from roster data already in hand, such as a lineup about to be saved. */
export function practiceSquadOf(config: ChargeConfig, playerData: unknown): PracticeSquad | undefined {
  const percent = config.practiceSquadCapPercent ?? DEFAULT_PRACTICE_SQUAD_CAP_PERCENT
  if (percent >= 100) return undefined
  const taxi = (playerData as { lineup_sections?: { taxi?: unknown } } | null)?.lineup_sections?.taxi
  return { capYear: config.season ?? new Date().getFullYear(), percent, has: id => rosterContainsPlayer(taxi, id) }
}

function taxiIds(playerData: unknown): string {
  return getRosterPlayerIds((playerData as { lineup_sections?: { taxi?: unknown } } | null)?.lineup_sections?.taxi).sort().join()
}

/** What one live contract costs in a season. */
export function contractCharge(contract: { playerId?: string; salary: number }, capYear: number, squad?: PracticeSquad): number {
  return squad && squad.capYear === capYear && contract.playerId && squad.has(contract.playerId)
    ? Math.ceil((contract.salary * squad.percent) / 100 - 1e-9)
    : contract.salary
}

/** Compute total cap hit for a roster in a cap year from active contracts + dead money. */
export async function getTotalCapHitForRoster(
  config: ChargeConfig,
  rosterId: string,
  capYear: number,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<{ totalCapHit: number; deadMoneyHit: number }> {
  const { configId } = config
  const contracts = await db.playerContract.findMany({
    where: {
      configId,
      rosterId,
      status: { in: ['active', 'tagged', 'option_exercised'] },
      yearSigned: { lte: capYear },
    },
    select: { playerId: true, salary: true, yearsTotal: true, yearSigned: true },
  })
  const deadRows = await db.playerContract.findMany({
    where: { configId, rosterId, status: 'cut' },
    select: { deadMoneyRemaining: true },
  })
  const squad = (await loadPracticeSquads(config, [rosterId], db)).get(rosterId)
  const { totalCapHit, deadMoneyHit } = contractCharges(contracts, deadRows, capYear, squad)
  return { totalCapHit, deadMoneyHit }
}

export function contractCharges(
  contracts: readonly { playerId?: string; yearSigned: number; yearsTotal: number; salary: number }[],
  deadRows: readonly { deadMoneyRemaining: unknown }[],
  capYear: number,
  squad?: PracticeSquad,
) {
  let totalCapHit = 0
  let contractCount = 0
  for (const c of contracts) {
    if (c.yearSigned <= capYear && capYear < c.yearSigned + c.yearsTotal) {
      totalCapHit += contractCharge(c, capYear, squad)
      contractCount++
    }
  }
  let deadMoneyHit = 0
  for (const r of deadRows) {
    const dm = r.deadMoneyRemaining as Record<string, number> | null
    if (dm && typeof dm[String(capYear)] === 'number') deadMoneyHit += dm[String(capYear)]
  }
  return { totalCapHit, deadMoneyHit, contractCount }
}

/** Get or create ledger row for roster + cap year; recompute cap space. */
export async function getOrCreateLedger(
  config: SalaryCapConfig,
  rosterId: string,
  capYear: number,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<TeamLedgerRow> {
  const { totalCapHit, deadMoneyHit } = await getTotalCapHitForRoster(config, rosterId, capYear, db)
  const existing = await db.salaryCapTeamLedger.findUnique({
    where: {
      configId_rosterId_capYear: { configId: config.configId, rosterId, capYear },
    },
    select: { leagueId: true, rolloverUsed: true },
  })
  if (existing && existing.leagueId !== config.leagueId) throw new Error('Salary ledger league mismatch')
  const rolloverUsed = existing?.rolloverUsed ?? 0
  const effectiveCap = getEffectiveCap(config, capYear, rolloverUsed)
  const capSpace = effectiveCap - totalCapHit - deadMoneyHit

  await db.salaryCapTeamLedger.upsert({
    where: {
      configId_rosterId_capYear: { configId: config.configId, rosterId, capYear },
    },
    create: {
      leagueId: config.leagueId,
      configId: config.configId,
      rosterId,
      capYear,
      totalCapHit,
      deadMoneyHit,
      rolloverUsed,
      capSpace,
    },
    update: { totalCapHit, deadMoneyHit, capSpace },
  })

  return {
    rosterId,
    capYear,
    totalCapHit,
    deadMoneyHit,
    rolloverUsed,
    capSpace,
  }
}

/** Reprice every affected season on the caller's transaction, including released salary and dead money.
 * A standalone cut can reduce an existing deficit. A signing must fit every season it commits to. */
export async function refreshContractLedgers(
  tx: Prisma.TransactionClient, config: SalaryCapConfig, rosterId: string,
  firstYear: number, seasons: number, enforceCap = false,
) {
  if (!Number.isSafeInteger(seasons) || seasons < 1 || seasons > 50) {
    throw new Error('Invalid contract horizon')
  }
  for (let i = 0; i < seasons; i++) {
    const row = await getOrCreateLedger(config, rosterId, firstYear + i, tx)
    if (enforceCap && row.capSpace < 0) {
      throw new Error(`Insufficient salary cap space for this acquisition in ${row.capYear}.`)
    }
  }
}

/** Reprice a lineup save that moves players on or off a discounted practice squad. Promoting a player costs the rest
 * of their salary, so it must fit; sending one down is always allowed. Returns the refusal, or null when it stands. */
export async function settlePracticeSquadMove(
  tx: Prisma.TransactionClient, leagueId: string, rosterId: string, beforeData: unknown, afterData: unknown, _enforceCap: boolean,
): Promise<string | null> {
  if (taxiIds(beforeData) === taxiIds(afterData)) return null
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId) return null
  const before = practiceSquadOf(config, beforeData)
  const after = practiceSquadOf(config, afterData)
  if (!before || !after) return null
  const contracts = await tx.playerContract.findMany({
    where: { configId: config.configId, rosterId, status: { in: ['active', 'tagged', 'option_exercised'] }, yearSigned: { lte: after.capYear } },
    select: { playerId: true, salary: true, yearSigned: true, yearsTotal: true },
  })
  const hit = (squad: PracticeSquad) => contractCharges(contracts, [], after.capYear, squad).totalCapHit
  const added = hit(after) - hit(before)
  if (added === 0) return null
  // The roster row already holds the new lineup, so this reads the new charges.
  const ledger = await getOrCreateLedger(config, rosterId, after.capYear, tx)
  return added > 0 && ledger.capSpace < 0
    ? `Moving that player up adds $${added} to your cap, and you are $${-ledger.capSpace} short.` : null
}

/** Check cap legality for a roster in a cap year. */
export async function checkCapLegality(
  config: SalaryCapConfig,
  rosterId: string,
  capYear: number
): Promise<CapLegalityResult> {
  const ledger = await getOrCreateLedger(config, rosterId, capYear)
  const effectiveCap = getEffectiveCap(config, capYear, ledger.rolloverUsed)
  const totalHit = ledger.totalCapHit + ledger.deadMoneyHit
  const errors: string[] = []
  if (totalHit > effectiveCap) errors.push(`Over cap by ${totalHit - effectiveCap}`)
  if (config.capFloorEnabled && config.capFloorAmount != null && totalHit < config.capFloorAmount) {
    errors.push(`Under cap floor by ${config.capFloorAmount - totalHit}`)
  }
  return {
    legal: errors.length === 0,
    totalCapHit: ledger.totalCapHit,
    capSpace: ledger.capSpace,
    overBy: totalHit > effectiveCap ? totalHit - effectiveCap : undefined,
    underFloorBy:
      config.capFloorEnabled && config.capFloorAmount != null && totalHit < config.capFloorAmount
        ? config.capFloorAmount - totalHit
        : undefined,
    errors,
  }
}

/** Get current cap year (season). */
export function getCurrentCapYear(): number {
  return new Date().getFullYear()
}
