import { hasPlayerCopy } from '../draftInventory'
import { applyKeeperBudgetDeductions, auctionKeeperPositionsByRoster, auctionKeeperSpotsByRoster, readAuctionKeepers } from '@/lib/keeper/auctionKeeperCost'
import { enqueueFinalization } from '../finalizationJob'
import { loadRookieAuctionAvailability } from './rookieAuctionAvailability'
import { syncDraftProgressPointer } from '@/lib/live-draft-engine/draftProgressPointer'
import { planRookieAuction, type RookieAuctionTrade } from './rookieAuctionPickPolicy'
import { parseRookieAuctionSettings } from './rookieAuctionSettings'
import { seasonDraftSessionError } from '@/lib/tournament/seasonDraftBoard'
import { completeSeasonDraftWithOutcome } from '@/lib/tournament/seasonDraftCompletion'
import { prepareSeasonDraftPool } from '@/lib/tournament/seasonDraftRefresh'
import { isLeagueRosterDraftReady } from '@/lib/league/league-roster-draft-gate'
import { loadSeasonDraftContext, validateSeasonDraftPlayer } from '@/lib/tournament/seasonDraftRuntime'
import { nextSeasonNominator } from '@/lib/tournament/seasonAuctionPolicy'
import { seasonAuctionBidDeadline } from '@/lib/tournament/seasonDraftPolicy'
import type { SeasonRules } from '@/lib/tournament/seasonRules'
/**
 * Auction draft engine — deterministic nomination, bidding, timer, budget, roster validation.
 * No AI required for core mechanics. Supports all sports (NFL, NHL, NBA, MLB, NCAAB, NCAAF, SOCCER).
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isOfflineDraft } from '@/lib/live-draft-engine/offlineDraft'
import { OFFLINE_AUCTION_ERROR } from './auctionPickRule'
import { canPlaceAuctionBid } from '@/lib/mock-draft/draft-engine'
import { withAuctionLock } from '@/lib/draft/draftLock'
import { logStructured } from '@/lib/logging/structured'
import type {
  AuctionState,
  AuctionBudgets,
  AuctionNomination,
  SlotOrderEntry,
} from '@/lib/live-draft-engine/types'
import { computeTimerEndAt } from '@/lib/live-draft-engine/DraftTimerService'
import { getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { AuctionContractRefused, signStartupAuctionPick, validAuctionPlayerId } from '@/lib/salary-cap/AuctionStartupService'
import { contractYearChoices } from '@/lib/salary-cap/contractTerms'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { recordArchiveEvent, updateSessionWithArchive, json } from '@/lib/draft-archive/events'
import { isEligibleForPlayerPool, isRookieRestrictedPlayerPool, resolveServerRookieStatus } from '@/lib/live-draft-engine/serverRookieStatus'
import { loadDraftPositionRule } from '@/lib/live-draft-engine/draftPositionLimits'
import { recordAuctionBid } from '@/lib/live-draft-engine/auction/auctionBidLog'
import { resolveStoredPickHeadshot } from '@/lib/draft-room/storedPickHeadshot'
import { loadLeagueRosteredPlayers, rosteredHolder } from '@/lib/live-draft-engine/rosteredPlayerGuard'
import { createDraftCollegeRight } from '@/lib/devy/nbaDraftRights'
import { openStartupFollowUpDraftInTransaction } from '@/lib/draft-defaults/startupFollowUpDraft'
import { auctionBoardOf, auctionNominationRefusal, auctionSideOf, auctionSideRefusal, auctionSideRoom, type AuctionSeatSides } from './auctionSeatSides'
import { auctionCollegePlayerHeld, auctionCollegePlayerRefusal, loadAuctionSeatSides, withAuctionSides } from './auctionSeatSidesData'

const DEFAULT_BUDGET = 200
const DEFAULT_MIN_BID = 1
const DEFAULT_MIN_INCREMENT = 1
const DEFAULT_BID_TIMER_SECONDS = 35

function getTeamRosterSlotsRemaining(picksCountForRoster: number, rounds: number): number {
  return Math.max(0, rounds - picksCountForRoster)
}

/**
 * Roster spots a team still has to fill in an auction: the draft's rounds less its picks AND its
 * auction keepers. A keeper holds no pick (lib/keeper/auctionKeeperCost.ts), so counting picks alone
 * left every keeper's spot open: max bid reserved $1 too few and a keeper team could buy past its roster.
 */
export function auctionRosterSpotsRemaining(
  session: { rounds: number; keeperConfig?: unknown; draftModeLabel?: string | null },
  rosterId: string,
  picksCountForRoster: number,
): number {
  return getTeamRosterSlotsRemaining(picksCountForRoster + (auctionKeeperSpotsByRoster(session)[rosterId] ?? 0), session.rounds)
}

/**
 * Lots the auction sells before it is complete: every roster spot on the board less the spots auction
 * keepers already fill (each team's keepers capped at its roster size).
 */
export function auctionLotsToComplete(session: { rounds: number; teamCount: number; slotOrder?: unknown; keeperConfig?: unknown; draftModeLabel?: string | null }): number {
  const keepers = auctionKeeperSpotsByRoster(session)
  const rosterIds = new Set(((session.slotOrder as SlotOrderEntry[] | undefined) ?? []).map((e) => e.rosterId))
  let kept = 0
  for (const rosterId of rosterIds) kept += Math.min(session.rounds, keepers[rosterId] ?? 0)
  return Math.max(0, session.rounds * session.teamCount - kept)
}

function normalizeNominationIndex(index: number, slotOrderLength: number): number {
  if (slotOrderLength <= 0) return 0
  const safe = Number.isFinite(index) ? Math.floor(index) : 0
  return ((safe % slotOrderLength) + slotOrderLength) % slotOrderLength
}

function timerHasExpired(timerEndAt: Date | null | undefined, now: Date): boolean {
  return Boolean(timerEndAt && timerEndAt.getTime() <= now.getTime())
}

export interface AuctionConfig {
  salaryCapStartup?: boolean
  /** Contract lengths a bid may offer. Present only when `salaryCapStartup` is. */
  contractYearChoices?: number[]
  budgetPerTeam: number
  minBid: number
  minBidIncrement: number
  bidTimerSeconds: number
  nominationClockSeconds?: number
  bidExtensionSeconds?: number
}

