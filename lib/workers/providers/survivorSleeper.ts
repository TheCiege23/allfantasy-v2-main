import 'server-only'
import { createTtlMemo } from '@/lib/ttl-memo'
/** Sleeper transport stays in the worker provider boundary; manager views read stored data. */
export async function fetchSGNflCatalog(): Promise<unknown> {
  const response = await fetch('https://api.sleeper.app/v1/players/nfl', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw Error('NFL player catalog HTTP ' + response.status)
  return response.json()
}
export async function fetchSGNflState(): Promise<{ season?: unknown; week?: unknown; season_type?: unknown }> {
  const response = await fetch('https://api.sleeper.app/v1/state/nfl', { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw Error('NFL season state is unavailable')
  return response.json()
}

// The endpoint returns every player for a week. Share one response across leagues,
// but never certify a final or correction from a completed, cached request.
type WeekResult = Map<string, unknown> | 'quota' | null
const pendingWeeks = new Map<string, Promise<WeekResult>>()
const recentWeeks = createTtlMemo<Map<string, unknown>>({ ttlMs: 30_000, maxEntries: 12 })

export async function fetchNflWeekPlayerMap(
  season: number, week: number, seasonType: string,
  options: { liveRead?: boolean; reportQuota?: boolean } = {},
): Promise<Map<string, unknown> | null> {
  const key = [season, week, seasonType].join('|')
  if (options.liveRead) {
    const cached = recentWeeks.get(key)
    if (cached) return new Map(cached)
  }
  let pending = pendingWeeks.get(key)
  if (!pending) {
    pending = fetchWeek(season, week, seasonType).then(result => {
      if (result instanceof Map && result.size) recentWeeks.set(key, result)
      return result
    }).finally(() => pendingWeeks.delete(key))
    pendingWeeks.set(key, pending)
  }
  const result = await pending
  if (result === 'quota') {
    if (options.reportQuota) throw Error('Sleeper quota exhausted for NFL weekly stats ' + season + ' week ' + week)
    return null
  }
  return result && new Map(result)
}

async function fetchWeek(season: number, week: number, seasonType: string): Promise<WeekResult> {
  const url = `https://api.sleeper.com/stats/nfl/${encodeURIComponent(season)}/${encodeURIComponent(week)}?season_type=${encodeURIComponent(seasonType)}`
  try {
    const { rateLimitManager } = await import('@/lib/workers/rate-limit-manager')
    const endpoint = 'stats/nfl/week'
    if (!await rateLimitManager.canCall('sleeper', endpoint).catch(() => true)) return 'quota'
    const startedAt = Date.now()
    const res = await fetch(url, { cache: 'no-store', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
    await rateLimitManager.recordCall('sleeper', endpoint, res.status, Date.now() - startedAt, { cached: false }).catch(() => undefined)
    if (!res.ok) return null
    return asPlayerStatMap(await res.json())
  } catch { return null }
}

/** Sleeper week-wide payload may be an object keyed by id, or an array of rows. */
function asPlayerStatMap(payload: unknown): Map<string, unknown> | null {
  if (!payload || typeof payload !== 'object') return null
  const map = new Map<string, unknown>()
  if (Array.isArray(payload)) {
    for (const row of payload) {
      const id = row && typeof row === 'object' ? String((row as { player_id?: unknown }).player_id ?? '') : ''
      const stats = row && typeof row === 'object' ? (row as { stats?: unknown }).stats ?? row : row
      if (id) map.set(id, stats)
    }
    return map
  }
  for (const [id, row] of Object.entries(payload as Record<string, unknown>)) {
    const stats = row && typeof row === 'object' ? (row as { stats?: unknown }).stats ?? row : row
    map.set(id, stats)
  }
  return map
}
