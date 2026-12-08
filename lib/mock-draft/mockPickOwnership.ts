import { isRoundReversed } from '@/lib/draft-order/pickOrder'

export type MockPickTransfer = { round: number; slot: number; ownerSlot: number }

export function prepareMockPickOwners(
  transfers: readonly MockPickTransfer[],
  draft: { teamCount: number; rounds: number; draftType: string; reversalRound?: number | null },
): Record<number, number> {
  const owners: Record<number, number> = {}
  if (draft.draftType === 'auction') return owners
  for (const { round, slot, ownerSlot } of transfers) {
    if (![round, slot, ownerSlot].every(Number.isInteger) || round < 1 || round > draft.rounds ||
      slot < 1 || slot > draft.teamCount || ownerSlot < 1 || ownerSlot > draft.teamCount) continue
    const reversed = isRoundReversed(round, { snake: draft.draftType === 'snake', reversalRound: draft.reversalRound })
    const overall = (round - 1) * draft.teamCount + (reversed ? draft.teamCount + 1 - slot : slot)
    // Records represent current ownership in sequence. A pick can trade back to its original team.
    if (slot === ownerSlot) delete owners[overall]
    else owners[overall] = ownerSlot
  }
  return owners
}