export function getAuctionConfigFromSession(session: {
  auctionBudgetPerTeam?: number | null
  timerSeconds?: number | null
}, policy?: SeasonRules['draftPolicy']): AuctionConfig {
  return {
    budgetPerTeam: policy?.auctionBudget ?? session.auctionBudgetPerTeam ?? DEFAULT_BUDGET,
    minBid: policy?.minimumBid ?? DEFAULT_MIN_BID,
    minBidIncrement: DEFAULT_MIN_INCREMENT,
    bidTimerSeconds: policy?.nominationClockSeconds ?? session.timerSeconds ?? DEFAULT_BID_TIMER_SECONDS,
    ...(policy ? { nominationClockSeconds: policy.nominationClockSeconds, bidExtensionSeconds: policy.bidExtensionSeconds } : {}),
  }
}

export async function getAuctionConfigForLeague(leagueId: string, session: Parameters<typeof getAuctionConfigFromSession>[0] & {
  draftModeLabel?: string | null; sessionKind?: string | null
}): Promise<AuctionConfig> {
  const season = await loadSeasonDraftContext(leagueId)
  const settings = getAuctionConfigFromSession(session, season?.config.rules?.draftPolicy)
  const cap = await getSalaryCapConfig(leagueId)
  if (!cap || cap.startupDraftType !== 'auction' || season || (session.sessionKind && session.sessionKind !== 'live')
    || ['rookie', 'dispersal', 'supplemental'].includes(session.draftModeLabel ?? '')) return settings
  return { ...settings, salaryCapStartup: true, budgetPerTeam: cap.startupCap - cap.auctionHoldback,
    minBid: Math.max(1, cap.minimumSalary), contractYearChoices: contractYearChoices(cap) }
}

export function getAuctionStateFromSession(session: {
  auctionState?: unknown
}): AuctionState | null {
  const raw = session.auctionState
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  return {
    nominationOrderIndex: Number(o.nominationOrderIndex ?? 0),
    ...(Array.isArray(o.nominationOrder) ? { nominationOrder: o.nominationOrder as SlotOrderEntry[] } : {}),
    ...(Number.isInteger(o.nominationFallbackStart) ? { nominationFallbackStart: Number(o.nominationFallbackStart) } : {}),
    ...(o.rookieAuction ? { rookieAuction: o.rookieAuction } : {}),
    currentNomination: (o.currentNomination as AuctionNomination) ?? null,
    currentBid: Number(o.currentBid ?? 0),
    currentBidderRosterId: (o.currentBidderRosterId as string) ?? null,
    bidTimerEndAt: (o.bidTimerEndAt as string) ?? null,
    minNextBid: Number(o.minNextBid ?? 0),
    ...(Number.isInteger(o.currentBidYears) ? { currentBidYears: Number(o.currentBidYears) } : {}),
  }
}

export function getBudgetsFromSession(session: {
  auctionBudgetPerTeam?: number | null
  auctionBudgets?: unknown
  slotOrder?: unknown
}): AuctionBudgets {
  const slotOrder = (session.slotOrder as unknown as SlotOrderEntry[] | undefined) ?? []
  const defaultBudget = session.auctionBudgetPerTeam ?? DEFAULT_BUDGET
  const raw = session.auctionBudgets
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as AuctionBudgets
  }
  const budgets: AuctionBudgets = {}
  for (const entry of slotOrder) {
    budgets[entry.rosterId] = defaultBudget
  }
  return budgets
}

/** Who is the current nominator (0-based index into slotOrder). */
export function getCurrentNominatorIndex(auctionState: AuctionState | null): number {
  return auctionState?.nominationOrderIndex ?? 0
}

/** The persisted first-pass nominations are followed by the regular repeating rotation. */
export function getAuctionNominationOrder(slotOrder: SlotOrderEntry[], state: AuctionState | null): SlotOrderEntry[] {
  return state?.nominationOrder?.length ? state.nominationOrder : slotOrder
}

export function advanceAuctionNominationIndex(state: AuctionState, orderLength: number): number {
  const next = Math.max(0, Math.floor(state.nominationOrderIndex)) + 1
  if (next < orderLength) return next
  const fallback = state.nominationFallbackStart
  return Number.isInteger(fallback) && fallback! >= 0 && fallback! < orderLength ? fallback! : 0
}

/** Minimum next bid for current auction. */
export function getMinNextBid(auctionState: AuctionState | null, minIncrement: number): number {
  if (!auctionState) return DEFAULT_MIN_BID
  const current = auctionState.currentBid ?? 0
  if (current <= 0) return DEFAULT_MIN_BID
  return current + minIncrement
}

/** The lot with the side its player is on. A nomination saves it; one that was open before it did is looked up here. */
async function lotWithSide(sides: AuctionSeatSides, lot: AuctionNomination): Promise<AuctionNomination> {
  return lot.assetType ? lot : (await withAuctionSides(sides, [lot]))[0]!
}

type AuctionSessionRow = Prisma.DraftSessionGetPayload<{ include: { picks: true } }>
type SeasonDraftContext = Awaited<ReturnType<typeof loadSeasonDraftContext>>

/** The player on the block, as the auction saves him. */
function auctionLotOf(player: AuctionNomination, sided: boolean): AuctionNomination {
  return {
    playerName: player.playerName.trim(),
    position: player.position ?? '',
    team: player.team ?? null,
    playerId: player.playerId ?? null,
    byeWeek: player.byeWeek ?? null,
    ...(sided ? { assetType: player.assetType } : {}),
  }
}

/**
 * Why this player cannot be sold in this auction, or null. A nomination asks it for the nominating team, and a sale the
 * commissioner enters asks it for the winning one.
 */
async function auctionPlayerRefusal(args: {
  leagueId: string
  session: AuctionSessionRow
  season: SeasonDraftContext
  config: AuctionConfig
  player: AuctionNomination
  rosterId: string
  /** The team an automatic tournament nomination is made for. */
  autoRosterId?: string | null
}): Promise<string | null> {
  const { leagueId, session, season, player } = args
  if (session.draftModeLabel === 'rookie') {
    const available = await loadRookieAuctionAvailability(leagueId)
    if (!available(player)) return 'This player is already on a league roster.'
  } else if (!season && session.draftModeLabel !== 'dispersal' && (session as { dispersalPoolConfig?: unknown }).dispersalPoolConfig == null) {
    // Any other auction in a league whose season rosters already exist (see rosteredPlayerGuard.ts).
    if (rosteredHolder(await loadLeagueRosteredPlayers(leagueId), player)) return 'This player is already on a league roster.'
  }
  if (isRookieRestrictedPlayerPool(session.playerPool)) {
    const rookie = await resolveServerRookieStatus({ leagueId, playerId: player.playerId, playerName: player.playerName })
    if (!isEligibleForPlayerPool(session.playerPool, rookie)) return 'That player is not eligible for this draft pool.'
  }
  const seasonError = await validateSeasonDraftPlayer(leagueId, args.autoRosterId ?? null, session.picks, player)
  if (seasonError) return seasonError
  if (args.config.salaryCapStartup && !validAuctionPlayerId(player.playerId)) {
    return 'Select a player with a player ID for a Salary Cap auction.'
  }
  const playerName = player.playerName?.trim()
  if (!playerName) return 'Player name required'

  if (!season && session.playerCopies > 1 && player.playerId) {
    return hasPlayerCopy(session.picks, player.playerId, args.rosterId, session.playerCopies) ? null : 'No copy available for this roster'
  }
  const drafted = session.picks.some((pick) => pick.playerName.trim().toLowerCase() === playerName.toLowerCase())
  return drafted ? 'Player already drafted' : null
}

