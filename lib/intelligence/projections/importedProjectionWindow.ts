/** Refresh attempted leagues plus a rotating slice of older imports. Every selected
 * league still gets a complete history, including activities from before this fire. */
export function importedProjectionWindow(
  historical: readonly (string | null)[], attempted: readonly string[], startedAt: number,
): string[] {
  const ids = [...new Set(historical.filter((id): id is string => !!id))].sort()
  const pageSize = 200
  const pages = Math.max(1, Math.ceil(ids.length / pageSize))
  const tick = Math.floor(startedAt / (4 * 60 * 60 * 1000))
  const start = (tick % pages) * pageSize
  return [...new Set([...attempted, ...ids.slice(start, start + pageSize)])]
}
