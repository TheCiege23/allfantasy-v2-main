/**
 * AF places the league's LOCKED keepers on its draft board, for EVERY keeper league (owner, 2026-12-02).
 *
 * It used to run only for AF Commissioner leagues that switched it on. Every other league's keepers
 * reached the board only if the draft happened to be created AFTER the window locked, so a draft
 * created while keepers were still open left each team with both the player and the pick.
 *
 * Every locked `KeeperRecord` of the keeper window takes his team's own pick in the round he costs
 * (./keeperBoardPlacement), on the league's current PRE-DRAFT board:
 *
 *   - when keepers lock (./selectionEngine `lockKeeperSelections`, deadline cron included)
 *   - when the next season's draft is created (lib/live-draft-engine/createNextLeagueDraft.ts);
 *     a window that is still open places nothing yet, and the lock above finishes the job
 *   - on the hourly sweep, for a locked window whose keepers never reached the board
 *   - on demand, from the commissioner (POST …/draft/keepers/auto-place)
 *
 * An AUCTION board has no round picks: its keepers are written to `keeperConfig.auctionKeepers`
 * (player + price), which keeps them out of the player pool and is what the auction's starting
 * budgets subtract (./auctionKeeperCost, lib/live-draft-engine/auction/AuctionEngine.ts).
 *
 * Writes only `DraftSession.keeperSelections` / `keeperConfig` (JSON), never a schema change. A keeper
 * the commissioner placed by hand with an override stays, and his round is not reused.
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { commissionerHasKeeperAutomation } from './keeperCommissionerPlan'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { draftRosterIdForOwner } from '@/lib/live-draft-engine/createNextLeagueDraft'
import type { KeeperConfig, KeeperSelection } from '@/lib/live-draft-engine/keeper/types'
import type { KeeperAutoPlacementSummary, SlotOrderEntry, TradedPickRecord } from '@/lib/live-draft-engine/types'
import { resolveKeeperRules } from './keeperRules'
import { pickKey, placeKeepersOnBoard, type KeeperForBoard } from './keeperBoardPlacement'
import type { AuctionKeeper } from './auctionKeeperCost'

export { commissionerHasKeeperAutomation }

export type KeeperAutoBoardOutcome =
  | { ok: true; draftSessionId: string; summary: KeeperAutoPlacementSummary }
  | { ok: false; code: 'NOT_ENABLED' | 'NOT_ENTITLED' | 'NO_PRE_DRAFT_BOARD' | 'AUCTION_DRAFT' | 'NO_LOCKED_KEEPERS' | 'LEAGUE_NOT_FOUND'; message: string }

const norm = (s: string) => s.trim().toLowerCase()

export type KeeperPlacementOptions = {
  /** Kept for callers written when placement was a paid switch; it no longer changes anything. */
  requireSetting?: boolean
  /** Only this window's keepers (the season the draft is for). Omitted: the league's latest window. */
  seasonId?: string
  /** The sweep's mode: leave a board alone once a placement has run on it (a commissioner may have edited it since). */
  onlyIfNeverPlaced?: boolean
}