/**
 * Why this team may not win this player at this price, or null. A manager's bid and a sale the commissioner enters both
 * ask it. `team` is the winning team's name, for the commissioner, who is not the one the limit is about.
 */
async function auctionWinRefusal(args: {
  leagueId: string
  session: AuctionSessionRow
  sides: AuctionSeatSides | null
  config: AuctionConfig
  lot: AuctionNomination
  rosterId: string
  amount: number
  minimum: number
  contractYears?: number
  team?: string
}): Promise<string | null> {
  const { leagueId, session, sides, config, lot, rosterId, amount, team } = args
  const rosterSlotsRemaining = auctionRosterSpotsRemaining(session, rosterId, session.picks.filter((p) => p.rosterId === rosterId).length)
  if (rosterSlotsRemaining <= 0) return team ? `${team}'s roster is full.` : 'Roster is full'
  if (sides) {
    const side = auctionSideOf(await lotWithSide(sides, lot))
    const refusal = auctionSideRefusal(sides, side, auctionSideRoom(sides, auctionBoardOf(session), rosterId)[side], team)
    if (refusal) return refusal
  }

  const overPosition = await auctionPositionRefusal(leagueId, session, rosterId, lot.position, team)
  if (overPosition) return overPosition

  if (amount < args.minimum) return team ? `The lowest price is $${args.minimum}.` : `Minimum bid is $${args.minimum}`

  const budget = getBudgetsFromSession(session)[rosterId] ?? 0
  if (!canPlaceAuctionBid({ budget, bid: amount, rosterSlotsRemaining, minimumBid: config.minBid })) {
    if (!team) return 'Bid exceeds remaining budget or invalid'
    // What is left after the minimum for each spot the team still has to fill once this player is on it.
    return `${team} can pay $${Math.max(0, budget - (rosterSlotsRemaining - 1) * config.minBid)} at most.`
  }

  if (args.contractYears != null && !config.contractYearChoices?.includes(args.contractYears)) {
    return config.contractYearChoices ? 'Choose a contract length this league allows.' : 'This auction does not sign contracts.'
  }
  return null
}

/**
 * Nomination core — runs under withAuctionLock; not exported directly.
 */
async function _nominatePlayerCore(
  leagueId: string,
  nomination: AuctionNomination,
  nominatorRosterId: string,
  options?: { autoMinimumBid?: boolean }
): Promise<{ success: boolean; error?: string; code?: 'ROSTER_CONFIGURATION_INCOMPLETE' }> {
  if (!(await isLeagueRosterDraftReady(leagueId))) {
    return {
      success: false,
      error: 'Roster configuration is incomplete.',
      code: 'ROSTER_CONFIGURATION_INCOMPLETE',
    }
  }

  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } } },
  })
  if (!session || session.draftType !== 'auction') {
    return { success: false, error: 'Auction session not found' }
  }
  if (session.status !== 'in_progress') {
    return { success: false, error: 'Draft is not in progress' }
  }
  if (await isOfflineDraft(leagueId)) return { success: false, error: OFFLINE_AUCTION_ERROR }

  const slotOrder = (session.slotOrder as unknown as SlotOrderEntry[]) ?? []
  if (slotOrder.length === 0) {
    return { success: false, error: 'Draft order is not configured' }
  }
  const state = getAuctionStateFromSession(session)
  const config = await getAuctionConfigForLeague(leagueId, session)
  const season = await loadSeasonDraftContext(leagueId)
  if (season && seasonDraftSessionError(season, session)) return { success: false, error: 'The auction session differs from its frozen tournament rules.' }
  if (season && options?.autoMinimumBid && !timerHasExpired(session.timerEndAt, new Date())) return { success: false, error: 'The nomination clock has not expired.' }
  // A Devy or C2C startup fills pro spots and college seats, and a team wins no more of either than it has.
  const sides = season ? null : await loadAuctionSeatSides(leagueId, session)
  if (sides) nomination = (await withAuctionSides(sides, [nomination]))[0]!
  const nominationOrder = getAuctionNominationOrder(slotOrder, state)
  const nominationIndex = season ? nextSeasonNominator(slotOrder, state?.nominationOrderIndex ?? 0, session.picks, session.rounds, getBudgetsFromSession(session), config.minBid) : normalizeNominationIndex(state?.nominationOrderIndex ?? 0, nominationOrder.length)
  if (nominationIndex === null) return { success: false, error: 'No eligible nominator remains. Review roster and budget readiness.' }
  const currentNominator = nominationOrder[nominationIndex]
  if (!currentNominator || currentNominator.rosterId !== nominatorRosterId) {
    return { success: false, error: 'You are not the current nominator' }
  }
  if (state?.currentNomination) {
    return { success: false, error: 'A player is already on the block' }
  }

  const playerRefusal = await auctionPlayerRefusal({
    leagueId, session, season, config, player: nomination, rosterId: nominatorRosterId,
    autoRosterId: season && options?.autoMinimumBid ? nominatorRosterId : null,
  })
  if (playerRefusal) return { success: false, error: playerRefusal }

  if (sides) {
    const refusal = auctionNominationRefusal(sides, auctionBoardOf(session), slotOrder.map((entry) => entry.rosterId), nominatorRosterId, auctionSideOf(nomination))
      ?? await auctionCollegePlayerRefusal(leagueId, sides, nomination)
    if (refusal) return { success: false, error: refusal }
  }

  const bidTimerEndAt = computeTimerEndAt(config.bidTimerSeconds)
  /*
   * Nominating a player is the nominator's opening bid at the league minimum ($1 by default), so a
   * player nobody else bids on goes to the manager who put them up. A published tournament keeps its
   * frozen rule: only its automatic nomination opens at the minimum. A nominator who cannot afford
   * the minimum (or has no roster spot left) still nominates, at no bid. So does one already at the
   * league's position limit: they may put the player up, and only someone else can win them.
   */
  const nominatorCanOpen = !(await auctionPositionRefusal(leagueId, session, nominatorRosterId, nomination.position)) && canPlaceAuctionBid({ budget: getBudgetsFromSession(session)[nominatorRosterId] ?? 0, bid: config.minBid, rosterSlotsRemaining: auctionRosterSpotsRemaining(session, nominatorRosterId, session.picks.filter(p => p.rosterId === nominatorRosterId && p.playerName.trim()).length), minimumBid: config.minBid })
  if (season && options?.autoMinimumBid && !nominatorCanOpen) return { success: false, error: 'The automatic nomination cannot reserve a minimum bid.' }
  const openingBid = (season ? Boolean(options?.autoMinimumBid) : nominatorCanOpen) ? config.minBid : 0
  const minNextBid = openingBid ? openingBid + config.minBidIncrement : config.minBid

  const newState: AuctionState = {
    ...state,
    nominationOrderIndex: nominationIndex,
    currentNomination: auctionLotOf(nomination, Boolean(sides)),
    currentBid: openingBid,
    currentBidderRosterId: openingBid ? nominatorRosterId : null,
    bidTimerEndAt: bidTimerEndAt.toISOString(),
    minNextBid,
  }

  const write = {
    where: { id: session.id },
    data: {
      auctionState: newState as any,
      timerEndAt: bidTimerEndAt,
      pausedRemainingSeconds: null,
      version: { increment: 1 },
      updatedAt: new Date(),
    },
  }
  if (season) {
    const changed = await prisma.$transaction(async tx => {
      const claim = await tx.draftSession.updateMany({ ...write, where: { id: session.id, version: session.version, status: 'in_progress' } })
      if (claim.count === 1) await recordArchiveEvent(tx, session, 'auction_nomination', { nomination: newState.currentNomination, nominatorRosterId })
      return claim
    })
    if (changed.count !== 1) return { success: false, error: 'Auction changed. Reload and retry.' }
  } else {
    try { await updateSessionWithArchive(session, write.data, 'auction_nomination', { nomination: newState.currentNomination, nominatorRosterId }, session.version) }
    catch (error) {
      if ((error as { code?: string })?.code === 'P2025') return { success: false, error: 'Auction changed. Reload and retry.' }
      throw error
    }
  }

  // The nominator's opening bid is the ladder's first rung.
  if (openingBid > 0 && newState.currentNomination) {
    await recordAuctionBid({ draftSessionId: session.id, leagueId, player: newState.currentNomination, rosterId: nominatorRosterId, amount: openingBid })
  }

  return { success: true }
}

