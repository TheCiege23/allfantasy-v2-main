export const SPECIAL_ROOKIE_ORDER_MODES = ['consolation_finish', 'draft_wheel', 'nba_lottery'] as const

export type SpecialRookieOrderMode = (typeof SPECIAL_ROOKIE_ORDER_MODES)[number]
export type DraftWheel = { firstSeason: number; franchises: string[] }

/** `nba_2027` is the default. */
export type RookieLotteryFormat = 'nba_2027' | 'weighted'
/** Finished draws may also be `classic`, the 2019 to 2026 NBA odds that `weighted` replaced. */
export type RookieLotteryDrawFormat = RookieLotteryFormat | 'classic'
/** How the teams that missed the playoffs are ranked, which sets their ball counts. */
export type RookieLotteryRanking = 'record' | 'max_pf'

export function rookieLotterySettings(settings: unknown): { format: RookieLotteryFormat; ranking: RookieLotteryRanking } {
  const config = (settings as { rookie_draft_order?: { lotteryFormat?: unknown; lotteryRanking?: unknown } } | null)?.rookie_draft_order
  return {
    // A league that had picked the classic odds moves to the weighted lottery for its next draw.
    format: config?.lotteryFormat === 'weighted' || config?.lotteryFormat === 'classic' ? 'weighted' : 'nba_2027',
    ranking: config?.lotteryRanking === 'max_pf' ? 'max_pf' : 'record',
  }
}

export const SPECIAL_ROOKIE_ORDER_LABELS: Record<SpecialRookieOrderMode, string> = {
  consolation_finish: 'Consolation Bracket Finish',
  draft_wheel: 'Draft Wheel',
  nba_lottery: 'NBA-style Ball Lottery',
}

export function isSpecialRookieOrderMode(value: unknown): value is SpecialRookieOrderMode {
  return SPECIAL_ROOKIE_ORDER_MODES.some((mode) => mode === value)
}

export function activeSpecialRookieOrder(settings: unknown): SpecialRookieOrderMode | null {
  const config = (settings as { rookie_draft_order?: { enabled?: boolean; mode?: unknown } } | null)?.rookie_draft_order
  return config?.enabled === true && isSpecialRookieOrderMode(config.mode) ? config.mode : null
}

export function rotateDraftWheel(wheel: DraftWheel, franchises: readonly string[], season: number): string[] {
  const active = new Set(franchises)
  const order = wheel.franchises.filter((id) => active.has(id))
  const seated = new Set(order)
  order.push(...franchises.filter((id) => !seated.has(id)).sort())
  if (!order.length) return []
  const offset = Math.max(0, season - wheel.firstSeason) % order.length
  return [...order.slice(offset), ...order.slice(0, offset)]
}

export function consolationFinishOrder(
  nonPlayoffIds: readonly string[],
  finishOrder: readonly string[],
  finalistIds: readonly string[],
): string[] {
  const eligible = new Set(nonPlayoffIds)
  const placed = [...new Set([...finalistIds, ...finishOrder].filter((id) => eligible.has(id)))]
  const placedIds = new Set(placed)
  return [...placed, ...nonPlayoffIds.filter((id) => !placedIds.has(id))]
}