import type { Prisma } from '@prisma/client'
import { getEffectiveCap, refreshContractLedgers } from './CapCalculationService'
import { rookiePrice } from './financialPolicy'
/**
 * Rookie contract assignment from draft slot (PROMPT 339). Deterministic only.
 * Uses SnakeSalaryScaleEngine for sport-aware, league-configurable salary assignment.
 *
 * Salary curve rules (adapted from contract-dynasty best practices):
 *   1.01 = highest salary (e.g., $45 for NFL)
 *   Decreasing by pick slot using configured curve (steep, linear, exponential, flat)
 *   Later rounds are cheaper — round 2+ picks cost progressively less
 *   Minimum salary floor enforced for all picks
 */

import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { getSalaryForPick, getDefaultSnakeSalaryConfig, type SnakeSalaryScaleConfig } from './SnakeSalaryScaleEngine'

const DEFAULT_TEAM_COUNT = 12
const DEFAULT_DRAFT_ROUNDS = 15

/**
 * Load snake salary scale config for a league from DB.
 * Falls back to sport-aware defaults if no custom config is stored.
 */
async function getSnakeSalaryScaleConfig(
  leagueId: string,
  sport: string,
  teamCount: number,
  draftRounds: number,
  db: Prisma.TransactionClient,
): Promise<SnakeSalaryScaleConfig> {
  try {
    const tables = await db.$queryRaw<Array<{ present: boolean }>>`SELECT to_regclass('snake_salary_scale_configs') IS NOT NULL AS present`
    if (!tables[0]?.present) return getDefaultSnakeSalaryConfig(sport, teamCount, draftRounds)
    const row = await db.$queryRaw<
      Array<{
        curveType: string
        totalCap: number
        maxSalary: number
        minSalary: number
        draftRounds: number
        teamCount: number
        contractYearsByRound: unknown
        customScale: unknown
      }>
    >`
      SELECT "curveType", "totalCap", "maxSalary", "minSalary", "draftRounds",
             "teamCount", "contractYearsByRound", "customScale"
      FROM "snake_salary_scale_configs"
      WHERE "leagueId" = ${leagueId}
      LIMIT 1
    `
    if (row.length > 0) {
      const r = row[0]
      const cyr =
        r.contractYearsByRound && typeof r.contractYearsByRound === 'object'
          ? (r.contractYearsByRound as Record<number, number>)
          : {}
      const cs =
        r.customScale && typeof r.customScale === 'object'
          ? (r.customScale as Record<number, number>)
          : undefined
      return {
        totalCap: Number(r.totalCap),
        teamCount: Number(r.teamCount) || teamCount,
        draftRounds: Number(r.draftRounds) || draftRounds,
        curveType: (r.curveType as SnakeSalaryScaleConfig['curveType']) ?? 'steep',
        minSalary: Number(r.minSalary),
        maxSalary: Number(r.maxSalary),
        contractYearsByRound: cyr,
        customScale: cs,
      }
    }
  } catch {
    // snake_salary_scale_configs table may not exist yet — fall through to defaults
  }
  return getDefaultSnakeSalaryConfig(sport, teamCount, draftRounds)
}

/** A rookie / snake-draft slot's contract: what `assignRookieContract` writes for that pick. */
export type RookieSlotTerms = { salary: number; years: number }

/**
 * The league's rookie-contract terms, loaded once: config, team count and salary scale. `termsFor`
 * is then pure, so the draft room can show every slot's salary and it is the SAME number the
 * contract is written with — both go through this function.
 *
 * Null when the league has no salary-cap config.
 */