/**
 * Why this team may not win a player at `position` under the league's position limits, or null. Counts its auction
 * wins and keepers. Always null in a published tournament, whose rules are frozen (draftPositionLimits.ts).
 */
async function auctionPositionRefusal(
  leagueId: string,
  session: { picks: ReadonlyArray<{ rosterId: string; position: string }>; keeperConfig?: unknown },
  rosterId: string,
  position: string | null | undefined,
  team?: string,
): Promise<string | null> {
  const rule = await loadDraftPositionRule(leagueId).catch(() => null)
  if (!rule) return null
  const held = [
    ...session.picks.filter((pick) => pick.rosterId === rosterId).map((pick) => pick.position),
    ...(auctionKeeperPositionsByRoster(session)[rosterId] ?? []),
  ]
  return rule.refusal(held, position, team)
}

/**
 * Bid core — runs under withAuctionLock; not exported directly.
 */
async function _placeBidCore(
  leagueId: string,
  rosterId: string,
  amount: number,
  contractYears?: number
): Promise<{ success: boolean; error?: string; code?: 'ROSTER_CONFIGURATION_INCOMPLETE' }> {
  if (!Number.isSafeInteger(amount) || amount < 1) return { success: false, error: 'Auction bids must be positive whole dollars.' }
  if (!(await isLeagueRosterDraftReady(leagueId))) {
    return {
      success: false,
      error: 'Roster configuration is incomplete.',
      code: 'ROSTER_CONFIGURATION_INCOMPLETE',
    }
  }

  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } } },
  })
  if (!session || session.draftType !== 'auction') {
    return { success: false, error: 'Auction session not found' }
  }
  if (session.status !== 'in_progress') {
    return { success: false, error: 'Draft is not in progress' }
  }
  if (await isOfflineDraft(leagueId)) return { success: false, error: OFFLINE_AUCTION_ERROR }

  const state = getAuctionStateFromSession(session)
  if (!state?.currentNomination) {
    return { success: false, error: 'No player currently on the block' }
  }
  if (timerHasExpired(session.timerEndAt, new Date())) {
    return { success: false, error: 'Bidding window expired' }
  }

  if (session.playerCopies > 1 && !hasPlayerCopy(session.picks, state.currentNomination.playerId ?? '', rosterId, session.playerCopies)) {
    return { success: false, error: 'No copy available for this roster' }
  }
  const seasonError = await validateSeasonDraftPlayer(leagueId, rosterId, session.picks, state.currentNomination)
  if (seasonError) return { success: false, error: seasonError }
  const config = await getAuctionConfigForLeague(leagueId, session)
  const season = await loadSeasonDraftContext(leagueId)
  const winRefusal = await auctionWinRefusal({
    leagueId, session, sides: season ? null : await loadAuctionSeatSides(leagueId, session), config, lot: state.currentNomination,
    rosterId, amount, minimum: getMinNextBid(state, config.minBidIncrement), contractYears,
  })
  if (winRefusal) return { success: false, error: winRefusal }

  const bidTimerEndAt = config.bidExtensionSeconds ? new Date(seasonAuctionBidDeadline(session.timerEndAt?.getTime() ?? NaN, Date.now(), config.bidExtensionSeconds)) : computeTimerEndAt(config.bidTimerSeconds)
  const newState: AuctionState = {
    ...state,
    currentBid: amount,
    currentBidderRosterId: rosterId,
    bidTimerEndAt: bidTimerEndAt.toISOString(),
    minNextBid: amount + config.minBidIncrement,
    currentBidYears: contractYears,
  }

  const write = {
    where: { id: session.id },
    data: {
      auctionState: newState as any,
      timerEndAt: bidTimerEndAt,
      pausedRemainingSeconds: null,
      version: { increment: 1 },
      updatedAt: new Date(),
    },
  }
  if (season && seasonDraftSessionError(season, session)) return { success: false, error: 'The auction session differs from its frozen tournament rules.' }
  if (season) {
    const changed = await prisma.$transaction(async tx => {
      const claim = await tx.draftSession.updateMany({ ...write, where: { id: session.id, version: session.version, status: 'in_progress', timerEndAt: { gt: new Date() } } })
      if (claim.count === 1) await recordArchiveEvent(tx, session, 'auction_bid', { rosterId, amount })
      return claim
    })
    if (changed.count !== 1) return { success: false, error: 'Auction changed or bidding expired. Reload and retry.' }
  } else {
    try { await updateSessionWithArchive(session, write.data, 'auction_bid', { rosterId, amount }, session.version) }
    catch (error) {
      if ((error as { code?: string })?.code === 'P2025') return { success: false, error: 'Auction changed. Reload and retry.' }
      throw error
    }
  }

  // Only now is the bid accepted and saved. The history row is best-effort (never throws, never
  // blocks): with the auction_bids table absent the bid still succeeds and the room shows no ladder.
  await recordAuctionBid({ draftSessionId: session.id, leagueId, player: state.currentNomination, rosterId, amount })

  return { success: true }
}

