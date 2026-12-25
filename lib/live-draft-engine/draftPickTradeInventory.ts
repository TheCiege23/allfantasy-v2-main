/**
 * Shared helpers for draft pick trade builder: upcoming owned picks and overall resolution.
 */

import { getSlotInRoundForOverall } from '@/lib/live-draft-engine/DraftOrderService'
import { resolvePickOwner } from '@/lib/live-draft-engine/PickOwnershipResolver'
import type { TradedPickRecord } from '@/lib/live-draft-engine/types'

type SlotOrderEntry = { slot: number; rosterId: string; displayName: string }

export type UpcomingPick = { overall: number; round: number; slot: number }

export function resolveOverallForRoundSlot(params: {
  round: number
  slot: number
  teamCount: number
  draftType: 'snake' | 'linear' | 'auction'
  thirdRoundReversal: boolean
  /** Reversal at any round (step 4b); null = the 3RR flag decides. */
  reversalRound?: number | null
}): number | null {
  const startOverall = (params.round - 1) * params.teamCount + 1
  const endOverall = params.round * params.teamCount
  for (let overall = startOverall; overall <= endOverall; overall += 1) {
    const derivedSlot = getSlotInRoundForOverall({
      overall,
      teamCount: params.teamCount,
      draftType: params.draftType,
      thirdRoundReversal: params.thirdRoundReversal, reversalRound: params.reversalRound ?? null,
    })
    if (derivedSlot === params.slot) return overall
  }
  return null
}

export const KEEPER_PICK_REFUSAL = 'That pick holds a keeper, so it cannot be traded.'

/**
 * Whether a pick holds a keeper. The keeper follows whoever owns the pick, so such a pick never trades: the other
 * team's pick would be burned on a player who stays on the first team's roster, and the first team pays nothing.
 */
export function keeperPickCheck(keeperSelections: unknown, slotOrder: Array<{ slot: number; rosterId: string }>) {
  const keepers = Array.isArray(keeperSelections)
    ? (keeperSelections as Array<{ rosterId?: string; roundCost?: number; pickSlot?: number | null }>)
    : []
  const held = new Set(
    keepers.map((k) => {
      const column = k.pickSlot != null ? (slotOrder.find((e) => e.slot === k.pickSlot)?.rosterId ?? k.rosterId) : k.rosterId
      return `${Number(k.roundCost)}:${column}`
    }),
  )
  return (round: number, originalRosterId: string | undefined) => held.has(`${Number(round)}:${originalRosterId}`)
}

export function computeUpcomingOwnedPicks(params: {
  totalPicks: number
  pickedOverall: Set<number>
  teamCount: number
  draftType: 'snake' | 'linear' | 'auction'
  thirdRoundReversal: boolean
  /** Reversal at any round (step 4b); null = the 3RR flag decides. */
  reversalRound?: number | null
  slotOrder: SlotOrderEntry[]
  tradedPicks: TradedPickRecord[]
  ownerRosterId: string
  /** The draft's keepers: a pick that holds one is left out, because it cannot be traded. */
  keeperSelections?: unknown
}): UpcomingPick[] {
  const holdsKeeper = keeperPickCheck(params.keeperSelections, params.slotOrder)
  const picks: UpcomingPick[] = []
  for (let overall = 1; overall <= params.totalPicks; overall += 1) {
    if (params.pickedOverall.has(overall)) continue
    const round = Math.ceil(overall / params.teamCount)
    const slot = getSlotInRoundForOverall({
      overall,
      teamCount: params.teamCount,
      draftType: params.draftType,
      thirdRoundReversal: params.thirdRoundReversal, reversalRound: params.reversalRound ?? null,
    })
    const owner = resolvePickOwner(round, slot, params.slotOrder, params.tradedPicks)
    if (owner?.rosterId === params.ownerRosterId && !holdsKeeper(round, params.slotOrder.find((e) => e.slot === slot)?.rosterId)) {
      picks.push({ overall, round, slot })
    }
  }
  return picks
}
