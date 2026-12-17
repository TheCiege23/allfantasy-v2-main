/**
 * Restricted free agency. While the offseason window is open a team can tender a player whose contract is ending:
 * next season's salary is set now, and any other team may offer a higher salary. The owner then matches it,
 * or lets the player go and takes the offering team's rookie pick. Silence past the deadline lets the player go.
 *
 * The tender is next season's contract row (status `tagged`, like a franchise tag), so cap totals, trades and cuts
 * already count it and carry it. Whoever holds that row is the owner, even after a trade. The `salary_cap_tenders`
 * row holds the offer. Every step runs in one serializable transaction and writes one event.
 */
import type { Prisma, SalaryCapTender } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isCommissioner } from '@/lib/commissioner/permissions'
import { loadNativeFuturePicks, lockNativeFuturePicks, parseInventoryPickId, transferNativeFuturePick } from '@/lib/league-trade-engine/nativeFuturePicks'
import { inventoryPickId } from '@/lib/league-trade-engine/futurePickInventory'
import { readPickTermsRecords } from '@/lib/league-trade-engine/pickTerms'
import { applyRedraftRosterMoves } from '@/lib/league-runtime/redraftRosterMoveSync'
import { addPlayerToRosterData, removePlayerFromRosterData, rosterContainsPlayer } from '@/lib/waiver-wire/roster-utils'
import { getEffectiveCap, getTotalCapHitForRoster, refreshContractLedgers } from './CapCalculationService'
import { canManageSalaryRoster, ContractMutationRefused, contractMutationFailure, ownedContractVersion, requireOwnedSalaryContract,
  type ContractMutationResult } from './ContractMutationGuard'
import { isFranchiseTagWindowOpen } from './FranchiseTagService'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { canTenderContract, contractYearChoices, tenderPrice, tenderRules, TENDER_OFFER_SOURCE, TENDER_SOURCE } from './contractTerms'
import { easternDayOf, tagWindowEndForDay } from './tagWindow'
import type { SalaryCapConfig } from './types'

type Tx = Prisma.TransactionClient
type Contract = Prisma.PlayerContractGetPayload<{}>

export type TenderNotice = {
  kind: 'offered' | 'matched' | 'moved' | 'offer_void'
  tenderId: string
  ownerRosterId: string
  offerRosterId: string
  playerName: string
  salary: number
  years: number
  matchDeadline: Date | null
  pickLabel: string | null
}
export type TenderResult = ContractMutationResult & { notice?: TenderNotice }

const MANAGER_ONLY = 'Only the team’s manager or the commissioner can do this'

async function mutate(work: (tx: Tx) => Promise<TenderNotice | undefined>): Promise<TenderResult> {
  try {
    const notice = await prisma.$transaction(work, { isolationLevel: 'Serializable', timeout: 20_000 })
    return notice ? { ok: true, notice } : { ok: true }
  } catch (error) {
    return contractMutationFailure(error)
  }
}

/** Tenders share the offseason window (and its closing day) with franchise tags. */
export function isTenderWindowOpen(config: SalaryCapConfig, league: Parameters<typeof isFranchiseTagWindowOpen>[1], now = new Date()): boolean {
  return tenderRules(config).enabled && isFranchiseTagWindowOpen({ ...config, franchiseTagEnabled: true }, league, now)
}

/** 11:59 PM Eastern, this many days from now. The nightly sweep settles it a few hours later. */
export function matchDeadline(days: number, now: Date): Date {
  return tagWindowEndForDay(easternDayOf(new Date(now.getTime() + days * 86_400_000)))!
}

/** "2032 round 1 pick" for a stored pick reference. */
export function pickLabel(ref: string | null): string | null {
  const pick = ref ? parseInventoryPickId(ref) : null
  return pick ? `${pick.season} round ${pick.round} pick` : null
}