/**
 * The "draft ended" notice. An auction completes its own session with its final sale, so `completeDraftSession`,
 * which sends it for every other draft type, only ever finds it already completed and stays quiet. Call it
 * only from the resolution that committed the completion: the claim in its transaction lets one through.
 */
async function announceDraftEnded(leagueId: string, sessionId?: string): Promise<void> {
  await import('@/lib/draft-notifications').then(m => m.notifyDraftLifecycle(leagueId, 'draft_ended', sessionId)).catch(err => console.error('[auction] completion notification failed', err))
}

/**
 * Resolve the current auction: assign player to high bidder, deduct budget, create pick, advance nominator.
 * Called when bid timer expires or commissioner forces sell. With no bids the nominator wins at the
 * minimum; the player passes unsold only when the nominator cannot afford it.
 */
export interface ResolveAuctionOptions {
  /** Commissioner-forced resolution can bypass timer expiry. */
  force?: boolean
  now?: Date
}

/** What the commissioner of an offline auction enters: who was sold, to which team, for how much. */
export type EnteredAuctionSale = {
  player: AuctionNomination
  rosterId: string
  amount: number
  /** Seasons, in a Salary Cap startup auction. Not chosen = the league's default term. */
  contractYears?: number
}

type AuctionResolution = {
  success: boolean
  error?: string
  sold?: boolean
  rosterUpdated?: boolean
  winnerRosterId?: string
  amount?: number
  /** An entered sale: the player as the auction filed him. */
  player?: AuctionNomination
}

/**
 * The auction one step before an entered sale closes: the player on the block and the winning team's bid on him.
 * Whatever a nomination or a bid would refuse is refused here.
 */
async function enteredSaleState(
  leagueId: string,
  session: AuctionSessionRow,
  sale: EnteredAuctionSale,
): Promise<{ error: string } | { state: AuctionState }> {
  if (!(await isOfflineDraft(leagueId)) || (await loadSeasonDraftContext(leagueId))) {
    return { error: 'Only an offline auction takes a sale the commissioner enters.' }
  }
  if (!Number.isSafeInteger(sale.amount) || sale.amount < 1) return { error: 'Enter the price in whole dollars.' }
  if (!(await isLeagueRosterDraftReady(leagueId))) return { error: 'Roster configuration is incomplete.' }
  const winner = ((session.slotOrder as unknown as SlotOrderEntry[] | null) ?? []).find((entry) => entry.rosterId === sale.rosterId)
  if (!winner) return { error: 'Choose the winning team.' }

  const config = await getAuctionConfigForLeague(leagueId, session)
  const sides = await loadAuctionSeatSides(leagueId, session)
  const player = sides ? (await withAuctionSides(sides, [sale.player]))[0]! : sale.player
  const refusal = (await auctionPlayerRefusal({ leagueId, session, season: null, config, player, rosterId: sale.rosterId }))
    ?? (sides ? await auctionCollegePlayerRefusal(leagueId, sides, player) : null)
    ?? (await auctionWinRefusal({
      leagueId, session, sides, config, lot: player, rosterId: sale.rosterId, amount: sale.amount,
      minimum: config.minBid, contractYears: sale.contractYears, team: winner.displayName || 'That team',
    }))
  if (refusal) return { error: refusal }
  return {
    state: {
      ...(getAuctionStateFromSession(session) ?? { nominationOrderIndex: 0 }),
      currentNomination: auctionLotOf(player, Boolean(sides)),
      currentBid: sale.amount,
      currentBidderRosterId: sale.rosterId,
      bidTimerEndAt: null,
      minNextBid: config.minBid,
      currentBidYears: sale.contractYears,
    },
  }
}

/**
 * Resolve core — runs under withAuctionLock; not exported directly.
 */
