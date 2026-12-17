import type { RunDueResult } from './runDueSleeperLeagues'

// Only report aggregate counts. Run keys contain private league identifiers,
// and raw errors can contain provider URLs or authentication details.
export function syncFailureWarnings(summary: Pick<RunDueResult, 'results' | 'failed' | 'errored'>): string[] {
  if (!summary.failed && !summary.errored) return []
  const counts = new Map<string, number>()
  for (const row of summary.results ?? []) {
    if (!row.error && row.status !== 'failed') continue
    const provider = /^(sleeper|espn|yahoo|fantrax|fleaflicker|mfl):/i.exec(row.runKey)?.[1]?.toLowerCase() ?? 'unknown'
    const key = provider + (row.error ? ' exception' : ' failed')
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const detail = [...counts].sort().map(([key, count]) => key + '=' + count).join(', ')
  return ['Connected league sync: ' + (detail || `failed=${summary.failed}, exceptions=${summary.errored ?? 0}`)]
}