async function rulesOf(tx: Tx, leagueId: string, now: Date, needsWindow: boolean) {
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId) throw new ContractMutationRefused('Salary cap rules are not available', 404)
  if (needsWindow) {
    const league = await tx.league.findUnique({ where: { id: leagueId }, select: { status: true, lifecycleState: true, settings: true } })
    if (!tenderRules(config).enabled) throw new ContractMutationRefused('This league does not use restricted free agency')
    if (!isTenderWindowOpen(config, league, now)) throw new ContractMutationRefused('The offseason window is closed')
  }
  return { config, season: config.season ?? now.getFullYear() }
}

/** The tender and the contract row it wrote. That row's roster is the owner: a trade moves it. */
async function loadTender(tx: Tx, config: SalaryCapConfig, tenderId: unknown) {
  const tender = typeof tenderId === 'string' && tenderId
    ? await tx.salaryCapTender.findFirst({ where: { id: tenderId, leagueId: config.leagueId, configId: config.configId } }) : null
  if (!tender) throw new ContractMutationRefused('That tender was not found', 404)
  const contract = await tx.playerContract.findFirst({ where: { id: tender.tenderContractId, leagueId: config.leagueId, configId: config.configId } })
  if (!contract || contract.status !== 'tagged') throw new ContractMutationRefused('That player is no longer tendered', 409)
  return { tender, contract }
}

async function moveTender(tx: Tx, tender: SalaryCapTender, data: Prisma.SalaryCapTenderUpdateManyMutationInput) {
  const changed = await tx.salaryCapTender.updateMany({ where: { id: tender.id, status: tender.status, updatedAt: tender.updatedAt }, data })
  if (changed.count !== 1) throw new ContractMutationRefused('That tender changed. Refresh and try again.', 409)
}

const record = (tx: Tx, config: SalaryCapConfig, eventType: string, metadata: Record<string, unknown>) =>
  tx.salaryCapEventLog.create({ data: { leagueId: config.leagueId, configId: config.configId, eventType, metadata: metadata as Prisma.InputJsonValue } })

/** Every season the salary covers must fit, counting this team's other open offers as if they all succeed. */
async function assertFits(tx: Tx, config: SalaryCapConfig, rosterId: string, deal: { from: number; years: number; salary: number; replaces?: number }, tenderId?: string) {
  const pending = await tx.salaryCapTender.findMany({
    where: { configId: config.configId, status: 'offered', offerRosterId: rosterId, ...(tenderId ? { id: { not: tenderId } } : {}) },
    select: { capYear: true, offerSalary: true, offerYears: true },
  })
  for (let year = deal.from; year < deal.from + deal.years; year++) {
    const [charges, ledger] = await Promise.all([
      getTotalCapHitForRoster(config, rosterId, year, tx),
      tx.salaryCapTeamLedger.findUnique({
        where: { configId_rosterId_capYear: { configId: config.configId, rosterId, capYear: year } }, select: { rolloverUsed: true },
      }),
    ])
    const promised = pending.filter(o => o.capYear <= year && year < o.capYear + (o.offerYears ?? 0)).reduce((sum, o) => sum + (o.offerSalary ?? 0), 0)
    const over = charges.totalCapHit + charges.deadMoneyHit + promised + deal.salary - (year === deal.from ? deal.replaces ?? 0 : 0)
      - getEffectiveCap(config, year, ledger?.rolloverUsed ?? 0)
    if (over > 0) throw new ContractMutationRefused(`That is $${over} over the ${year} cap`)
  }
}

/** The pick an offering team puts up: its own in that round when it still holds it, else another it holds there. */
async function compensationPick(tx: Tx, leagueId: string, rosterId: string, round: number): Promise<string | null> {
  if (!round) return null
  await lockNativeFuturePicks(tx, leagueId)
  const inventory = await loadNativeFuturePicks(leagueId, tx)
  if (!inventory) throw new ContractMutationRefused('AllFantasy does not track this league’s future picks, so a pick cannot be offered. The commissioner can set compensation to no pick.')
  const season = inventory.seasons[0]
  const [league, offers] = await Promise.all([
    tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    tx.salaryCapTender.findMany({ where: { leagueId, status: 'offered', offerPickRef: { not: null } }, select: { offerPickRef: true } }),
  ])
  // A pick already promised to another tender, or carrying trade conditions, cannot be put up.
  const taken = new Set([...offers.map(o => o.offerPickRef), ...Object.keys(readPickTermsRecords(league?.settings))])
  const held = inventory.picks.filter(p => p.season === season && p.round === round && p.ownerTeamId === rosterId && !taken.has(inventoryPickId(p)))
  const pick = held.find(p => p.originalTeamId === rosterId) ?? held[0]
  if (!pick) throw new ContractMutationRefused(`You need a free ${season} round ${round} pick to make an offer`)
  return inventoryPickId(pick)
}

