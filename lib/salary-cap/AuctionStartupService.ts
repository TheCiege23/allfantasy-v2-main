import { getEffectiveCap } from './CapCalculationService'
/** Salary Cap startup sales and their reversals share the draft's transaction. */
import type { DraftPick, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { getOrCreateLedger, refreshContractLedgers } from './CapCalculationService'
import { defaultAuctionYears, resolveContractYears, salaryForBid } from './contractTerms'

export class AuctionContractRefused extends Error {}

export function validAuctionPlayerId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && !!value.trim() && value.trim() === value
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export async function initializeStartupLedgers(leagueId: string): Promise<{ ok: boolean; error?: string }> {
  const config = await getSalaryCapConfig(leagueId)
  if (!config?.configId) return { ok: false, error: 'Save the Salary Cap rules before drafting.' }
  const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true } })
  const capYear = config.season ?? new Date().getFullYear()
  for (const roster of rosters) await getOrCreateLedger(config, roster.id, capYear)
  return { ok: true }
}

/** Called only for the pick just inserted after claiming the current session version. */
export async function signStartupAuctionPick(
  tx: Prisma.TransactionClient, leagueId: string, pick: DraftPick, contractYears?: number, rookie = false, remainingSlots = 0,
): Promise<{ salary: number; years: number }> {
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId || (rookie ? config.futureDraftType !== 'auction' : config.startupDraftType !== 'auction')) {
    throw new AuctionContractRefused('Review the Salary Cap auction rules before closing this sale.')
  }
  const { rosterId, playerId, amount } = pick
  if (!validAuctionPlayerId(playerId)) throw new AuctionContractRefused('This auction player needs a player ID before signing.')
  if (amount == null || !Number.isSafeInteger(amount) || amount < Math.max(1, config.minimumSalary)) {
    throw new AuctionContractRefused('The winning bid is below the minimum salary.')
  }
  const rookieTerm = Math.max(config.contractMinYears, Math.min(config.contractMaxYears,
    config.rookieContractYears + (amount >= getEffectiveCap(config, config.season ?? new Date().getFullYear(), 0) * 0.05 ? 1 : amount >= getEffectiveCap(config, config.season ?? new Date().getFullYear(), 0) * 0.025 ? 0 : -1)))
  const years = rookie ? rookieTerm : resolveContractYears(config, contractYears, defaultAuctionYears(config))
  if (years == null || years < 1 || years > config.contractMaxYears || years > 10 || config.auctionHoldback < 0) {
    throw new AuctionContractRefused('Review contract terms and auction holdback before closing this sale.')
  }
  const salary = salaryForBid(config, amount, years)
  const capYear = config.season ?? new Date().getFullYear()
  const roster = await tx.roster.findFirst({ where: { id: rosterId, leagueId }, select: { playerData: true } })
  if (!roster) throw new AuctionContractRefused('The winning roster does not belong to this league.')
  const commitments = await tx.playerContract.findMany({
    where: { leagueId, playerId, status: { in: ['active', 'tagged', 'option_exercised'] },
      yearSigned: { lt: capYear + years } },
    select: { yearSigned: true, yearsTotal: true },
  })
  if (commitments.some(c => c.yearSigned + c.yearsTotal > capYear)) {
    throw new AuctionContractRefused('This player already has a contract covering the auction term.')
  }
  const link = { draftPickId: pick.id, draftSessionId: pick.sessionId, draftPickOverall: pick.overall }
  const contract = await tx.playerContract.create({ data: {
    leagueId, configId: config.configId, rosterId, playerId, playerName: pick.playerName, position: pick.position,
    salary, yearsTotal: years, yearSigned: capYear, source: rookie ? 'rookie_draft' : 'startup_auction', metadata: { ...link, rookieDraft: rookie },
  } })
  for (let offset = 0; offset < years; offset++) {
    const ledger = await getOrCreateLedger(config, rosterId, capYear + offset, tx)
    if (ledger.capSpace < 0) throw new AuctionContractRefused(`The sale exceeds the ${ledger.capYear} salary cap.`)
    if (!offset && ledger.capSpace - (rookie ? 0 : config.auctionHoldback) < remainingSlots * Math.max(1, config.minimumSalary) && remainingSlots > 0) {
      throw new AuctionContractRefused('The sale must leave enough cap space for every remaining roster slot and holdback.')
    }
    if (!rookie && !offset && ledger.capSpace < config.auctionHoldback) {
      throw new AuctionContractRefused(`The sale must leave ${config.auctionHoldback} in auction holdback.`)
    }
  }
  const receipt = { ...(rookie ? { rookie: true } : {}), contractId: contract.id, capYear, years, configId: config.configId, salary }
  await tx.draftPick.update({ where: { id: pick.id }, data: {
    pickMetadata: { ...object(pick.pickMetadata), salaryCap: receipt } as Prisma.InputJsonObject,
  } })
  const data = object(roster.playerData)
  const previous = Array.isArray(data.draftPicks) ? data.draftPicks : []
  await tx.roster.update({ where: { id: rosterId }, data: { playerData: {
    ...data, draftPicks: [...previous, { playerId, playerName: pick.playerName, position: pick.position,
      team: pick.team, byeWeek: pick.byeWeek, draftPickId: pick.id }],
  } as Prisma.InputJsonObject } })
  await tx.salaryCapEventLog.create({ data: {
    leagueId, configId: config.configId, eventType: 'contract_signed',
    metadata: { ...receipt, ...link, rosterId, playerId, bid: amount, source: 'startup_auction' },
  } })
  return { salary, years }
}

