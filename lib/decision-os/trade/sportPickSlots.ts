import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { PickSlotProjection } from '@/lib/trade-value/pickSlotProjection'
import { isProjectablePick } from './prospectDraftSlot'

/**
 * Where the next rookie draft's picks land in a dynasty league outside the NFL.
 *
 * 🛑 THE LAST-PLACE TEAM'S 1ST AND THE CHAMPION'S 1ST WERE ONE PRICE (trade engine audit, 2026-12-21). NFL picks
 * have followed their original owner's finish since 2026-10-11; every other sport priced all of them at the
 * middle of the round — 3,293 each in an NBA league whose early 1st is 4,912 and late 1st 2,439. This is the NFL
 * projection itself (`loadPickSlotProjection`), on this sport's own weeks.
 */
type SlotLeague = { id: string; settings: unknown; season?: number | null; status?: string | null }
export type LoadSportPickSlots = (args: { league: SlotLeague; sport: string }) => Promise<PickSlotProjection | null>

const loadStored: LoadSportPickSlots = async ({ league, sport }) => {
  // Imported when a deal needs it: that module reaches back into the graders.
  const { loadPickSlotProjection } = await import('@/lib/trade-value-console/leagueTradePricing')
  return loadPickSlotProjection({ leagueId: league.id, settings: league.settings, season: league.season, status: league.status, sport })
}

/** One read per grader, and only when a deal carries a pick it can place. A failed read prices the middle of the round. */
export function sportPickSlots(league: SlotLeague | null, sport: string, load: LoadSportPickSlots = loadStored) {
  let slots: Promise<PickSlotProjection | null> | null = null
  return async (assets: readonly TradeAssetInput[], nextDraftYear: number): Promise<PickSlotProjection | null> => {
    if (!league || !assets.some((asset) => isProjectablePick(asset, nextDraftYear))) return null
    const loaded = await (slots ??= load({ league, sport }).catch(() => null))
    return loaded?.draftYear === nextDraftYear ? loaded : null
  }
}
