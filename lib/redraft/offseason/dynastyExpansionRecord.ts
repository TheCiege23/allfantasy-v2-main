/**
 * The expansion record (./dynastyExpansion.ts), with no server imports so screens can read it too: which teams were
 * added for a season, and the draft-order rule that puts them first.
 */
/** `League.settings` key: the teams added for a season — they pick first in that season's rookie draft. */
export const DYNASTY_EXPANSION_KEY = 'dynasty_expansion'

export type DynastyExpansionRecord = { season: number; rosterIds: string[] }

/** The expansion teams recorded for `season`, or none. Pure. */
export function readDynastyExpansion(settings: unknown, season: number): string[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const raw = (settings as Record<string, unknown>)[DYNASTY_EXPANSION_KEY]
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const r = raw as Record<string, unknown>
  if (Number(r.season) !== season || !Array.isArray(r.rosterIds)) return []
  return r.rosterIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

/**
 * A draft order with the season's expansion teams put first, in the order they were added — or the order
 * unchanged when there are none. An expansion team already in the order is moved to the front; one missing from it
 * (a lottery, a saved live order or last season's standings never knew it) is added. Slots are renumbered. Pure.
 */
export function withExpansionFirst<T extends { slot: number; rosterId: string; displayName: string }>(
  order: readonly T[] | null,
  expansion: ReadonlyArray<{ rosterId: string; displayName: string }>,
): T[] | null {
  if (!order) return null
  if (!expansion.length) return [...order]
  const ids = new Set(expansion.map((e) => e.rosterId))
  const front = expansion.map((e) => order.find((o) => o.rosterId === e.rosterId) ?? ({ slot: 0, rosterId: e.rosterId, displayName: e.displayName } as T))
  const rest = order.filter((o) => !ids.has(o.rosterId))
  return [...front, ...rest].map((o, i) => ({ ...o, slot: i + 1 }))
}