export async function loadRookieContractTerms(
  leagueId: string,
  draftRounds = DEFAULT_DRAFT_ROUNDS,
  rookieDraft = false,
  db: Prisma.TransactionClient = prisma,
): Promise<{
  configId: string
  teamCount: number
  startupDraftType: string
  termsFor: (draftSlot: number, capYear?: number) => RookieSlotTerms
} | null> {
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config) return null

  // Load league team count from leagueSettings or fall back to default
  let teamCount = DEFAULT_TEAM_COUNT
  try {
    const league = await db.league.findUnique({
      where: { id: leagueId },
      select: { leagueSize: true },
    })
    if (league?.leagueSize) teamCount = league.leagueSize
  } catch {
    // Use default
  }

  const scaleConfig = await getSnakeSalaryScaleConfig(
    leagueId,
    String(config.sport),
    teamCount,
    draftRounds, db,
  )

  const minimum = Math.max(config.minimumSalary, scaleConfig.minSalary)
  // Price the most expensive slot in each round so even a team always picking first can fit.
  const maxRosterSpend = Array.from({ length: scaleConfig.draftRounds }, (_, index) =>
    Math.max(minimum, Math.round(getSalaryForPick(index * scaleConfig.teamCount + 1, scaleConfig).salary)),
  ).reduce((sum, salary) => sum + salary, 0)
  const minimumSpend = minimum * scaleConfig.draftRounds
  const scale = !scaleConfig.customScale && maxRosterSpend > config.startupCap
    ? Math.max(0, (config.startupCap - minimumSpend) / (maxRosterSpend - minimumSpend || 1))
    : 1

  return {
    configId: config.configId,
    teamCount,
    startupDraftType: String(config.startupDraftType),
    termsFor: (draftSlot: number, capYear?: number) => {
      if (rookieDraft && !scaleConfig.customScale && config.rookieContractYears > 0) {
        return rookiePrice(config, getEffectiveCap(config, capYear ?? config.season ?? new Date().getFullYear(), 0), draftSlot, teamCount, draftRounds)
      }
      const { salary, contractYears } = getSalaryForPick(draftSlot, scaleConfig)
      const years = Math.max(config.contractMinYears ?? 1, Math.min(config.contractMaxYears ?? 10, contractYears))
      // Enforce minimum salary from league config
      return { salary: minimum + Math.floor(Math.max(0, Math.round(salary) - minimum) * scale), years }
    },
  }
}

/**
 * Assign rookie/snake-draft contract after draft pick.
 * Creates a PlayerContract with league-specific rookie years and slot salary
 * from the sport-aware snake salary scale.
 *
 * @param draftSlot - Overall pick number (1-based, e.g. 1.01 = slot 1)
 */
export async function assignRookieContract(
  leagueId: string,
  rosterId: string,
  playerId: string,
  playerName: string | null,
  position: string | null,
  draftSlot: number,
  capYear: number,
  draftRounds?: number,
  rookieDraft?: boolean,
  db: Prisma.TransactionClient = prisma,
): Promise<{ ok: boolean; contractId?: string; salary?: number; contractYears?: number; error?: string }> {
  const terms = await loadRookieContractTerms(leagueId, draftRounds, rookieDraft, db)
  if (!terms) return { ok: false, error: 'Not a salary cap league' }
  const { salary: finalSalary, years } = terms.termsFor(draftSlot, capYear)
  const round = Math.ceil(draftSlot / terms.teamCount)

  const c = await db.playerContract.create({
    data: {
      leagueId,
      configId: terms.configId,
      rosterId,
      playerId,
      playerName,
      position,
      salary: finalSalary,
      yearsTotal: years,
      yearSigned: capYear,
      contractYear: 1,
      status: 'active',
      source: rookieDraft === false ? 'startup_snake' : 'rookie_draft',
      /*
       * PlayerContract has no draftPickOverall / draftRound / contractSource columns. They were
       * spread in here behind `typeof prisma.playerContract.create === 'function'`, which is always
       * true, so Prisma rejected every rookie contract (#1928 → 2026-11). The pick goes in
       * `metadata`, the model's own place for it; `source` already says rookie_draft.
       */
      metadata: { draftPickOverall: draftSlot, draftRound: round, ...(rookieDraft != null ? { rookieDraft } : {}) },
    },
  })
  return { ok: true, contractId: c.id, salary: finalSalary, contractYears: years }
}

/**
 * The contract follows the pick. Until 2026-11 no rookie contract was ever written (see the create
 * above), so undo, reset and the commissioner pick editor never had one to clean up; once the write
 * works, a pick taken back would otherwise leave its salary counting against that team's cap.
 *
 * A pick's contract is found by league, team, player and `source: 'rookie_draft'`, plus the pick
 * number in `metadata`. The player is part of the key because a league's next rookie draft reuses
 * pick numbers. Contracts signed before this fix have no pick number and are never matched.
 */
type RookieContractDb = Prisma.TransactionClient
type RookiePickRef = { overall: number; rosterId: string | null; playerId: string | null }