async function _resolveAuctionWinCore(
  leagueId: string,
  options?: ResolveAuctionOptions & { sale?: EnteredAuctionSale }
): Promise<AuctionResolution> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } } },
  })
  if (!session || session.draftType !== 'auction') {
    return { success: false, error: 'Auction session not found' }
  }
  if (session.status !== 'in_progress') {
    return { success: false, error: 'Draft is not in progress' }
  }

  const sale = options?.sale
  const entered = sale ? await enteredSaleState(leagueId, session, sale) : null
  if (entered && 'error' in entered) return { success: false, error: entered.error }
  const state = entered ? entered.state : getAuctionStateFromSession(session)
  if (!state?.currentNomination) {
    return { success: false, error: 'No player on the block' }
  }

  const slotOrder = (session.slotOrder as unknown as SlotOrderEntry[]) ?? []
  if (slotOrder.length === 0) {
    return { success: false, error: 'Draft order is not configured' }
  }
  const now = options?.now ?? new Date()
  const season = await loadSeasonDraftContext(leagueId)
  if (season && seasonDraftSessionError(season, session)) return { success: false, error: 'The auction session differs from its frozen tournament rules.' }
  const force = !season && Boolean(options?.force || sale)
  if (!force && !timerHasExpired(session.timerEndAt, now)) {
    return { success: false, error: 'Bid timer has not expired yet' }
  }

  const config = await getAuctionConfigForLeague(leagueId, session)
  const teamCount = session.teamCount
  // A tournament's frozen rules have no auction keepers; any other auction is done when every spot
  // not already filled by a keeper is sold.
  const totalPicks = season ? session.rounds * teamCount : auctionLotsToComplete(session)
  const picksCount = season ? session.picks.filter(p => p.playerName.trim() && p.position.trim()).length : session.picks.length

  /*
   * A Devy or C2C startup: nobody wins a player his side has no seat for, however the bid got there, and a college player
   * a team came to hold while he was on the block goes to nobody.
   */
  const sides = season ? null : await loadAuctionSeatSides(leagueId, session)
  const nomination = sides ? await lotWithSide(sides, state.currentNomination) : state.currentNomination
  const side = auctionSideOf(nomination)
  const winnable = !sides || !(await auctionCollegePlayerHeld(leagueId, nomination))
  const hasSeat = (rosterId: string) => winnable && (!sides || auctionSideRoom(sides, auctionBoardOf(session), rosterId)[side] > 0)

  let winnerRosterId = state.currentBidderRosterId
  let amount = state.currentBid
  if (winnerRosterId && amount > 0) {
    const budgets = getBudgetsFromSession(session)
    const winnerBudget = budgets[winnerRosterId] ?? 0
    const winnerPicks = session.picks.filter((pick) => pick.rosterId === winnerRosterId).length
    const rosterSlotsRemaining = auctionRosterSpotsRemaining(session, winnerRosterId, winnerPicks)
    const seasonError = await validateSeasonDraftPlayer(leagueId, winnerRosterId, session.picks, state.currentNomination)
    if (seasonError) return { success: false, error: seasonError }
    const stillValid = Number.isSafeInteger(amount) && hasSeat(winnerRosterId) && canPlaceAuctionBid({
      budget: winnerBudget,
      bid: amount,
      rosterSlotsRemaining,
      minimumBid: config.minBid,
    })
    if (!stillValid) {
      winnerRosterId = null
      amount = 0
    }
  }

  /*
   * Nobody bid: the player goes to the manager who nominated them, at the minimum. Every nomination now
   * opens with that bid already placed; this covers a lot opened before that, or by a nominator whose
   * opening bid has since become invalid. Not in a published tournament, whose rules are frozen.
   */
  if (!winnerRosterId && !season && !sale) {
    const order = getAuctionNominationOrder(slotOrder, state)
    const nominator = order[normalizeNominationIndex(state.nominationOrderIndex, order.length)]
    if (nominator) {
      const budgets = getBudgetsFromSession(session)
      const affordable = hasSeat(nominator.rosterId) && canPlaceAuctionBid({
        budget: budgets[nominator.rosterId] ?? 0,
        bid: config.minBid,
        rosterSlotsRemaining: auctionRosterSpotsRemaining(session, nominator.rosterId, session.picks.filter((pick) => pick.rosterId === nominator.rosterId).length),
        minimumBid: config.minBid,
      })
      if (affordable && !(await auctionPositionRefusal(leagueId, session, nominator.rosterId, state.currentNomination.position))) {
        winnerRosterId = nominator.rosterId
        amount = config.minBid
      }
    }
  }

  if (winnerRosterId && session.draftModeLabel === 'rookie') {
    const available = await loadRookieAuctionAvailability(leagueId)
    if (!available(state.currentNomination)) return { success: false, error: 'This player is already on a league roster.' }
  }

  if (winnerRosterId && isRookieRestrictedPlayerPool(session.playerPool)) {
    const rookie = await resolveServerRookieStatus({ leagueId, playerId: state.currentNomination.playerId, playerName: state.currentNomination.playerName })
    if (!isEligibleForPlayerPool(session.playerPool, rookie)) return { success: false, error: 'That player is not eligible for this draft pool.' }
  }

  if (session.sleeperDraftId || session.sessionKind !== 'live') return { success: false }
  if (winnerRosterId && session.playerCopies > 1 &&
      !hasPlayerCopy(session.picks, state.currentNomination.playerId ?? '', winnerRosterId, session.playerCopies)) {
    return { success: false, error: 'No copy available for this roster' }
  }
  const sold = Boolean(winnerRosterId && amount > 0)
  if (sale && !sold) return { success: false, error: 'This sale cannot be saved. Check the team and the price.' }
  const shouldCompleteAfterResolution = picksCount + (sold ? 1 : 0) >= totalPicks
  const playerImageUrl = sold && season ? await resolveStoredPickHeadshot({
    sport: session.sportType, leagueId, playerId: nomination.playerId ?? null,
    playerName: nomination.playerName, team: nomination.team ?? null,
  }) : null
  const nominationOrder = getAuctionNominationOrder(slotOrder, state)
  const nominationIndex = normalizeNominationIndex(state.nominationOrderIndex, nominationOrder.length)
  const nextBudgets = { ...getBudgetsFromSession(session) }
  if (sold && winnerRosterId) nextBudgets[winnerRosterId] = (nextBudgets[winnerRosterId] ?? 0) - amount
  const futurePicks = sold && winnerRosterId ? [...session.picks, { rosterId: winnerRosterId, playerName: nomination.playerName, position: nomination.position }] : session.picks
  const nextNominationIndex = season ? nextSeasonNominator(slotOrder, nominationIndex + 1, futurePicks, session.rounds, nextBudgets, config.minBid) : advanceAuctionNominationIndex({ ...state, nominationOrderIndex: nominationIndex }, nominationOrder.length)
  if (!shouldCompleteAfterResolution && nextNominationIndex === null) return { success: false, error: 'No eligible nominator remains. Review roster and budget readiness.' }
  // Nobody is on a clock in an auction held in person.
  const nextNominationTimerEndAt = shouldCompleteAfterResolution || (!season && await isOfflineDraft(leagueId))
    ? null
    : computeTimerEndAt(config.bidTimerSeconds, now)
  const nextAuctionState: AuctionState = {
    ...state,
    nominationOrderIndex: nextNominationIndex ?? 0,
    currentNomination: null,
    currentBid: 0,
    currentBidderRosterId: null,
    bidTimerEndAt: nextNominationTimerEndAt?.toISOString() ?? null,
    minNextBid: config.minBid,
    currentBidYears: undefined,
  }

  let followUpDraft = false
  try { await prisma.$transaction(async (tx) => {
    const claimed = await tx.draftSession.updateMany({
      where: { id: session.id, version: session.version, status: 'in_progress', ...(!force ? { timerEndAt: { lte: now } } : {}) },
      data: { version: { increment: 1 } },
    })
    if (claimed.count !== 1) throw new Error('AUCTION_STALE')
    if (sold && winnerRosterId && amount > 0) {
      const budgets = getBudgetsFromSession(session)
      const newBudgets = { ...budgets }
      newBudgets[winnerRosterId] = Math.max(0, (budgets[winnerRosterId] ?? 0) - amount)

      const winnerEntry = slotOrder.find((e) => e.rosterId === winnerRosterId)
      const overall = picksCount + 1
      const round = Math.ceil(overall / teamCount)
      const slot = ((overall - 1) % teamCount) + 1

      const archived = await recordArchiveEvent(tx, session, 'selection', { overall, nextOverall: overall + 1, winnerRosterId, amount }, now)
      // Held as a right from the sale, in the same transaction, so undo and reset give him back with the pick.
      const draftCollegeRightsId = sides && side === 'college' && nomination.playerId
        ? await createDraftCollegeRight(tx, { leagueId, rosterId: winnerRosterId, playerId: nomination.playerId, assetType: sides.collegeAsset })
        : null
      const pick = await tx.draftPick.create({
        data: {
          sessionId: session.id,
          ...(sides ? { assetType: nomination.assetType } : {}),
          sportType: (session as any).sportType ?? null,
          overall,
          round,
          slot,
          rosterId: winnerRosterId,
          displayName: winnerEntry?.displayName ?? null,
          playerName: nomination.playerName,
          position: nomination.position,
          team: nomination.team ?? null,
          byeWeek: nomination.byeWeek ?? null,
          playerId: nomination.playerId ?? null,
          playerImageUrl,
          source: 'user',
          amount,
          pickedAt: now,
          pickMetadata: json({ ...(draftCollegeRightsId ? { draftCollegeRightsId } : {}), archive: { eventId: archived.eventId, context: archived.context, timing: archived.selected, clockAllowanceSeconds: session.timerSeconds, selectionRosterId: winnerRosterId, auctionBudgetPerTeam: session.auctionBudgetPerTeam ?? DEFAULT_BUDGET, auctionEvidence: { version: 'auction-award-v1', capturedAt: now.toISOString(), rosterId: winnerRosterId, budgetBefore: budgets[winnerRosterId], slotsRemaining: auctionRosterSpotsRemaining(session, winnerRosterId, session.picks.filter(p => p.rosterId === winnerRosterId).length), minimumBid: config.minBid } } }),
        },
      })

      if (config.salaryCapStartup) {
        if (!winnerEntry) throw new AuctionContractRefused('The winning team is missing from the draft order.')
        const signed = await signStartupAuctionPick(tx, leagueId, pick,
          winnerRosterId === state.currentBidderRosterId ? state.currentBidYears : undefined)
        // The budget is cap space, so a multi-year discount leaves the saving in it.
        newBudgets[winnerRosterId] = Math.max(0, (budgets[winnerRosterId] ?? 0) - signed.salary)
      }

      await (tx as any).draftSession.update({
        where: { id: session.id },
        data: {
          auctionState: nextAuctionState as any,
          auctionBudgets: newBudgets,
          timerEndAt: nextNominationTimerEndAt,
          pausedRemainingSeconds: null,
          status: shouldCompleteAfterResolution && !season ? 'completed' : 'in_progress',
          ...(shouldCompleteAfterResolution && !season ? { completedAt: now } : {}),

          version: { increment: 1 },
          updatedAt: new Date(),
        },
      })
      await syncDraftProgressPointer(tx as any, session.id)
    } else {
      await recordArchiveEvent(tx, session, 'auction_pass', { nomination }, now)
      await (tx as any).draftSession.update({
        where: { id: session.id },
        data: {
          auctionState: nextAuctionState as any,
          timerEndAt: nextNominationTimerEndAt,
          pausedRemainingSeconds: null,
          status: shouldCompleteAfterResolution && !season ? 'completed' : 'in_progress',
          ...(shouldCompleteAfterResolution && !season ? { completedAt: now } : {}),

          version: { increment: 1 },
          updatedAt: new Date(),
        },
      })
    }
    if (shouldCompleteAfterResolution && !season) {
      await recordArchiveEvent(tx, { ...session, status: 'completed' }, 'complete', {}, now)
      followUpDraft = await openStartupFollowUpDraftInTransaction(tx, leagueId, session)
      if (!followUpDraft) await enqueueFinalization(tx, leagueId, session.id)
    }
  }, config.salaryCapStartup ? { isolationLevel: 'Serializable', timeout: 20_000 } : undefined) } catch (error) {
    if (error instanceof AuctionContractRefused) return { success: false, error: error.message }
    if (config.salaryCapStartup && error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      return { success: false, error: 'Auction or salary commitments changed. Reload and retry.' }
    }
    if (error instanceof Error && error.message === 'AUCTION_STALE') return { success: false, error: 'Auction changed. Reload and retry.' }
    // A team came to hold this college player between the check above and the sale: the next try passes him.
    if (sides && (error as { status?: unknown } | null)?.status === 409) return { success: false, error: 'Auction changed. Reload and retry.' }
    throw error
  }

  if (!season && shouldCompleteAfterResolution) {
    // The final sale is committed; the shared finalizer mirrors picks into the season rosters. A startup with a second
    // draft puts this board on the rosters now, and its season waits for that draft.
    try {
      if (followUpDraft) {
        const { finalizeRosterAssignments } = await import('@/lib/live-draft-engine/RosterAssignmentService')
        await finalizeRosterAssignments(leagueId, session.id)
      } else {
        const { runPostDraftFinalizationArtifacts } = await import('@/lib/live-draft-engine/postDraftFinalizeArtifacts')
        await runPostDraftFinalizationArtifacts(leagueId, session.id)
      }
    } catch (error) {
      console.error('[auction] post-draft finalization pending', { leagueId, error: String(error) })
    }
    // Survivor Guilly's tribes and hidden idols, which `completeDraftSession` sets up for every other draft type. It
    // answers "not applicable" for any other league and can be repeated.
    try {
      const { bootstrapSGAfterDraft } = await import('@/lib/survivor-guillotine/operations')
      await bootstrapSGAfterDraft(leagueId)
    } catch (error) {
      console.error('[auction] Survivor Guilly setup failed', { leagueId, error: String(error) })
    }
    await announceDraftEnded(leagueId, session.id)
  }

  if (season && shouldCompleteAfterResolution) {
    // Sale is already committed. Failed checkpoint remains recoverable through completion repair.
    try {
      const outcome = await completeSeasonDraftWithOutcome(leagueId)
      if (outcome?.transitioned) await announceDraftEnded(leagueId, outcome.sessionId ?? undefined)
    } catch (error) { console.error('[seasonDraftCompletion] Auction checkpoint pending', error) }
  }

  return {
    success: true,
    sold,
    ...(sold && config.salaryCapStartup ? { rosterUpdated: true } : {}),
    winnerRosterId: winnerRosterId ?? undefined,
    amount: amount > 0 ? amount : undefined,
    ...(sale ? { player: nomination } : {}),
  }
}

