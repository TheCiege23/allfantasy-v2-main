import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { draftQueueKeyForRoster } from '@/lib/league/teamScopedKey'
import { rosterManagerKey } from '@/lib/league/rosterManager'
import { loadRookieAuctionAvailability } from './rookieAuctionAvailability'
import { loadDraftPositionRule, type DraftPositionRule } from '@/lib/live-draft-engine/draftPositionLimits'
import { loadLeagueRosteredPlayers, rosteredHolder } from '@/lib/live-draft-engine/rosteredPlayerGuard'
import { prepareSeasonDraftPool } from '@/lib/tournament/seasonDraftRefresh'
import { loadSeasonDraftContext, loadSeasonDraftPlayers } from '@/lib/tournament/seasonDraftRuntime'
import { nextSeasonNominator } from '@/lib/tournament/seasonAuctionPolicy'
import { selectSeasonAutodraft } from '@/lib/tournament/seasonDraftPolicy'
/**
 * Deterministic auction automation tick.
 * Handles timer-expiry resolution, optional auto-bid, and optional auto-nomination.
 */

import type { LeagueSport } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { DEFAULT_SPORT, normalizeToSupportedSport } from '@/lib/sport-scope'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { isOfflineDraft } from '@/lib/live-draft-engine/offlineDraft'
import { getOrphanRosterIdsForLeague } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import { isChimmyRunning } from '@/lib/inactive-manager/inactiveManagerMode'
import { resolveManagerProfile, type ManagerProfile } from '@/lib/inactive-manager/managerProfile'
import { getEffectiveLeagueRosterTemplate } from '@/lib/league/getEffectiveLeagueRosterTemplate'
import { marketPrices } from '@/lib/draft-helper/auctionAdvice'
import {
  auctionRosterSlots,
  chooseChimmyNomination,
  marketTier,
  planChimmyBidRound,
  teamRoomFor,
  type AuctionRosterSlot,
  type ChimmyAuctionTeam,
} from './chimmyAuctionBidding'
import { readPlayableChimmyLineups } from '@/lib/inactive-manager/chimmyPlayable'
import { getLiveADP } from '@/lib/adp-data'
import { getPlayerPoolForLeague } from '@/lib/sport-teams/SportPlayerPoolResolver'
import { appendPickToRosterDraftSnapshot } from '@/lib/live-draft-engine/RosterAssignmentService'
import type { AuctionNomination, SlotOrderEntry } from '@/lib/live-draft-engine/types'
import {
  getAuctionConfigForLeague,
  getAuctionStateFromSession,
  getAuctionNominationOrder,
  getBudgetsFromSession,
  nominatePlayer,
  placeBid,
  resolveAuctionWin,
  type AuctionConfig,
} from './AuctionEngine'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { auctionKeeperPositionsByRoster, auctionKeeperSpotsByRoster } from '@/lib/keeper/auctionKeeperCost'
import { settleChimmyBidding, SETTLE_MAX_ROUNDS } from './chimmyBidSettle'
import { runAuctionToCompletion, type AuctionAutoCompleteResult, type AutoCompleteRoom } from './auctionAutoComplete'
import { filterCandidatesForPlayerPool, isRookieRestrictedPlayerPool } from '@/lib/live-draft-engine/serverRookieStatus'
import {
  auctionBoardOf,
  auctionMarketOrder,
  auctionPlayersToOffer,
  auctionSideOf,
  auctionSideRoom,
  auctionSidesToNominate,
  auctionSlotsBySide,
  type AuctionSeatSides,
  type AuctionSide,
} from './auctionSeatSides'
import { loadAuctionCollegePool, loadAuctionSeatSides, withAuctionSides } from './auctionSeatSidesData'

export type AuctionAutomationAction =
  | { type: 'auto_bid'; rosterId: string; amount: number }
  | { type: 'auto_resolve'; sold: boolean; winnerRosterId?: string; amount?: number }
  | { type: 'auto_nominate'; rosterId: string; playerName: string; position: string }

