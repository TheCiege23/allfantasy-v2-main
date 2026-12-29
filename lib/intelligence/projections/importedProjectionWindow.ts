/** Refresh attempted leagues plus a rotating slice of older imports. Every selected
 * league still gets a complete history, including activities from before this fire.
 *
 * The caller may run out of time before the end of the list. Each time a slice comes round again it
 * starts a quarter further in, so the same leagues are not the ones left out every time. */
export function importedProjectionWindow(
  historical: readonly (string | null)[], attempted: readonly string[], startedAt: number,
): string[] {
  const ids = [...new Set(historical.filter((id): id is string => !!id))].sort()
  const pageSize = 200
  const pages = Math.max(1, Math.ceil(ids.length / pageSize))
  const tick = Math.floor(startedAt / (4 * 60 * 60 * 1000))
  const start = (tick % pages) * pageSize
  const page = ids.slice(start, start + pageSize)
  const lead = Math.floor(((Math.floor(tick / pages) % 4) * page.length) / 4)
  return [...new Set([...attempted, ...page.slice(lead), ...page.slice(0, lead)])]
}
