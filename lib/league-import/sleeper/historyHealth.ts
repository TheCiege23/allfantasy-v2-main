export type HistoryCoverage = {
  inactiveSeasons?: number[]
  openingManagers?: { season: number; rosterId: number; matched: number }[]
  draftOrders?: { season: number; draftId: string; rosters: number[]; accounts: number }[]
  emptyWeeks?: number
  verifiedLineups: number | null
  verifiedTradeIds: number | null
  unresolvedTrades: number | null
  eliminatedSlots: number | null
  unavailableDraftSeasons: number[]
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function readCoverage(value: unknown): HistoryCoverage | undefined {
  if (!value || typeof value !== 'object') return
  const data = value as Record<string, unknown>
  if (!Array.isArray(data.unavailableDraftSeasons)) return
  const inactiveSeasons = Array.isArray(data.inactiveSeasons) ? data.inactiveSeasons
    .filter(y => Number.isInteger(y) && y >= 2000 && y < 3000).map(Number) : []
  const openingManagers = Array.isArray(data.openingManagers) ? data.openingManagers.flatMap(m =>
    m && Number.isInteger(m.season) && m.season >= 2000 && m.season < 3000 &&
      (count(m.rosterId) ?? 0) > 0 && (count(m.matched) ?? 0) >= 3
      ? [{ season: Number(m.season), rosterId: Number(m.rosterId), matched: Number(m.matched) }] : []) : []
  const orders = Array.isArray(data.draftOrders) ? data.draftOrders.flatMap(order => {
    if (!order || typeof order.draftId !== 'string' || !/^\d+$/.test(order.draftId) ||
        !Number.isInteger(order.season) || !Array.isArray(order.rosters) || !order.rosters.length ||
        order.rosters.length > 256 || !order.rosters.every((id: unknown) => (count(id) ?? 0) > 0)) return []
    return [{ season: Number(order.season), draftId: String(order.draftId),
      rosters: order.rosters.map(Number), accounts: count(order.accounts) ?? 0 }]
  }) : []
  return {
    ...(inactiveSeasons.length ? { inactiveSeasons } : {}),
    ...(openingManagers.length ? { openingManagers } : {}),
    ...(orders.length ? { draftOrders: orders } : {}),
    ...(count(data.emptyWeeks) ? { emptyWeeks: Number(data.emptyWeeks) } : {}),
    verifiedLineups: count(data.verifiedLineups),
    verifiedTradeIds: count(data.verifiedTradeIds),
    unresolvedTrades: count(data.unresolvedTrades),
    eliminatedSlots: count(data.eliminatedSlots),
    unavailableDraftSeasons: [...new Set(data.unavailableDraftSeasons.filter((year): year is number =>
      typeof year === 'number' && Number.isInteger(year) && year >= 2000 && year < 3000))],
  }
}

// Older audits stored these specific findings as failures. Never downgrade an
// unrecognized error or pass provider error text through the manage endpoint.
const auditedGaps = /^(?:Sleeper supplied no usable lineup for (\d+) team-week slots\. Available lineups matched\. )?(\d+) completed trades? (?:has|have) at least one roster without a manager link\. All completed trade IDs matched\. Sleeper listed a completed draft without selections\.$/
const states = ['pending', 'failed', 'partial', 'source_unavailable', 'complete', 'unknown', 'skipped'] as const

export function readSleeperHistoryHealth(settings: unknown) {
  const s = (settings ?? {}) as Record<string, unknown>
  const raw = states.find(state => state === s.historicalBackfillStatus) ?? 'unknown'
  const audit = raw === 'failed' && typeof s.historicalBackfillError === 'string'
    ? auditedGaps.exec(s.historicalBackfillError.trim()) : null
  const coverage = ['complete', 'partial', 'source_unavailable'].includes(raw) ? readCoverage(s.sleeperHistoryCoverage) : undefined
  return {
    status: audit ? 'partial' as const : raw,
    coverage,
    verified: raw === 'complete' && coverage?.verifiedLineups != null && coverage.verifiedTradeIds != null &&
      coverage.unresolvedTrades === 0 && !coverage.unavailableDraftSeasons.length,
    unresolvedTrades: audit ? count(Number(audit[2])) : coverage?.unresolvedTrades,
    recheckSlots: audit?.[1] ? count(Number(audit[1])) : null,
    draftUnavailable: !!audit || !!coverage?.unavailableDraftSeasons.length,
  }
}
export type SleeperHistoryHealth = ReturnType<typeof readSleeperHistoryHealth>