export type AuctionAutomationTickResult = {
  changed: boolean
  actions: AuctionAutomationAction[]
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeNominationIndex(index: number, slotOrderLength: number): number {
  if (slotOrderLength <= 0) return 0
  const safe = Number.isFinite(index) ? Math.floor(index) : 0
  return ((safe % slotOrderLength) + slotOrderLength) % slotOrderLength
}

function isExpired(timerEndAt: Date | null | undefined, now: Date): boolean {
  return Boolean(timerEndAt && timerEndAt.getTime() <= now.getTime())
}

function dedupeNominationKey(playerName: string, position: string): string {
  return `${normalizeName(playerName)}|${String(position || '').trim().toUpperCase()}`
}

async function loadAutoNominationCandidates(
  leagueId: string,
  sport: LeagueSport,
  draftedNames: Set<string>,
  requireId = false,
): Promise<AuctionNomination[]> {
  const candidates: AuctionNomination[] = []
  const seen = new Set<string>()
  const push = (candidate: AuctionNomination | null | undefined) => {
    if (!candidate?.playerName || !candidate?.position || (requireId && !candidate.playerId?.trim())) return
    const nameKey = normalizeName(candidate.playerName)
    if (!nameKey || draftedNames.has(nameKey)) return
    const key = dedupeNominationKey(candidate.playerName, candidate.position)
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({
      playerName: candidate.playerName.trim(),
      position: candidate.position.trim().toUpperCase(),
      team: candidate.team ?? null,
      playerId: candidate.playerId ?? null,
      byeWeek: candidate.byeWeek ?? null,
    })
  }

  if (sport === 'NFL' && !requireId) {
    const adp = await getLiveADP('redraft', 300).catch(() => [])
    for (const entry of adp) {
      push({
        playerName: String(entry.name ?? ''),
        position: String(entry.position ?? ''),
        team: entry.team ?? null,
        playerId: null,
        byeWeek: entry.bye ?? null,
      })
    }
  }

  const pool = await getPlayerPoolForLeague(leagueId, sport, { limit: 500 }).catch(() => [])
  for (const player of pool) {
    push({
      playerName: String(player.full_name ?? ''),
      position: String(player.position ?? ''),
      team: player.team_abbreviation ?? null,
      playerId: player.external_source_id ?? player.player_id ?? null,
      byeWeek: null,
    })
  }

  return candidates
}

async function appendLatestAuctionPickToRoster(
  leagueId: string,
  sessionId: string,
  winnerRosterId: string
): Promise<void> {
  const latestPick = await prisma.draftPick.findFirst({
    where: { sessionId },
    orderBy: { overall: 'desc' },
    select: {
      playerName: true,
      position: true,
      team: true,
      playerId: true,
      byeWeek: true,
    },
  })
  if (!latestPick) return
  await appendPickToRosterDraftSnapshot(leagueId, winnerRosterId, {
    playerName: latestPick.playerName,
    position: latestPick.position,
    team: latestPick.team ?? null,
    playerId: latestPick.playerId ?? null,
    byeWeek: latestPick.byeWeek ?? null,
  }).catch(() => {})
}

/**
 * The nominator's saved draft queue (`DraftQueue.order`, keyed by session and user — the same queue a
 * snake draft's autopick reads), minus anyone already drafted. An empty seat or an orphan team has
 * no queue.
 */
async function loadNominatorQueue(sessionId: string, rosterId: string, draftedNames: Set<string>): Promise<AuctionNomination[]> {
  let order: Array<Record<string, unknown>> = []
  try {
    const roster = await prisma.roster.findFirst({ where: { id: rosterId }, select: { platformUserId: true, managerUserId: true } })
    const managerId = roster ? rosterManagerKey(roster) : null
    // Each team has its own queue; an unowned team has none.
    const userId = managerId && !isSeatPlaceholderUserId(managerId) ? (await draftQueueKeyForRoster(rosterId)) ?? managerId : null
    if (!userId) return []
    const row = await prisma.draftQueue.findUnique({ where: { sessionId_userId: { sessionId, userId } }, select: { order: true } })
    if (Array.isArray(row?.order)) order = row.order as Array<Record<string, unknown>>
  } catch {
    return [] // An unreadable queue falls back to the player pool rather than stalling the nomination.
  }
  const out: AuctionNomination[] = []
  for (const entry of order) {
    const playerName = String(entry?.playerName ?? '').trim()
    const position = String(entry?.position ?? '').trim().toUpperCase()
    if (!playerName || !position || draftedNames.has(normalizeName(playerName))) continue
    out.push({
      playerName,
      position,
      team: (entry.team as string | null | undefined) ?? null,
      playerId: (entry.playerId as string | null | undefined) ?? null,
      byeWeek: (entry.byeWeek as number | null | undefined) ?? null,
    })
  }
  return out
}

/**
 * Run one deterministic automation pass for auction drafts.
 * Safe to call on every poll/reconnect; when no condition is met it is a no-op.
 */
/** Whether Chimmy runs this roster for its current owner (an empty seat or an absent manager's team). */
async function chimmyRunsRoster(leagueId: string, rosterId: string): Promise<boolean> {
  const [league, roster] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, userId: true } }),
    prisma.roster.findFirst({ where: { id: rosterId, leagueId }, select: { platformUserId: true } }),
  ])
  if (!league || !roster) return false
  return isChimmyRunning(await readPlayableChimmyLineups(league), rosterId, roster.platformUserId ?? null)
}

/**
 * The teams Chimmy bids and nominates for, with the manager identity each one plays as. Same rule as a
 * snake-draft Chimmy pick (lib/inactive-manager/chimmyDraftPersonality.ts): a team Chimmy PLAYS, still
 * owned by whoever it was switched on for. A team with Chimmy off, or one a manager has since taken,
 * is not in the map, so nothing is ever bid for it.
 */
