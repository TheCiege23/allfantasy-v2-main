/**
 * MFL franchise ids are zero-padded strings ("0001"), stored verbatim as
 * `LeagueTeam.externalId`. `WeeklyMatchup.rosterId` is an `Int` column, so the
 * same id loses its leading zeros the moment it is written there — "0001"
 * becomes 1. Every reader that later does `String(rosterId)` to find a team
 * back by its `externalId` gets "1", which never matches the stored "0001"
 * again. See `lib/import-os/collector/index.ts` for the fuller writeup;
 * this file is the one place the comparison is done correctly, so it cannot
 * drift between the several call sites that each need it.
 *
 * Yahoo has the same gap in another shape: the team is stored under its whole key
 * ("449.l.12345.t.3") and its weekly rows under the number at the end of it ("3"),
 * so no Yahoo league ever found its own games (2026-12-25).
 *
 * Every function here is purely additive/no-op for any other id.
 */

function isPlainDigits(value: string): boolean {
  return /^\d+$/.test(value)
}

/** The team number at the end of a Yahoo team key, or null for any other id. */
function yahooTeamNumber(value: string): string | null {
  return /\.l\.[^.]+\.t\.(\d+)$/.exec(value)?.[1] ?? null
}

/**
 * True when `externalId` and `rosterId` name the same team, padding included.
 *
 * `rosterId` accepts `number | string` because `WeeklyMatchup.rosterId` itself
 * moved from Int to Text (see the schema comment and
 * prisma/migrations/20260903222531_weekly_matchup_roster_id_text) —
 * some callers still hand this a number, others already hand it the raw
 * string. Both are coerced to a string before comparing, so this keeps
 * working unchanged either way.
 */
export function rosterIdsMatch(
  externalId: string | null | undefined,
  rosterId: number | string,
): boolean {
  if (externalId == null) return false
  const rid = String(rosterId)
  if (externalId === rid) return true
  const team = yahooTeamNumber(externalId) ?? externalId
  return isPlainDigits(team) && isPlainDigits(rid) && Number(team) === Number(rid)
}

/**
 * The key(s) `externalId` should be registered under in a `{rosterId string ->
 * X}` lookup map, so a lookup by `String(rosterId)` still finds it even when
 * `externalId` carries leading zeros (or a Yahoo league key) `String(rosterId)` can never reproduce.
 */
export function rosterIdMapKeys(externalId: string): string[] {
  const yahoo = yahooTeamNumber(externalId)
  if (yahoo) return [externalId, String(Number(yahoo))]
  if (!isPlainDigits(externalId)) return [externalId]
  const normalized = String(Number(externalId))
  return normalized === externalId ? [externalId] : [externalId, normalized]
}

/** Build a `String(rosterId) -> value` map that is safe against that same padding loss. */
export function buildRosterIdMap<T, V = T>(
  items: readonly T[],
  getExternalId: (item: T) => string,
  getValue: (item: T) => V = (item) => item as unknown as V,
): Map<string, V> {
  const map = new Map<string, V>()
  for (const item of items) {
    const value = getValue(item)
    for (const key of rosterIdMapKeys(getExternalId(item))) map.set(key, value)
  }
  return map
}

/** Row roster id → the `externalId` its team is stored under, for one league's teams whose two ids differ. */
export function storedTeamIds(externalIds: Iterable<string | null | undefined>): Map<string, string> {
  const own = new Set([...externalIds].filter((id): id is string => Boolean(id)))
  return new Map([...own].flatMap((id) => rosterIdMapKeys(id).filter((key) => !own.has(key)).map((key) => [key, id] as const)))
}

/**
 * One league's weekly rows with each roster id replaced by the `externalId` its team is stored under, so
 * everything that joins them to teams by that id finds them. Rows that already match come back untouched.
 */
export function rowsUnderTeamIds<R extends { rosterId: string }>(
  rows: readonly R[],
  externalIds: Iterable<string | null | undefined>,
): R[] {
  const stored = storedTeamIds(externalIds)
  return rows.map((row) => {
    const id = stored.get(row.rosterId)
    return id ? { ...row, rosterId: id } : row
  })
}