export function placeTender(leagueId: string, contractId: string, actorUserId: string, now = new Date()): Promise<TenderResult> {
  return mutate(async tx => {
    const { config, contract } = await requireOwnedSalaryContract(tx, leagueId, contractId, actorUserId)
    const { season } = await rulesOf(tx, leagueId, now, true)
    if (!canTenderContract(contract, season)) throw new ContractMutationRefused('Only a contract ending this season, with no tag, option or tender, can be tendered')
    const capYear = season + 1
    const salary = tenderPrice(config, contract.salary)
    await assertFits(tx, config, contract.rosterId, { from: capYear, years: 1, salary })
    const changed = await tx.playerContract.updateMany({ where: ownedContractVersion(contract), data: { franchiseTagAt: now } })
    if (changed.count !== 1) throw new ContractMutationRefused('Contract changed; refresh and try again', 409)
    const next = await tx.playerContract.create({ data: {
      leagueId, configId: config.configId, rosterId: contract.rosterId, playerId: contract.playerId, playerName: contract.playerName,
      position: contract.position, salary, yearSigned: capYear, yearsTotal: 1, contractYear: 1, status: 'tagged', source: TENDER_SOURCE, franchiseTagAt: now,
    } })
    const tender = await tx.salaryCapTender.create({ data: { leagueId, configId: config.configId, capYear, rosterId: contract.rosterId,
      playerId: contract.playerId, playerName: contract.playerName, position: contract.position, contractId, tenderContractId: next.id,
      salary, compensationRound: tenderRules(config).compensationRound } })
    await refreshContractLedgers(tx, config, contract.rosterId, capYear, 1)
    await record(tx, config, 'rfa_tender', { tenderId: tender.id, rosterId: contract.rosterId, playerId: contract.playerId, capYear, salary, by: actorUserId })
    return undefined
  })
}

/** Take a tender back before anyone offers. The contract ends as it would have. */
export function withdrawTender(leagueId: string, tenderId: unknown, actorUserId: string, now = new Date()): Promise<TenderResult> {
  return mutate(async tx => {
    const { config } = await rulesOf(tx, leagueId, now, true)
    const { tender, contract } = await loadTender(tx, config, tenderId)
    if (!await canManageSalaryRoster(tx, leagueId, contract.rosterId, actorUserId)) throw new ContractMutationRefused(MANAGER_ONLY, 403)
    if (tender.status !== 'open') throw new ContractMutationRefused('An offer has been made, so the tender stands', 409)
    await moveTender(tx, tender, { status: 'withdrawn', resolvedAt: now })
    await tx.playerContract.update({ where: { id: contract.id }, data: { status: 'expired' } })
    await tx.playerContract.updateMany({ where: { id: tender.contractId, leagueId, configId: config.configId }, data: { franchiseTagAt: null } })
    await refreshContractLedgers(tx, config, contract.rosterId, tender.capYear, 1)
    await record(tx, config, 'rfa_withdrawn', { tenderId: tender.id, rosterId: contract.rosterId, playerId: tender.playerId, by: actorUserId })
    return undefined
  })
}