async function loadChimmyProfiles(leagueId: string, rosterIds: readonly string[]): Promise<Map<string, ManagerProfile>> {
  const out = new Map<string, ManagerProfile>()
  if (rosterIds.length === 0) return out
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, userId: true } })
  if (!league) return out
  const playable = await readPlayableChimmyLineups(league)
  for (const rosterId of rosterIds) {
    const autopilot = playable[rosterId]?.autopilot
    if (!autopilot) continue
    const roster = await prisma.roster.findFirst({ where: { id: rosterId, leagueId }, select: { platformUserId: true } })
    if (!roster || !isChimmyRunning(playable, rosterId, roster.platformUserId ?? null)) continue
    out.set(rosterId, resolveManagerProfile({ rosterId, style: autopilot.style, savedPersonality: autopilot.personality }))
  }
  return out
}

/**
 * The league's draftable roster seats, or null when the roster cannot be read (then Chimmy does not bid). A Devy or C2C
 * startup has two sets, one for each side a player can be on; any other auction has one, and reads it for everybody.
 */
async function loadAuctionRosterSlots(leagueId: string, sides: AuctionSeatSides | null): Promise<Record<AuctionSide, AuctionRosterSlot[]> | null> {
  try {
    const { slots } = (await getEffectiveLeagueRosterTemplate(leagueId)).template
    if (sides) return auctionSlotsBySide(slots)
    const all = auctionRosterSlots(slots)
    return all.length > 0 ? { pro: all, college: all } : null
  } catch {
    return null
  }
}

/**
 * The player pool in market (ADP) order, kept for a minute per league: bidding runs on every room
 * poll, and the order does not move during a draft. Drafted players are removed by the caller.
 */
const MARKET_POOL_TTL_MS = 60_000
const MARKET_POOL_MAX_LEAGUES = 200
const marketPoolMemo = new Map<string, { at: number; pool: AuctionNomination[] }>()

/** Tests only. */
export function resetAuctionMarketPoolCache(): void {
  marketPoolMemo.clear()
}

/** The pros in market order, then for a Devy or C2C startup the college players its teams still have seats for. */
async function loadMarketPool(leagueId: string, sport: LeagueSport, requireId = false, sided: { sides: AuctionSeatSides; session: SidedSession } | null = null): Promise<AuctionNomination[]> {
  const key = `${leagueId}|${sport}|${requireId}|${sided?.sides.limits.college ?? 'any'}`
  const hit = marketPoolMemo.get(key)
  if (hit && Date.now() - hit.at < MARKET_POOL_TTL_MS) return hit.pool
  let pool = await loadAutoNominationCandidates(leagueId, sport, new Set(), requireId)
  if (sided) {
    // By the engine's own test, so nobody is put up whom the engine refuses, and the clock never stops on him.
    const pros = (await withAuctionSides(sided.sides, pool)).filter((player) => auctionSideOf(player) === 'pro')
    const college = await loadAuctionCollegePool(leagueId, sided.session, sided.sides, new Set(pros.map((player) => normalizeName(player.playerName))))
    pool = [...(sided.sides.limits.pro > 0 ? pros : []), ...college]
  }
  if (pool.length > 0) {
    if (marketPoolMemo.size >= MARKET_POOL_MAX_LEAGUES) marketPoolMemo.clear()
    marketPoolMemo.set(key, { at: Date.now(), pool })
  }
  return pool
}

type SidedSession = Parameters<typeof loadAuctionCollegePool>[1]

type AuctionSessionView = SidedSession & {
  picks: ReadonlyArray<{ rosterId: string; playerName: string; position: string; assetType?: string | null }>
  /** Auction keepers (`keeperConfig.auctionKeepers`) fill roster spots without a pick. */
  keeperConfig?: unknown
  draftModeLabel?: string | null
}

/**
 * The room's price for each available player (lib/draft-helper/auctionAdvice.ts `marketPrices`, the
 * model the draft room's auction advice shows): the money the room can still spend, shared across the
 * players it still has to buy, in market order.
 */
function priceMarket(args: {
  pool: readonly AuctionNomination[]
  session: AuctionSessionView
  slotOrder: readonly SlotOrderEntry[]
  budgets: Record<string, number>
  minBid: number
}): { value: (playerName: string) => number; rank: (playerName: string) => number | null } {
  const seen = new Set<string>()
  const order: Array<{ name: string }> = []
  for (const player of args.pool) {
    const name = normalizeName(player.playerName)
    if (!name || seen.has(name)) continue
    seen.add(name)
    order.push({ name })
  }
  const ranks = new Map(order.map((p, index) => [p.name, index]))
  const prices = marketPrices(order, {
    minBid: args.minBid,
    teams: args.slotOrder.map((entry) => ({
      budget: Number(args.budgets[entry.rosterId] ?? 0),
      openSlots: openSpotsFor(args.session, entry.rosterId),
    })),
  })
  return {
    value: (playerName) => prices.get(normalizeName(playerName)) ?? args.minBid,
    rank: (playerName) => ranks.get(normalizeName(playerName)) ?? null,
  }
}

/** Roster spots a team still has to fill: the bid engine's own rule (rounds minus its picks and its auction keepers). */
function openSpotsFor(session: AuctionSessionView, rosterId: string): number {
  const kept = auctionKeeperSpotsByRoster(session)[rosterId] ?? 0
  return Math.max(0, session.rounds - session.picks.filter((pick) => pick.rosterId === rosterId).length - kept)
}

