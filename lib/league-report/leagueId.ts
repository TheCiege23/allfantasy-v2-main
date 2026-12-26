/**
 * A Sleeper league id as it may appear in our URLs and cache keys: digits only. It is put into a
 * provider path, so anything else is refused here rather than encoded. Client-safe.
 */
export function normalizeSleeperLeagueId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const id = raw.trim()
  return /^\d{6,24}$/.test(id) ? id : null
}