export function offerOnTender(
  leagueId: string, input: { tenderId: unknown; rosterId: unknown; salary: unknown; years: unknown }, actorUserId: string, now = new Date(),
): Promise<TenderResult> {
  return mutate(async tx => {
    const { config } = await rulesOf(tx, leagueId, now, true)
    const { tender, contract } = await loadTender(tx, config, input.tenderId)
    const { rosterId, salary, years } = input
    if (typeof rosterId !== 'string' || !await tx.roster.findFirst({ where: { id: rosterId, leagueId }, select: { id: true } })) {
      throw new ContractMutationRefused('That team is not in this league', 404)
    }
    if (!await canManageSalaryRoster(tx, leagueId, rosterId, actorUserId)) throw new ContractMutationRefused(MANAGER_ONLY, 403)
    if (rosterId === contract.rosterId) throw new ContractMutationRefused('This player is already yours')
    if (tender.status !== 'open') throw new ContractMutationRefused('Another offer is already being decided', 409)
    if (typeof salary !== 'number' || !Number.isSafeInteger(salary) || salary <= contract.salary) {
      throw new ContractMutationRefused(`Offer a whole-dollar salary above $${contract.salary}`)
    }
    if (typeof years !== 'number' || !contractYearChoices(config).includes(years)) {
      throw new ContractMutationRefused(`Contract length must be ${config.contractMinYears} to ${config.contractMaxYears} seasons`)
    }
    await assertFits(tx, config, rosterId, { from: tender.capYear, years, salary })
    const offerPickRef = await compensationPick(tx, leagueId, rosterId, tender.compensationRound)
    const deadline = matchDeadline(tenderRules(config).matchDays, now)
    const offer = { offerRosterId: rosterId, offerSalary: salary, offerYears: years, offerPickRef, offeredAt: now, matchDeadline: deadline }
    await moveTender(tx, tender, { status: 'offered', ...offer })
    await record(tx, config, 'rfa_offer', { tenderId: tender.id, playerId: tender.playerId, ownerRosterId: contract.rosterId, ...offer, by: actorUserId })
    return noticeOf('offered', { ...tender, ...offer }, contract)
  })
}

function noticeOf(kind: TenderNotice['kind'], tender: SalaryCapTender, contract: Contract): TenderNotice {
  return { kind, tenderId: tender.id, ownerRosterId: contract.rosterId, offerRosterId: tender.offerRosterId!, playerName: tender.playerName?.trim() || 'The player',
    salary: tender.offerSalary!, years: tender.offerYears!, matchDeadline: tender.matchDeadline, pickLabel: pickLabel(tender.offerPickRef) }
}

const CLEARED_OFFER = { status: 'open', offerRosterId: null, offerSalary: null, offerYears: null, offerPickRef: null, offeredAt: null, matchDeadline: null }

/** Drop the offer and leave the player on the tender. Used when the offering team can no longer honor it. */
async function voidOffer(tx: Tx, config: SalaryCapConfig, tender: SalaryCapTender, contract: Contract, reason: string, by: string | null) {
  await moveTender(tx, tender, CLEARED_OFFER)
  await record(tx, config, 'rfa_offer_void', { tenderId: tender.id, playerId: tender.playerId, offerRosterId: tender.offerRosterId, reason, by })
  return noticeOf('offer_void', tender, contract)
}

async function keepPlayer(tx: Tx, config: SalaryCapConfig, tender: SalaryCapTender, contract: Contract, now: Date, by: string) {
  const [salary, years] = [tender.offerSalary!, tender.offerYears!]
  await assertFits(tx, config, contract.rosterId, { from: tender.capYear, years, salary, replaces: contract.salary })
  await moveTender(tx, tender, { status: 'matched', resolvedAt: now })
  await tx.playerContract.update({ where: { id: contract.id }, data: { salary, yearsTotal: years, source: TENDER_OFFER_SOURCE } })
  await refreshContractLedgers(tx, config, contract.rosterId, tender.capYear, years)
  await record(tx, config, 'rfa_matched', { tenderId: tender.id, playerId: tender.playerId, rosterId: contract.rosterId, salary, years, by })
  return noticeOf('matched', tender, contract)
}

/** The player, next season's contract and the pick all change hands together. This season's contract stays on the old
 * team's books, so the season being closed still costs what it cost. */