/**
 * Every player on a team's board counts toward its positions: auction wins and keepers alike. `side`: only the players
 * it has there, in a Devy or C2C startup.
 */
function heldPositions(session: AuctionSessionView, rosterId: string, side: AuctionSide | null = null): string[] {
  return [
    ...session.picks.filter((pick) => pick.rosterId === rosterId && pick.playerName.trim() && (!side || auctionSideOf(pick) === side)).map((pick) => pick.position),
    ...(side === 'college' ? [] : auctionKeeperPositionsByRoster(session)[rosterId] ?? []),
  ]
}

function chimmyTeam(
  session: AuctionSessionView,
  budgets: Record<string, number>,
  rosterId: string,
  profile: ManagerProfile,
  positionRule: DraftPositionRule | null,
  side: AuctionSide | null,
): ChimmyAuctionTeam {
  const ownPositions = heldPositions(session, rosterId, side)
  return {
    rosterId,
    budget: Number(budgets[rosterId] ?? 0),
    openSpots: openSpotsFor(session, rosterId),
    ownPositions,
    ...(positionRule ? { withinLimits: (position: string) => positionRule.allows(ownPositions, position) } : {}),
    profile,
    enabled: true,
  }
}

/** Whether a player can still be bought in this auction: the same roster check a nomination passes. */
async function loadAuctionAvailability(leagueId: string, session: { draftModeLabel?: string | null }): Promise<(player: AuctionNomination) => boolean> {
  const isDispersal = session.draftModeLabel === 'dispersal' || (session as { dispersalPoolConfig?: unknown }).dispersalPoolConfig != null
  if (session.draftModeLabel === 'rookie') return loadRookieAuctionAvailability(leagueId)
  const rostered = isDispersal ? null : await loadLeagueRosteredPlayers(leagueId)
  return (candidate) => !rostered || !rosteredHolder(rostered, candidate)
}

/**
 * One round of Chimmy bids on the open lot (./chimmyAuctionBidding.ts decides; this only reads the room
 * and sends the bids). Every bid goes through `placeBid`, the function a manager's bid uses, which
 * re-reads the auction under its lock: a bid the room has moved past is refused there, and the round
 * stops. Each team bids at most once, and the team holding the high bid is left out.
 */
async function runChimmyBidRound(args: {
  leagueId: string
  session: AuctionSessionView & { draftModeLabel?: string | null }
  sport: LeagueSport
  lot: AuctionNomination
  currentBid: number
  currentBidderRosterId: string | null
  config: Pick<AuctionConfig, 'minBid' | 'minBidIncrement'>
  budgets: Record<string, number>
  slotOrder: readonly SlotOrderEntry[]
  sides: AuctionSeatSides | null
}): Promise<AuctionAutomationAction[]> {
  const { leagueId, session, lot, sides } = args
  const board = auctionBoardOf(session)
  const side = sides ? auctionSideOf(lot) : null
  const rosterIds = [...new Set(args.slotOrder.map((entry) => entry.rosterId))]
  const bidders = rosterIds.filter((id) => id !== args.currentBidderRosterId && (!sides || !side || auctionSideRoom(sides, board, id)[side] > 0))
  const profiles = await loadChimmyProfiles(leagueId, bidders)
  if (profiles.size === 0) return []
  const slots = await loadAuctionRosterSlots(leagueId, sides)
  if (!slots) return []

  const drafted = new Set(session.picks.map((pick) => normalizeName(pick.playerName)))
  const available = await loadAuctionAvailability(leagueId, session)
  const positionRule = await loadDraftPositionRule(leagueId).catch(() => null)
  const pool = (await loadMarketPool(leagueId, args.sport, false, sides && { sides, session })).filter((player) => !drafted.has(normalizeName(player.playerName)))
  const minBid = Number(args.config.minBid) || 1
  const market = priceMarket({ pool: sides ? auctionMarketOrder(sides, board, rosterIds, pool) : pool, session, slotOrder: args.slotOrder, budgets: args.budgets, minBid })
  const plan = planChimmyBidRound({
    teams: [...profiles].map(([rosterId, profile]) => chimmyTeam(session, args.budgets, rosterId, profile, positionRule, side)),
    lot: {
      playerName: lot.playerName,
      position: lot.position,
      value: market.value(lot.playerName),
      tier: marketTier(market.rank(lot.playerName), args.slotOrder.length),
      unavailable: drafted.has(normalizeName(lot.playerName)) || !available(lot),
    },
    slots: slots[auctionSideOf(lot)],
    currentBid: args.currentBid,
    currentBidderRosterId: args.currentBidderRosterId,
    minBid,
    minIncrement: Number(args.config.minBidIncrement) || 1,
  })

  const actions: AuctionAutomationAction[] = []
  for (const bid of plan) {
    const placed = await placeBid(leagueId, bid.rosterId, bid.amount)
    if (!placed.success) break
    actions.push({ type: 'auto_bid', rosterId: bid.rosterId, amount: bid.amount })
  }
  return actions
}

