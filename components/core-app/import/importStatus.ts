import type { Existing } from './useImportHistory'

export type Connection = 'checking' | 'unknown' | 'expired' | 'ok'

export function needsAttention(r: Existing, auth: Connection) {
  // A pasted copy is as old as the day it was pasted, by design. The row says so and offers to connect it.
  return !r.paused && !r.pasted && (r.freshness?.state === 'failed' || r.freshness?.state === 'stale' ||
    (r.platform === 'espn' && auth === 'expired'))
}

export function summarize(rows: Existing[], auth: Connection) {
  let fresh = 0, issues = 0, paused = 0, last = 0
  for (const row of rows) {
    const time = Date.parse(row.freshness?.lastSyncedAt ?? '')
    if (Number.isFinite(time)) last = Math.max(last, time)
    if (row.paused) paused++
    else if (needsAttention(row, auth)) issues++
    else if (!row.pasted && row.freshness?.state === 'fresh' && (row.platform !== 'espn' || auth === 'ok')) fresh++
  }
  return { fresh, issues, paused, other: rows.length - fresh - issues - paused, last }
}

export function orderPlatforms<T extends { provider: string }>(options: readonly T[], rows: Existing[], enabled: (p: T) => boolean) {
  const count = new Map<string, number>()
  for (const row of rows) count.set(row.platform, (count.get(row.platform) ?? 0) + 1)
  const score = (p: T) => enabled(p) ? count.get(p.provider) ?? 0 : -1
  const sorted = [...options].sort((a, b) => score(b) - score(a))
  return { sorted, recommended: sorted.length && score(sorted[0]) > 0 ? sorted[0].provider : null }
}

export type ReviewRow = {
  season?: string
  leagueType?: string
  previouslyDeleted?: boolean
}
export type Filters = { season: string; kind: string; status: string }
export const clearFilters: Filters = { season: '', kind: '', status: '' }
export function includesRow(row: ReviewRow, filters: Filters, imported = false) {
  const status = imported ? 'imported' : row.previouslyDeleted ? 'removed' : 'new'
  return (!filters.season || String(row.season) === filters.season) &&
    (!filters.kind || row.leagueType === filters.kind) &&
    (!filters.status || filters.status === status)
}