async function letPlayerGo(tx: Tx, config: SalaryCapConfig, tender: SalaryCapTender, contract: Contract, now: Date, by: string | null) {
  const { leagueId } = config
  const [from, to, salary, years] = [contract.rosterId, tender.offerRosterId!, tender.offerSalary!, tender.offerYears!]
  const rosters = await tx.roster.findMany({ where: { leagueId, id: { in: [from, to] } }, select: { id: true, playerData: true } })
  const [seller, buyer] = [rosters.find(r => r.id === from), rosters.find(r => r.id === to)]
  const broken = (reason: string) => voidOffer(tx, config, tender, contract, reason, by)
  if (from === to) return broken('The offering team already holds the player')
  if (!seller || !buyer) return broken('The offering team is no longer in the league')
  if (!rosterContainsPlayer(seller.playerData, tender.playerId)) return broken('The player is no longer on the tendering team')
  try {
    await assertFits(tx, config, to, { from: tender.capYear, years, salary }, tender.id)
  } catch (error) {
    if (error instanceof ContractMutationRefused) return broken(error.message)
    throw error
  }
  if (tender.offerPickRef) {
    await lockNativeFuturePicks(tx, leagueId)
    if ((await loadNativeFuturePicks(leagueId, tx))?.ownerByPickId.get(tender.offerPickRef) !== to) return broken('The offered pick is gone')
    await transferNativeFuturePick(tx, { leagueId, ref: tender.offerPickRef, fromRosterId: to, toRosterId: from, now })
  }
  await moveTender(tx, tender, { status: 'moved', resolvedAt: now })
  await tx.playerContract.update({ where: { id: contract.id }, data: { rosterId: to, salary, yearsTotal: years, source: TENDER_OFFER_SOURCE } })
  const after = new Map<string, unknown>([
    [from, removePlayerFromRosterData(seller.playerData, tender.playerId)],
    [to, addPlayerToRosterData(buyer.playerData ?? { players: [] }, tender.playerId)],
  ])
  for (const [id, playerData] of after) await tx.roster.update({ where: { id }, data: { playerData: playerData as Prisma.InputJsonValue } })
  await applyRedraftRosterMoves(tx, { leagueId, acquisitionType: 'free_agent',
    moves: [{ playerId: tender.playerId, fromRosterId: from, toRosterId: to }], playerDataByRoster: after })
  await refreshContractLedgers(tx, config, from, tender.capYear, 1)
  await refreshContractLedgers(tx, config, to, tender.capYear, years)
  await record(tx, config, 'rfa_moved', { tenderId: tender.id, playerId: tender.playerId, fromRosterId: from, toRosterId: to, salary, years,
    pick: tender.offerPickRef, by })
  return noticeOf('moved', tender, contract)
}

export function answerTenderOffer(leagueId: string, tenderId: unknown, match: boolean, actorUserId: string, now = new Date()): Promise<TenderResult> {
  return mutate(async tx => {
    const { config } = await rulesOf(tx, leagueId, now, false)
    const { tender, contract } = await loadTender(tx, config, tenderId)
    if (!await canManageSalaryRoster(tx, leagueId, contract.rosterId, actorUserId)) throw new ContractMutationRefused(MANAGER_ONLY, 403)
    if (tender.status !== 'offered') throw new ContractMutationRefused('There is no offer to answer', 409)
    if (!match) return letPlayerGo(tx, config, tender, contract, now, actorUserId)
    if (tender.matchDeadline! <= now) throw new ContractMutationRefused('The time to match this offer has passed', 409)
    return keepPlayer(tx, config, tender, contract, now, actorUserId)
  })
}

/** Commissioner only: throw out an offer made by mistake, before it is settled. */
export function cancelTenderOffer(leagueId: string, tenderId: unknown, actorUserId: string, now = new Date()): Promise<TenderResult> {
  return mutate(async tx => {
    if (!actorUserId || !await isCommissioner(leagueId, actorUserId, tx)) throw new ContractMutationRefused('Only the commissioner can cancel an offer', 403)
    const { config } = await rulesOf(tx, leagueId, now, false)
    const { tender, contract } = await loadTender(tx, config, tenderId)
    if (tender.status !== 'offered') throw new ContractMutationRefused('There is no offer to cancel', 409)
    return voidOffer(tx, config, tender, contract, 'Cancelled by the commissioner', actorUserId)
  })
}