/**
 * Chimmy bid rounds on the open lot (./chimmyBidSettle.ts). `maxRounds: 1` is one round, what a room
 * poll runs (the room polls every few seconds, so rounds follow each other anyway). The cron, which is
 * all an unattended room gets, runs rounds until no Chimmy team raises: each round re-reads the room, so
 * a manager's bid in between is answered like any bid, and it stops before the lot's clock runs out.
 * Only while the bid clock is running: a frozen or untimed lot is not restarted by a Chimmy bid.
 */
async function runChimmyBidding(args: {
  leagueId: string
  sessionId: string
  sport: LeagueSport
  config: Pick<AuctionConfig, 'minBid' | 'minBidIncrement'>
  slotOrder: readonly SlotOrderEntry[]
  sides: AuctionSeatSides | null
  maxRounds: number
}): Promise<AuctionAutomationAction[]> {
  const actions: AuctionAutomationAction[] = []
  type View = { key: string; timerEndAt: number; session: AuctionSessionView & { id: string; draftModeLabel?: string | null; auctionBudgets?: unknown; auctionBudgetPerTeam?: number | null; slotOrder?: unknown }; lot: AuctionNomination; currentBid: number; currentBidderRosterId: string | null }
  await settleChimmyBidding<View>({
    read: async () => {
      const s = await prisma.draftSession.findFirst({
        where: { leagueId: args.leagueId },
        orderBy: CURRENT_DRAFT_SESSION_ORDER,
        include: { picks: { orderBy: { overall: 'asc' } } },
      })
      if (!s || s.id !== args.sessionId || s.status !== 'in_progress' || !s.timerEndAt) return null
      const st = getAuctionStateFromSession(s)
      if (!st?.currentNomination) return null
      return {
        key: `${normalizeName(st.currentNomination.playerName)}|${st.nominationOrderIndex}`,
        timerEndAt: s.timerEndAt.getTime(),
        session: s,
        lot: st.currentNomination,
        currentBid: st.currentBid,
        currentBidderRosterId: st.currentBidderRosterId,
      }
    },
    round: async (view) => {
      const bids = await runChimmyBidRound({
        leagueId: args.leagueId, session: view.session, sport: args.sport, lot: view.lot, currentBid: view.currentBid,
        currentBidderRosterId: view.currentBidderRosterId, config: args.config, budgets: getBudgetsFromSession(view.session), slotOrder: args.slotOrder, sides: args.sides,
      }).catch(() => [] as AuctionAutomationAction[])
      actions.push(...bids)
      return bids.length
    },
    now: () => Date.now(),
    maxRounds: args.maxRounds,
  }).catch(() => null)
  return actions
}

/** How far down the market a Chimmy nomination looks. */
const NOMINATION_LOOKAHEAD = 80

/**
 * A Chimmy team's nomination, by roster need and manager identity (./chimmyAuctionBidding.ts). The
 * absent manager's own queue still comes first, for a player the roster can hold. Null when the roster
 * or the identity cannot be read, and the caller keeps the first available player.
 */
async function chooseChimmyAuctionNomination(args: {
  leagueId: string
  session: AuctionSessionView
  rosterId: string
  queue: readonly AuctionNomination[]
  pool: readonly AuctionNomination[]
  eligible: (candidate: AuctionNomination) => boolean
  /** Every player still to be bought, in market order: what the prices are read from. */
  market: readonly AuctionNomination[]
  config: Pick<AuctionConfig, 'minBid'>
  budgets: Record<string, number>
  slotOrder: readonly SlotOrderEntry[]
  positionRule: DraftPositionRule | null
  sides: AuctionSeatSides | null
}): Promise<AuctionNomination | null> {
  const profile = (await loadChimmyProfiles(args.leagueId, [args.rosterId])).get(args.rosterId)
  if (!profile) return null
  const slots = await loadAuctionRosterSlots(args.leagueId, args.sides)
  if (!slots) return null
  const teamFor = (candidate: AuctionNomination) => chimmyTeam(args.session, args.budgets, args.rosterId, profile, args.positionRule, args.sides && auctionSideOf(candidate))
  const queued = args.queue.find((candidate) => args.eligible(candidate) && teamRoomFor(teamFor(candidate), candidate.position, slots[auctionSideOf(candidate)]) !== 'none')
  if (queued) return queued
  const pool = args.pool.filter(args.eligible)
  if (pool.length === 0) return null
  const minBid = Number(args.config.minBid) || 1
  const market = priceMarket({ pool: args.market.filter(args.eligible), session: args.session, slotOrder: args.slotOrder, budgets: args.budgets, minBid })
  const chosen = chooseChimmyNomination({
    team: teamFor(pool[0]!),
    slots: slots[auctionSideOf(pool[0]!)],
    minBid,
    candidates: pool.slice(0, NOMINATION_LOOKAHEAD).map((player) => ({
      player,
      position: player.position,
      value: market.value(player.playerName),
      tier: marketTier(market.rank(player.playerName), args.slotOrder.length),
    })),
  })
  return chosen?.player ?? null
}