/** Place the locked keepers on the pre-draft board. Free for every keeper league. */
export async function placeLockedKeepersOnDraftBoard(
  leagueId: string,
  options: KeeperPlacementOptions = {},
): Promise<KeeperAutoBoardOutcome> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, userId: true, settings: true, keeperCostSystem: true, keeperRoundPenalty: true, keeperInflationRate: true, keeperConflictRule: true, keeperCount: true },
  })
  if (!league) return { ok: false, code: 'LEAGUE_NOT_FOUND', message: 'League not found' }

  const draft = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (!draft || draft.status !== 'pre_draft') {
    return { ok: false, code: 'NO_PRE_DRAFT_BOARD', message: 'Keepers go on the board before the draft starts. There is no draft waiting to start.' }
  }
  const isAuction = draft.draftType === 'auction'
  const current = (draft.keeperConfig && typeof draft.keeperConfig === 'object' ? draft.keeperConfig : {}) as unknown as KeeperConfig
  if (options.onlyIfNeverPlaced && current.autoPlacement) {
    return { ok: true, draftSessionId: draft.id, summary: current.autoPlacement }
  }

  // The window these keepers belong to. A window that is still OPEN has nothing locked to place: its
  // keepers land when it locks, never last season's in their place.
  const window = await prisma.keeperSelectionSession.findFirst({
    where: { leagueId, ...(options.seasonId ? { seasonId: options.seasonId } : {}) },
    orderBy: [{ openedAt: 'desc' }],
    select: { seasonId: true, status: true },
  })
  const windowLocked = window != null && ((window as { status?: string | null }).status ?? 'locked') === 'locked'
  const locked = window && windowLocked
    ? await prisma.keeperRecord.findMany({
        where: { leagueId, seasonId: window.seasonId, status: 'locked', ...(isAuction ? {} : { costRound: { not: null } }) },
        orderBy: [{ costRound: 'asc' }, { playerName: 'asc' }],
        select: { rosterId: true, playerId: true, playerName: true, position: true, team: true, costRound: true, costAuctionValue: true },
      })
    : []
  if (!window || !windowLocked || locked.length === 0) {
    return { ok: false, code: 'NO_LOCKED_KEEPERS', message: 'No locked keepers to place yet. Keepers are placed once they lock.' }
  }

  // A season roster's owner → the draft roster a pick is made for (the same mapping the next draft uses).
  const [seasonRosters, draftRosters] = await Promise.all([
    prisma.redraftRoster.findMany({ where: { leagueId, seasonId: window.seasonId }, select: { id: true, ownerId: true } }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } }),
  ])
  const ownerBySeasonRoster = new Map(seasonRosters.map((r) => [r.id, r.ownerId]))
  const unmapped: KeeperAutoPlacementSummary['flagged'] = []
  const keepers: KeeperForBoard[] = []
  const auctionKeepers: AuctionKeeper[] = []
  for (const k of locked) {
    const ownerId = ownerBySeasonRoster.get(k.rosterId)
    const rosterId = ownerId ? draftRosterIdForOwner(ownerId, draftRosters) : null
    if (!rosterId) {
      unmapped.push({ rosterId: k.rosterId, playerId: k.playerId, playerName: k.playerName, costRound: k.costRound ?? 0, message: `${k.playerName}'s team could not be matched to a team on the draft board. The commissioner needs to place him.` })
      continue
    }
    if (isAuction) {
      auctionKeepers.push({ rosterId, playerId: k.playerId, playerName: k.playerName, position: k.position, team: k.team ?? null, cost: Math.max(0, Math.round(k.costAuctionValue ?? 0)) })
      continue
    }
    keepers.push({ rosterId, playerId: k.playerId, playerName: k.playerName, position: k.position, team: k.team ?? null, costRound: k.costRound! })
  }

  // Selections the commissioner entered by hand stay; an earlier auto run is replaced.
  const existing = (Array.isArray(draft.keeperSelections) ? (draft.keeperSelections as unknown as KeeperSelection[]) : [])
  const autoNames = new Set(keepers.map((k) => `${k.rosterId}|${norm(k.playerName)}`))
  const manual = existing.filter((s) => !s.autoPlaced && !autoNames.has(`${s.rosterId}|${norm(s.playerName)}`))
  const slotOrder = (draft.slotOrder as unknown as SlotOrderEntry[]) ?? []
  const reserved = new Map<string, Set<string>>()
  for (const s of manual) {
    const slot = s.pickSlot ?? slotOrder.find((e) => e.rosterId === s.rosterId)?.slot
    if (slot != null) reserved.set(s.rosterId, (reserved.get(s.rosterId) ?? new Set()).add(pickKey(s.roundCost, slot)))
  }

  const placement = placeKeepersOnBoard(resolveKeeperRules(league), keepers, {
    slotOrder,
    tradedPicks: Array.isArray(draft.tradedPicks) ? (draft.tradedPicks as unknown as TradedPickRecord[]) : [],
    rounds: draft.rounds,
  }, reserved)

  const selections: KeeperSelection[] = [...manual, ...placement.selections]
  const perRoster = new Map<string, number>()
  for (const s of selections) perRoster.set(s.rosterId, (perRoster.get(s.rosterId) ?? 0) + 1)
  const summary: KeeperAutoPlacementSummary = {
    at: new Date().toISOString(),
    placed: placement.selections.length,
    moved: placement.selections.filter((s) => s.placementNote).length,
    flagged: [...unmapped, ...placement.flagged.map(({ rosterId, playerId, playerName, costRound, message }) => ({ rosterId, playerId, playerName, costRound, message }))],
  }
  if (isAuction) {
    summary.placed = auctionKeepers.length
    for (const k of auctionKeepers) perRoster.set(k.rosterId, (perRoster.get(k.rosterId) ?? 0) + 1)
  }
  const config: KeeperConfig = {
    ...current,
    maxKeepers: Math.max(current.maxKeepers ?? 0, league.keeperCount ?? 0, ...perRoster.values(), 0),
    ...(isAuction ? { auctionKeepers } : {}),
    autoPlacement: summary,
  }

  // Nothing to change (a repeat run): no write, so the board's version does not move.
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  if (
    current.autoPlacement &&
    same(existing, selections) &&
    same(current.auctionKeepers, config.auctionKeepers) &&
    same(current.autoPlacement.flagged, summary.flagged) &&
    current.maxKeepers === config.maxKeepers
  ) {
    return { ok: true, draftSessionId: draft.id, summary: current.autoPlacement }
  }

  // Optimistic on `version`: a commissioner edit that lands mid-run is not overwritten.
  const written = await prisma.draftSession.updateMany({
    where: { id: draft.id, version: draft.version, status: 'pre_draft' },
    data: {
      keeperSelections: selections as unknown as Prisma.InputJsonValue,
      keeperConfig: config as unknown as Prisma.InputJsonValue,
      version: { increment: 1 },
      updatedAt: new Date(),
    },
  })
  if (written.count === 0) {
    return { ok: false, code: 'NO_PRE_DRAFT_BOARD', message: 'The draft board changed while keepers were being placed. Try again.' }
  }
  return { ok: true, draftSessionId: draft.id, summary }
}

/**
 * The automatic hooks: never throws, never blocks the lock or the draft it runs after. The name is
 * from when this was a paid switch; it now runs for every keeper league.
 */
export async function autoPlaceKeepersIfEnabled(leagueId: string, options: KeeperPlacementOptions = {}): Promise<KeeperAutoBoardOutcome | null> {
  try {
    return await placeLockedKeepersOnDraftBoard(leagueId, options)
  } catch (error) {
    console.error('[keeper] automatic keeper placement failed', { leagueId, error: error instanceof Error ? error.message : error })
    return null
  }
}