// ── Distributed-lock public wrappers ─────────────────────────────────────────
// Each auction mutation acquires a per-league Redis/Postgres lock before
// executing the JSON read-modify-write sequence so concurrent bids and
// nominations on separate Vercel instances can't silently overwrite each other.
//
// Fail-open: if both lock layers are unavailable, the core function runs
// anyway — the Prisma transaction inside resolveAuctionWin is the last guard.

/**
 * Nominate a player for auction. Serialised by per-league auction lock.
 */
export async function nominatePlayer(
  leagueId: string,
  nomination: AuctionNomination,
  nominatorRosterId: string,
  options?: { autoMinimumBid?: boolean }
): Promise<{ success: boolean; error?: string; code?: 'ROSTER_CONFIGURATION_INCOMPLETE' }> {
  const poolError = await prepareSeasonDraftPool(leagueId)
  if (poolError) return { success: false, error: poolError }
  const result = await withAuctionLock(leagueId, () =>
    _nominatePlayerCore(leagueId, nomination, nominatorRosterId, options)
  )
  if (!result.acquired) {
    logStructured('warn', 'auction_engine', 'nomination_lock_contended', { leagueId })
    return { success: false, error: 'Auction busy; another action is in progress. Please retry.' }
  }
  return result.value
}

/**
 * Place an auction bid. Serialised by per-league auction lock.
 */