export type AuctionAutomationTickOptions = {
  /**
   * Run Chimmy bid rounds on the open lot until no Chimmy team raises (bounded), instead of one round.
   * The cron passes it (lib/live-draft-engine/expired-picks/processExpiredDraftPicks.ts): with nobody in
   * the room it is the only thing that runs, about once a minute.
   */
  settleChimmyBids?: boolean
}

export async function runAuctionAutomationTick(leagueId: string, options: AuctionAutomationTickOptions = {}): Promise<AuctionAutomationTickResult> {
  const actions: AuctionAutomationAction[] = []
  const bidRounds = options.settleChimmyBids ? SETTLE_MAX_ROUNDS : 1
  const now = new Date()

  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } }, league: { select: { sport: true } } },
  })
  if (!session || session.draftType !== 'auction' || session.status !== 'in_progress') {
    return { changed: false, actions }
  }

  const state = getAuctionStateFromSession(session)
  if (!state) return { changed: false, actions }

  const slotOrder = (session.slotOrder as unknown as SlotOrderEntry[]) ?? []
  if (slotOrder.length === 0) return { changed: false, actions }

  const uiSettings = await getDraftUISettingsForLeague(leagueId)
  // Held in person: the commissioner enters every sale, so nothing nominates, bids or sells by itself (offlineDraft.ts).
  if (uiSettings.executionMode === 'offline') return { changed: false, actions }
  const config = await getAuctionConfigForLeague(leagueId, session)
  const budgets = getBudgetsFromSession(session)
  const season = await loadSeasonDraftContext(leagueId)
  if (season && await prepareSeasonDraftPool(leagueId)) return { changed: false, actions }
  const sides = season ? null : await loadAuctionSeatSides(leagueId, session)
  const nominationOrder = getAuctionNominationOrder(slotOrder, state)
  const nominationIndex = season ? nextSeasonNominator(slotOrder, state.nominationOrderIndex, session.picks, session.rounds, budgets, config.minBid) : normalizeNominationIndex(state.nominationOrderIndex, nominationOrder.length)
  const currentNominator = nominationIndex === null ? undefined : nominationOrder[nominationIndex]
  const orphanRosterIds = uiSettings.orphanTeamAiManagerEnabled
    ? await getOrphanRosterIdsForLeague(leagueId)
    : []
  const nominatorIsOrphan = currentNominator != null && orphanRosterIds.includes(currentNominator.rosterId)
  /*
   * A team Chimmy manages (lib/inactive-manager, up to 4 per league) acts in an auction whatever the
   * orphan-AI setting says: nobody else will nominate or bid for it. It nominates as soon as it is its
   * turn, like a snake-draft Chimmy pick, rather than letting the nomination clock run down.
   */
  const nominatorIsChimmy = currentNominator != null && await chimmyRunsRoster(leagueId, currentNominator.rosterId)

  /*
   * The bid clock ran out. Tournament expiry preserves the winning bid; no synthetic late bids. An
   * unbid lot needs no bid placed here either: the nominator opened it at the minimum, and
   * resolveAuctionWin awards an unbid lot to its nominator. (A late bid could not land anyway —
   * placeBid refuses once the clock has run out.)
   */
  if (state.currentNomination && isExpired(session.timerEndAt, now)) {
    const resolve = await resolveAuctionWin(leagueId, { now })
    if (resolve.success) {
      if (resolve.sold && resolve.winnerRosterId && !resolve.rosterUpdated) {
        await appendLatestAuctionPickToRoster(leagueId, session.id, resolve.winnerRosterId)
      }
      actions.push({
        type: 'auto_resolve',
        sold: Boolean(resolve.sold),
        winnerRosterId: resolve.winnerRosterId,
        amount: resolve.amount,
      })
    }
    return { changed: actions.length > 0, actions }
  }

  const sport = normalizeToSupportedSport(
    (session.league?.sport as string | null | undefined) ?? session.sportType ?? DEFAULT_SPORT
  ) as LeagueSport

  /*
   * A player is up and the clock is running: each team Chimmy runs decides whether to raise, as the
   * manager identity it plays as. Not in a published tournament, whose auction follows its own frozen
   * rules. A failure here never stops the tick: the lot simply goes on without a Chimmy bid.
   */
  if (state.currentNomination) {
    // Only while the bid clock is running: a frozen or untimed lot is not restarted by a Chimmy bid.
    if (!season && session.timerEndAt && !isExpired(session.timerEndAt, now)) {
      actions.push(...(await runChimmyBidding({ leagueId, sessionId: session.id, sport, config, slotOrder, sides, maxRounds: bidRounds })))
    }
    return { changed: actions.length > 0, actions }
  }

  // No active nomination: optional auto-nomination when nomination clock expires.
  const autoNominationAllowed =
    Boolean(season) || uiSettings.auctionAutoNominationEnabled || nominatorIsChimmy ||
    (uiSettings.orphanTeamAiManagerEnabled && nominatorIsOrphan)
  const nominateNow = isExpired(session.timerEndAt, now) || nominatorIsChimmy
  if (!state.currentNomination && autoNominationAllowed && nominateNow && currentNominator) {
    const normalizedSport = sport
    const draftedNames = new Set(session.picks.map((pick) => normalizeName(pick.playerName)))
    let first: AuctionNomination | undefined
    if (season) {
      const pool = await loadSeasonDraftPlayers(leagueId, season.config.sport)
      const taken = new Set(pool.filter(p => draftedNames.has(normalizeName(p.playerName))).map(p => p.playerId))
      const own = session.picks.filter(p => p.rosterId === currentNominator.rosterId && p.playerName.trim() && p.position.trim()).map(p => ({ playerId: p.playerId ?? '', playerName: p.playerName, position: p.position }))
      const selected = selectSeasonAutodraft(season.config, own, pool, taken)
      first = selected ? {
        playerName: selected.playerName,
        position: selected.position,
        team: selected.team ?? null,
        playerId: selected.playerId,
        byeWeek: null,
      } : undefined
    } else {
      // The nominator's own draft queue first, in their order; then the player pool.
      let queue = (await loadNominatorQueue(session.id, currentNominator.rosterId, draftedNames))
        .filter(player => !config.salaryCapStartup || player.playerId?.trim())
      let pool: AuctionNomination[]
      let market: AuctionNomination[]
      if (sides) {
        // A Devy or C2C startup: only the sides the engine would take from this team, the one it fills next first.
        const rosterIds = [...new Set(slotOrder.map((entry) => entry.rosterId))]
        const board = auctionBoardOf(session)
        const mayOffer = auctionSidesToNominate(sides, board, rosterIds, currentNominator.rosterId)
        queue = (await withAuctionSides(sides, queue)).filter((player) => mayOffer.includes(auctionSideOf(player)))
        market = (await loadMarketPool(leagueId, normalizedSport, config.salaryCapStartup, { sides, session })).filter((player) => !draftedNames.has(normalizeName(player.playerName)))
        pool = auctionPlayersToOffer(mayOffer, market)
        market = auctionMarketOrder(sides, board, rosterIds, market)
      } else {
        market = pool = await loadAutoNominationCandidates(leagueId, normalizedSport, draftedNames, config.salaryCapStartup)
      }
      // Apply the same stored-player and roster checks as a nomination.
      const [available, allowed] = await Promise.all([
        loadAuctionAvailability(leagueId, session),
        isRookieRestrictedPlayerPool(session.playerPool)
          ? filterCandidatesForPlayerPool(leagueId, session.playerPool, [...queue, ...pool], (player) => player)
          : Promise.resolve([...queue, ...pool]),
      ])
      const allowedPlayers = new Set(allowed)
      const eligible = (candidate: AuctionNomination) => allowedPlayers.has(candidate) && available(candidate)
      // A nomination is the nominator's own opening bid, so a player over the league's position limit is passed by.
      const positionRule = await loadDraftPositionRule(leagueId).catch(() => null)
      const held = heldPositions(session, currentNominator.rosterId)
      first = allowed.find((candidate) => available(candidate) && (!positionRule || positionRule.allows(held, candidate.position))) ?? allowed.find(available)
      // A Chimmy team names a player by its roster need and manager identity, not just the first by ADP.
      if (first && nominatorIsChimmy) {
        first = (await chooseChimmyAuctionNomination({
          leagueId, session, rosterId: currentNominator.rosterId, queue, pool, market, eligible, config, budgets, slotOrder, positionRule, sides,
        }).catch(() => null)) ?? first
      }
    }
    if (!first) return { changed: false, actions }

    const nominate = await nominatePlayer(leagueId, first, currentNominator.rosterId, season ? { autoMinimumBid: true } : undefined)
    if (nominate.success) {
      actions.push({
        type: 'auto_nominate',
        rosterId: currentNominator.rosterId,
        playerName: first.playerName,
        position: first.position,
      })
      /*
       * The other Chimmy teams answer the new lot in this same tick. With nobody in the draft room the
       * tick only runs from the cron, about once a minute, and a bid clock is usually shorter than that:
       * without this round an unattended lot would close before any Chimmy team could bid on it.
       */
      if (!season) {
        actions.push(...(await runChimmyBidding({ leagueId, sessionId: session.id, sport, config, slotOrder, sides, maxRounds: bidRounds })))
      }
    }
  }

  return { changed: actions.length > 0, actions }
}

