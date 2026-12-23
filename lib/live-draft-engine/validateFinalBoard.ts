import { hasPlayerCopy, inventoryLot, isNonplayer } from './draftInventory'
import { planRookieAuction, type RookieAuctionTrade } from './auction/rookieAuctionPickPolicy'
import { parseRookieAuctionSettings } from './auction/rookieAuctionSettings'
import type { DraftSession, DraftPick } from '@prisma/client'
import { getSlotInRoundForOverall } from './DraftOrderService'
import { resolvePickOwner } from './PickOwnershipResolver'
import { buildKeeperLocks } from './keeper/KeeperDraftOrder'
import { isDraftPickRowEmpty, isDraftPickSkipped } from './draftPickEmpty'
import type { KeeperSelection } from './keeper/types'
import type { SlotOrderEntry, TradedPickRecord } from './types'

export class DraftBlocker extends Error {
  constructor(readonly code: string, readonly roster?: string) { super(code) }
}

export function nativeBoard(s: Pick<DraftSession, 'sessionKind' | 'sleeperDraftId'>) {
  return s.sessionKind === 'live' && !s.sleeperDraftId
}

export function validateFinalBoard(s: DraftSession & { picks: DraftPick[] }, members: string[]) {
  const { teamCount, rounds, draftType, thirdRoundReversal } = s
  const order = s.slotOrder as unknown as SlotOrderEntry[]
  const trades = (s.tradedPicks ?? []) as unknown as TradedPickRecord[]
  const selections = (s.keeperSelections ?? []) as unknown as KeeperSelection[]
  if (!nativeBoard(s) || !['snake','linear','auction'].includes(draftType)) throw new DraftBlocker('authority')
  if (teamCount < 1 || rounds < 1 || !Array.isArray(order) || order.length !== teamCount ||
      new Set(order.map(x => x.rosterId)).size !== teamCount ||
      order.some((_, i) => !order.some(x => x.slot === i + 1))) throw new DraftBlocker('order')
  for (const seat of order) if (!members.includes(seat.rosterId)) throw new DraftBlocker('membership', seat.rosterId)
  const auction = draftType === 'auction'
  const state = s.auctionState as Record<string, unknown> | null
  if (auction && (state?.currentNomination || state?.currentBid || state?.currentBidderRosterId)) throw new DraftBlocker('open_bid')
  const type = draftType as 'snake' | 'linear' | 'auction'
  const locks = buildKeeperLocks(selections, order, trades, teamCount, rounds, type, thirdRoundReversal, s.reversalRound)
  if (locks.length !== selections.length || new Set(locks.map(l => l.overall)).size !== selections.length ||
      locks.some(l => !s.picks.some(p => p.overall === l.overall && p.source === 'keeper' &&
        p.rosterId === l.rosterId && p.playerId === l.playerId))) throw new DraftBlocker('keeper')
  const players: typeof s.picks = []
  const assets = new Set<string>()
  const copies = s.playerCopies ?? 1
  if (!Number.isSafeInteger(copies) || copies < 1) throw new DraftBlocker('inventory')
  if (!auction && s.picks.length !== teamCount * rounds) throw new DraftBlocker('inventory')
  for (const [i,p] of s.picks.entries()) {
    const slot = getSlotInRoundForOverall({ overall: p.overall, teamCount, draftType: type, thirdRoundReversal, reversalRound: s.reversalRound })
    if (p.overall !== i + 1 || isDraftPickRowEmpty(p) || p.round !== Math.ceil(p.overall / teamCount) ||
        p.slot !== slot || p.sessionId !== s.id) throw new DraftBlocker('inventory')
    if (!order.some(x => x.rosterId === p.rosterId) || (!auction &&
        (resolvePickOwner(p.round, slot, order, trades)?.rosterId !== p.rosterId ||
        (p.originalRosterId && p.originalRosterId !== order.find(x => x.slot === slot)?.rosterId)))) {
      throw new DraftBlocker('ownership', p.rosterId)
    }
    const forfeited = (p.pickMetadata as { forfeited?: boolean } | null)?.forfeited === true
    if (isDraftPickSkipped(p) && !auction &&
        ((p.source === 'auto' || p.source === 'commissioner') && p.playerName === '(Skipped)' ||
          p.source === 'commissioner' && forfeited)) continue
    if (isDraftPickSkipped(p) || !p.playerId?.trim() || !p.playerName.trim() || !p.position.trim() ||
        p.position === 'EMPTY' || !hasPlayerCopy(players, p.playerId, p.rosterId, p.assetType && p.assetType !== 'player' ? 1 : copies)) throw new DraftBlocker('identity', p.rosterId)
    if (p.source === 'keeper' && !locks.some(l => l.overall === p.overall)) throw new DraftBlocker('keeper')
    if (isNonplayer(p)) {
      const lot = inventoryLot(s, p)
      if (!lot || !members.includes(lot.sourceRosterId)) throw new DraftBlocker('inventory', p.rosterId)
      const key = lot.assetType === 'draft_pick' ? 'pick:' + lot.pickId : 'faab:' + lot.id
      if (assets.has(key)) throw new DraftBlocker('inventory', p.rosterId)
      assets.add(key)
    } else if (p.assetType && !['player','devy_pick','c2c_college'].includes(p.assetType)) {
      throw new DraftBlocker('inventory', p.rosterId)
    }
    players.push(p)
    if (auction && (!p.amount || p.amount < 1)) throw new DraftBlocker('price', p.rosterId)
  }
  let opening: Record<string, number> = {}
  if (auction && state?.rookieAuction) {
    const plan = state.rookieAuction as { trades?: RookieAuctionTrade[] }
    const parsed = parseRookieAuctionSettings(plan)
    if (!parsed.ok || !Array.isArray(plan.trades)) throw new DraftBlocker('budget')
    opening = planRookieAuction({ ...parsed.value, trades: plan.trades, rounds, slotOrder: order }).budgets
  }
  if (auction) for (const { rosterId } of order) {
    const sales = s.picks.filter(p => p.rosterId === rosterId)
    const remaining = (s.auctionBudgets as Record<string, number> | null)?.[rosterId]
    if (sales.length !== rounds || remaining == null || remaining < 0 ||
        remaining + sales.reduce((n,p) => n + (p.amount ?? 0), 0) !== (opening[rosterId] ?? s.auctionBudgetPerTeam ?? 200)) {
      throw new DraftBlocker('budget', rosterId)
    }
  }
  return order.map(x => x.rosterId)
}