export async function placeBid(
  leagueId: string,
  rosterId: string,
  amount: number,
  /** Seasons this bid offers, in a Salary Cap startup auction. Not chosen = the league's default term. */
  contractYears?: number
): Promise<{ success: boolean; error?: string; code?: 'ROSTER_CONFIGURATION_INCOMPLETE' }> {
  const poolError = await prepareSeasonDraftPool(leagueId)
  if (poolError) return { success: false, error: poolError }
  const result = await withAuctionLock(leagueId, () =>
    _placeBidCore(leagueId, rosterId, amount, contractYears)
  )
  if (!result.acquired) {
    logStructured('warn', 'auction_engine', 'bid_lock_contended', { leagueId, rosterId })
    return { success: false, error: 'Auction busy; another action is in progress. Please retry.' }
  }
  return result.value
}

/**
 * Resolve the current auction (assign player to high bidder). Serialised by per-league auction lock.
 */
export async function resolveAuctionWin(
  leagueId: string,
  options?: ResolveAuctionOptions
): Promise<{ success: boolean; error?: string; sold?: boolean; rosterUpdated?: boolean; winnerRosterId?: string; amount?: number }> {
  const poolError = await prepareSeasonDraftPool(leagueId)
  if (poolError) return { success: false, error: poolError }
  const result = await withAuctionLock(leagueId, () =>
    _resolveAuctionWinCore(leagueId, options)
  )
  if (!result.acquired) {
    logStructured('warn', 'auction_engine', 'resolve_lock_contended', { leagueId })
    return { success: false, error: 'Auction busy; another action is in progress. Please retry.' }
  }
  return result.value
}

/**
 * Save a sale made in the room of an offline auction. The commissioner's word stands in for the nomination and the bids,
 * and the sale is written by the same code as an online one: pick, price, budget, contract and the end of the draft.
 */
export async function enterAuctionSale(leagueId: string, sale: EnteredAuctionSale): Promise<AuctionResolution> {
  const result = await withAuctionLock(leagueId, () => _resolveAuctionWinCore(leagueId, { sale }))
  if (!result.acquired) {
    logStructured('warn', 'auction_engine', 'sale_lock_contended', { leagueId })
    return { success: false, error: 'Auction busy; another action is in progress. Please retry.' }
  }
  return result.value
}

/** Build the initial auction values for the same conditional write that starts the session. */
export async function buildInitialAuctionSessionUpdate(leagueId: string, session: {
  slotOrder?: unknown
  auctionBudgetPerTeam?: number | null
  timerSeconds?: number | null
  rounds?: number
  auctionState?: unknown
  draftModeLabel?: string | null
  keeperConfig?: unknown
}) {
  const slotOrder = (session.slotOrder as unknown as SlotOrderEntry[]) ?? []
  const config = await getAuctionConfigForLeague(leagueId, session)
  let budgets: AuctionBudgets = {}
  for (const entry of slotOrder) budgets[entry.rosterId] = config.budgetPerTeam
  // A keeper is paid for: each team starts with its budget less its locked keepers' prices
  // (lib/keeper/auctionKeeperCost.ts). Every team used to start with the full budget.
  if (session.draftModeLabel !== 'rookie') {
    budgets = applyKeeperBudgetDeductions(budgets, readAuctionKeepers(session.keeperConfig))
  }
  const saved = session.auctionState && typeof session.auctionState === 'object' ? (session.auctionState as Record<string, unknown>).rookieAuction : null
  if (session.draftModeLabel === 'rookie' && (!saved || typeof saved !== 'object' || Array.isArray(saved))) {
    throw new Error('The rookie auction pick plan is missing. Recreate the draft after resolving its settings.')
  }
  let nominationOrder: SlotOrderEntry[] | undefined
  let nominationFallbackStart: number | undefined
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    const raw = saved as Record<string, unknown>
    const parsed = parseRookieAuctionSettings(raw)
    if (!parsed.ok || !Array.isArray(raw.trades)) throw new Error('Rookie auction pick settings are invalid. Recreate the draft after resolving its settings.')
    const plan = planRookieAuction({ ...parsed.value, slotOrder, rounds: session.rounds ?? 0, trades: raw.trades as RookieAuctionTrade[] })
    Object.assign(budgets, plan.budgets)
    if (plan.policy === 'nominations') {
      nominationFallbackStart = plan.nominationOrder.length
      nominationOrder = [...plan.nominationOrder, ...slotOrder]
    }
  }
  // An auction held in person has no nomination clock.
  const nominationWindowEndAt = (await isOfflineDraft(leagueId)) ? null : computeTimerEndAt(config.bidTimerSeconds)
  const auctionState: AuctionState = {
    ...(saved ? { rookieAuction: saved } : {}),
    ...(nominationOrder ? { nominationOrder, nominationFallbackStart } : {}),
    nominationOrderIndex: 0,
    currentNomination: null,
    currentBid: 0,
    currentBidderRosterId: null,
    bidTimerEndAt: nominationWindowEndAt?.toISOString() ?? null,
    minNextBid: config.minBid,
  }
  return { auctionBudgets: budgets as any, auctionState: auctionState as any, timerEndAt: nominationWindowEndAt, pausedRemainingSeconds: null }
}

/** Initialize an already-running tournament auction (or an explicit recovery initialization). */
export async function initializeAuctionForSession(leagueId: string): Promise<boolean> {
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (!session || session.draftType !== 'auction') return false
  const season = await loadSeasonDraftContext(leagueId)
  if (season && seasonDraftSessionError(season, session)) return false
  if (season && session.auctionState) return true
  const data = { ...(await buildInitialAuctionSessionUpdate(leagueId, session)), version: { increment: 1 }, updatedAt: new Date() }
  if (season) {
    const changed = await prisma.draftSession.updateMany({ where: { id: session.id, version: session.version, status: 'in_progress' }, data })
    return changed.count === 1
  }
  await prisma.draftSession.update({ where: { id: session.id }, data })
  return true
}