/**
 * Finish an auction draft now, lot by lot, through the engine (./auctionAutoComplete.ts). Each team
 * nominates and bids as its manager identity: the one Chimmy plays it as, or a neutral one for a team
 * a person runs. Used by the dynasty kickoff (lib/redraft/offseason/finishRookieDraftAtKickoff.ts) for
 * a rookie auction nobody finished. Not for a published tournament, whose auction follows frozen rules.
 */
export async function completeAuctionDraftNow(leagueId: string, opts: { deadlineAt: number }): Promise<AuctionAutoCompleteResult> {
  const first = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { league: { select: { sport: true } } },
  })
  const empty: AuctionAutoCompleteResult = { completed: false, lots: 0, sold: 0, filled: 0, total: 0, stopped: 'no_session' }
  if (!first || first.draftType !== 'auction') return empty
  if (first.status === 'completed') return { ...empty, completed: true, stopped: 'completed' }
  if (await loadSeasonDraftContext(leagueId)) return { ...empty, stopped: 'not_running', detail: 'season_tournament' }
  if (await isOfflineDraft(leagueId)) return { ...empty, stopped: 'not_running', detail: 'offline_draft' }
  const sessionId = first.id
  const sport = normalizeToSupportedSport((first.league?.sport as string | null | undefined) ?? first.sportType ?? DEFAULT_SPORT) as LeagueSport
  const config = await getAuctionConfigForLeague(leagueId, first)
  const slotOrderIds = ((first.slotOrder as unknown as SlotOrderEntry[]) ?? []).map((e) => e.rosterId)
  const chimmy = await loadChimmyProfiles(leagueId, [...new Set(slotOrderIds)])
  const neutral = new Map<string, ManagerProfile>()
  const profileFor = (rosterId: string): ManagerProfile => {
    const own = chimmy.get(rosterId)
    if (own) return own
    let n = neutral.get(rosterId)
    if (!n) {
      // A person's team gets a neutral value manager: even-handed, no position lean.
      n = resolveManagerProfile({ rosterId, style: 'dynasty_owner', savedPersonality: 'BALANCED' })
      neutral.set(rosterId, n)
    }
    return n
  }
  const available = await loadAuctionAvailability(leagueId, first)
  const restrictCandidates = (candidates: AuctionNomination[]) => isRookieRestrictedPlayerPool(first.playerPool)
    ? filterCandidatesForPlayerPool(leagueId, first.playerPool, candidates, (player) => player)
    : Promise.resolve(candidates)

  const positionRule = await loadDraftPositionRule(leagueId).catch(() => null)
  const sides = await loadAuctionSeatSides(leagueId, first)
  const slots = await loadAuctionRosterSlots(leagueId, sides)

  const readRoom = async (): Promise<AutoCompleteRoom | null> => {
    const include = { picks: { orderBy: { overall: 'asc' as const } } }
    let s = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, include })
    // The last sale of a two-draft startup's first auction opens the second draft, which is then the current one.
    if (s && s.id !== sessionId) s = await prisma.draftSession.findFirst({ where: { id: sessionId, status: 'completed' }, include })
    if (!s) return null
    const state = getAuctionStateFromSession(s)
    const slotOrder = (s.slotOrder as unknown as SlotOrderEntry[]) ?? []
    const order = getAuctionNominationOrder(slotOrder, state)
    const index = normalizeNominationIndex(state?.nominationOrderIndex ?? 0, order.length)
    return {
      status: s.status,
      rounds: s.rounds,
      slotOrder,
      nominatorRosterId: order[index]?.rosterId ?? null,
      turn: state?.nominationOrderIndex ?? 0,
      lot: state?.currentNomination ?? null,
      currentBid: state?.currentBid ?? 0,
      currentBidderRosterId: state?.currentBidderRosterId ?? null,
      timerEndAt: s.timerEndAt ? s.timerEndAt.getTime() : null,
      budgets: getBudgetsFromSession(s),
      picks: s.picks,
      keeperSpots: auctionKeeperSpotsByRoster(s),
      keeperPositions: auctionKeeperPositionsByRoster(s),
      minBid: Number(config.minBid) || 1,
      minIncrement: Number(config.minBidIncrement) || 1,
    }
  }

  return runAuctionToCompletion(
    {
      readRoom,
      slots: slots && [...slots.pro, ...(sides ? slots.college : [])],
      sides: sides && slots && { ...sides, slots },
      marketPool: async () => restrictCandidates(await loadMarketPool(leagueId, sport, config.salaryCapStartup, sides && { sides, session: first })),
      eligible: player => (!config.salaryCapStartup || !!player.playerId?.trim()) && available(player),
      ...(positionRule ? { withinLimits: positionRule.allows } : {}),
      queueFor: async (rosterId) => {
        const s = await readRoom()
        const queue = await loadNominatorQueue(sessionId, rosterId, new Set((s?.picks ?? []).map((p) => normalizeName(p.playerName))))
        return restrictCandidates(sides ? await withAuctionSides(sides, queue) : queue)
      },
      profileFor,
      nominate: (player, rosterId) => nominatePlayer(leagueId, player, rosterId),
      bid: (rosterId, amount) => placeBid(leagueId, rosterId, amount),
      close: async () => {
        const resolved = await resolveAuctionWin(leagueId, { force: true })
        if (resolved.success && resolved.sold && resolved.winnerRosterId && !resolved.rosterUpdated) {
          await appendLatestAuctionPickToRoster(leagueId, sessionId, resolved.winnerRosterId)
        }
        return resolved
      },
      now: () => Date.now(),
    },
    { deadlineAt: opts.deadlineAt },
  )
}