/** Release only unchanged contracts belonging to these exact sales. Never infer ownership from a name. */
export async function reverseStartupAuctionPicks(
  tx: Prisma.TransactionClient, leagueId: string, picks: DraftPick[], reason: 'undo_pick' | 'reset_draft',
) {
  const linked = picks.filter(p => object(p.pickMetadata).salaryCap != null)
  if (!linked.length) return
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId) throw new AuctionContractRefused('Review missing Salary Cap rules before undoing sales.')
  const capYear = config.season ?? new Date().getFullYear()
  const teams = new Map<string, { years: number; ids: Set<string> }>()
  const matches: Prisma.PlayerContractWhereInput[] = []
  const events: Prisma.SalaryCapEventLogCreateManyInput[] = []
  for (const pick of linked) {
    const receipt = object(object(pick.pickMetadata).salaryCap)
    const { contractId, years, configId, capYear: signed } = receipt
    // Sales closed before bid discounts existed signed for the full bid and recorded no salary.
    const salary = receipt.salary ?? pick.amount
    if (typeof contractId !== 'string' || configId !== config.configId || signed !== capYear ||
      typeof years !== 'number' || !Number.isSafeInteger(years) || years < 1 || years > 10 || !pick.playerId || typeof salary !== 'number' || !Number.isSafeInteger(salary)) {
      throw new AuctionContractRefused('Review the auction contract receipt before undoing this sale.')
    }
    matches.push({
      id: contractId, leagueId, configId, rosterId: pick.rosterId, playerId: pick.playerId,
      salary, yearsTotal: years, yearSigned: capYear, contractYear: 1, source: receipt.rookie === true ? 'rookie_draft' : 'startup_auction',
      status: 'active', franchiseTagAt: null, optionExercisedAt: null, cutAt: null,
      AND: [{ metadata: { path: ['draftPickId'], equals: pick.id } },
        { metadata: { path: ['draftSessionId'], equals: pick.sessionId } }],
    })
    const team = teams.get(pick.rosterId) ?? { years: 0, ids: new Set<string>() }
    team.ids.add(pick.id)
    team.years = Math.max(team.years, years)
    teams.set(pick.rosterId, team)
    events.push({ leagueId, configId, eventType: 'auction_sale_reversed',
      metadata: { contractId, reason, draftPickId: pick.id, draftSessionId: pick.sessionId,
        rosterId: pick.rosterId, playerId: pick.playerId, salary, capYear, years },
    })
  }
  // Reset may reverse hundreds of sales. Match every signed term and abort the whole reset on drift.
  const removed = await tx.playerContract.deleteMany({ where: { OR: matches } })
  if (removed.count !== linked.length) throw new AuctionContractRefused('The auction contract changed. Review it before undoing this sale.')
  await tx.salaryCapEventLog.createMany({ data: events })
  for (const [rosterId, team] of teams) {
    const roster = await tx.roster.findFirstOrThrow({ where: { id: rosterId, leagueId }, select: { playerData: true } })
    const data = object(roster.playerData)
    if (Array.isArray(data.draftPicks)) {
      const draftPicks = data.draftPicks.filter(p => !team.ids.has(String(object(p).draftPickId)))
      await tx.roster.update({ where: { id: rosterId }, data: { playerData: { ...data, draftPicks } as Prisma.InputJsonObject } })
    }
    await refreshContractLedgers(tx, config, rosterId, capYear, team.years)
  }
}
