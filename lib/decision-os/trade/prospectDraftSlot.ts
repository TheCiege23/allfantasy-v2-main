import type { TradeAssetInput } from '@/lib/trade-value-console/types'

type Pick = Extract<TradeAssetInput, { kind: 'pick' }>

/** The slot inside a round when all explicit references agree, or the tier estimate. */
export function prospectDraftSlot(pick: { round: number; overall?: number; roundPick?: number; tier?: Pick['tier'] }, teams: number) {
  if (!Number.isInteger(teams) || teams < 1 || !Number.isInteger(pick.round) || pick.round < 1) return null
  const before = (pick.round - 1) * teams
  const fromOverall = pick.overall == null ? null : pick.overall - before
  const exact = pick.roundPick ?? fromOverall
  if (exact != null && (!Number.isInteger(exact) || exact < 1 || exact > teams ||
    (fromOverall != null && fromOverall !== exact))) return null
  return { overall: before + (exact ?? pickSlotInRound(pick.tier, teams) + 1), exact: exact != null }
}

/** A pick the standings can place (`./sportPickSlots.ts`): the next draft's, owner known, and nobody named its slot. */
export function isProjectablePick(asset: TradeAssetInput, nextDraftYear: number): asset is Pick {
  return asset.kind === 'pick' && asset.year === nextDraftYear && Boolean(asset.originalRosterId?.trim()) &&
    asset.tier == null && asset.overall == null && asset.roundPick == null &&
    asset.pool !== 'devy' && asset.draftSide !== 'campus' && asset.draftSide !== 'combined'
}

/** A representative position in the requested third of a round, zero based. */
export function pickSlotInRound(tier: Pick['tier'], teams: number): number {
  const n = Math.max(1, Math.round(teams))
  if (tier === 'early') return Math.floor(n / 6)
  if (tier === 'late') return n - 1 - Math.floor(n / 6)
  return Math.floor(n / 2)
}