/** An offer whose player was cut since can never settle. Close it rather than retry it every night. */
async function settlePastDeadline(tx: Tx, config: SalaryCapConfig, tender: SalaryCapTender, now: Date) {
  const contract = await tx.playerContract.findFirst({ where: { id: tender.tenderContractId, status: 'tagged' } })
  if (contract) return letPlayerGo(tx, config, tender, contract, now, null)
  await moveTender(tx, tender, { status: 'closed', resolvedAt: now })
  return undefined
}

/** Offers whose deadline passed unanswered: the player moves. Safe to run any number of times. */
export async function settleDueTenderOffers(leagueId: string, now = new Date()): Promise<{ notices: TenderNotice[]; failed: number }> {
  const due = await prisma.salaryCapTender.findMany({ where: { leagueId, status: 'offered', matchDeadline: { lte: now } }, orderBy: { matchDeadline: 'asc' }, select: { id: true } })
  const notices: TenderNotice[] = []
  let failed = 0
  for (const { id } of due) {
    const result = await mutate(async tx => {
      const { config } = await rulesOf(tx, leagueId, now, false)
      const tender = await tx.salaryCapTender.findFirst({ where: { id, status: 'offered', matchDeadline: { lte: now } } })
      return tender ? settlePastDeadline(tx, config, tender, now) : undefined
    })
    if (!result.ok) failed++
    else if (result.notice) notices.push(result.notice)
  }
  return { notices, failed }
}

/** Offers an owner can still match. The league cannot start a new season over them. */
export function countOpenTenderOffers(leagueId: string, now = new Date(), db: Tx | typeof prisma = prisma): Promise<number> {
  return db.salaryCapTender.count({ where: { leagueId, status: 'offered', matchDeadline: { gt: now } } })
}

/** Inside the renewal: settle what is due, refuse while an owner can still match. */
export async function settleTendersForRenewal(tx: Tx, config: SalaryCapConfig, now = new Date()): Promise<void> {
  if (await countOpenTenderOffers(config.leagueId, now, tx)) throw new ContractMutationRefused(OPEN_OFFERS_BLOCK_RENEWAL, 409)
  const due = await tx.salaryCapTender.findMany({ where: { leagueId: config.leagueId, status: 'offered' }, orderBy: { matchDeadline: 'asc' } })
  for (const tender of due) await settlePastDeadline(tx, config, tender, now)
}
export const OPEN_OFFERS_BLOCK_RENEWAL = 'A restricted free agent offer is waiting for an answer. Settle it on the Contracts tab before renewing.'

/** The new season has started: tendered players are now on ordinary contracts. */
export async function activateTenderedContracts(tx: Tx, configId: string, season: number): Promise<void> {
  const open = await tx.salaryCapTender.findMany({ where: { configId, status: 'open', capYear: { lte: season } }, select: { id: true, tenderContractId: true } })
  if (open.length) {
    const live = await tx.playerContract.findMany({ where: { id: { in: open.map(t => t.tenderContractId) }, status: 'tagged' }, select: { id: true } })
    const signed = new Set(live.map(c => c.id))
    for (const [status, rows] of [['signed', open.filter(t => signed.has(t.tenderContractId))], ['closed', open.filter(t => !signed.has(t.tenderContractId))]] as const) {
      await tx.salaryCapTender.updateMany({ where: { id: { in: rows.map(t => t.id) } }, data: { status, resolvedAt: new Date() } })
    }
  }
  await tx.playerContract.updateMany({
    where: { configId, status: 'tagged', source: { in: [TENDER_SOURCE, TENDER_OFFER_SOURCE] }, yearSigned: { lte: season } },
    data: { status: 'active', franchiseTagAt: null },
  })
}