/** The playerId a pick's contract is signed under — the pick's player, or a slot placeholder. */
export function rookieContractPlayerId(playerId: string | null | undefined, overall: number): string {
  const id = typeof playerId === 'string' ? playerId.trim() : ''
  return id || `draft-${overall}`
}

function rookieContractWhere(leagueId: string, pick: RookiePickRef) {
  return {
    leagueId,
    rosterId: pick.rosterId ?? '',
    playerId: rookieContractPlayerId(pick.playerId, pick.overall),
    source: { in: ['rookie_draft', 'startup_snake'] },
    metadata: { path: ['draftPickOverall'], equals: pick.overall },
  }
}

/** Undo, reset, or the editor clearing / replacing a pick: its contract goes with it. */
export async function removeRookieDraftContract(db: RookieContractDb, leagueId: string, pick: RookiePickRef): Promise<number> {
  if (!pick.rosterId) return 0
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config?.configId || !config.season) return 0
  const res = await db.playerContract.deleteMany({ where: { ...rookieContractWhere(leagueId, pick),
    yearSigned: config.season, status: 'active', contractYear: 1 } })
  if (res.count) await refreshContractLedgers(db, config, pick.rosterId, config.season, config.contractMaxYears)
  return res.count
}

/** The editor moving a made pick to another team: its contract moves with it. */
export async function moveRookieDraftContract(
  db: RookieContractDb,
  leagueId: string,
  pick: RookiePickRef,
  newRosterId: string,
): Promise<number> {
  if (!pick.rosterId) return 0
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config?.configId || !config.season) return 0
  const res = await db.playerContract.updateMany({ where: { ...rookieContractWhere(leagueId, pick),
    yearSigned: config.season, status: 'active', contractYear: 1 }, data: { rosterId: newRosterId } })
  if (res.count !== 1) throw new Error('Salary cap contract cannot be transferred.')
  await refreshContractLedgers(db, config, pick.rosterId, config.season, config.contractMaxYears)
  await refreshContractLedgers(db, config, newRosterId, config.season, config.contractMaxYears, true)
  return res.count
}

/** Sign inside the transaction that owns this selection. */
export async function signRookieContractForPick(input: {
  leagueId: string
  rosterId: string | null
  playerId: string | null
  playerName: string
  position: string | null
  overall: number
  draftRounds?: number
  rookieDraft?: boolean
}, tx?: Prisma.TransactionClient): Promise<Awaited<ReturnType<typeof assignRookieContract>> | null> {
  const capConfig = await getSalaryCapConfig(input.leagueId, tx)
  if (!capConfig) return null
  if (!input.rookieDraft && capConfig.startupDraftType !== 'snake') {
    if (tx) throw new Error('Salary cap draft method does not match the active board.')
    return null
  }
  if (!input.rosterId && !tx) return null
  if (!input.rosterId || !capConfig.configId || !input.playerId?.trim()) throw new Error('Salary cap requires saved rules, a roster and a player ID.')
  const year = capConfig.season ?? new Date().getFullYear()
  if (tx) {
    await tx.$queryRaw`SELECT id FROM salary_cap_league_configs WHERE "leagueId" = ${input.leagueId} FOR UPDATE`
    if (!await tx.roster.findFirst({ where: { leagueId: input.leagueId, id: input.rosterId }, select: { id: true } }))
      throw new Error('Salary cap roster is missing.')
    const prior = await tx.playerContract.findMany({ where: { configId: capConfig.configId, playerId: input.playerId,
      status: { in: ['active','tagged','option_exercised'] } }, select: { yearSigned: true, yearsTotal: true } })
    if (prior.some(c => c.yearSigned + c.yearsTotal > year)) throw new Error('Salary cap contract already exists.')
  }
  const result = await assignRookieContract(input.leagueId, input.rosterId, input.playerId.trim(), input.playerName.trim(),
    input.position, input.overall, year, input.draftRounds, input.rookieDraft, tx)
  if (!result.ok || !result.contractYears) throw new Error('Salary cap contract could not be signed.')
  if (tx) {
    await refreshContractLedgers(tx, capConfig, input.rosterId, year, result.contractYears, true)
    await tx.salaryCapEventLog.create({ data: { leagueId: input.leagueId, configId: capConfig.configId,
      eventType: 'contract_signed', metadata: { contractId: result.contractId, overall: input.overall, capYear: year, salary: result.salary, years: result.contractYears } } })
  }
  return result
}
