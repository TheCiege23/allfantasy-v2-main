import { isFantraxAccessRefusal } from '@/lib/league-import/fantrax/accessMessage'
import type { RunDueResult } from './runDueSleeperLeagues'

type Summary = Pick<RunDueResult, 'results' | 'failed' | 'errored'>

/** A league whose sync did nothing only because Fantrax refuses the integration. */
function isRefused(row: RunDueResult['results'][number]): boolean {
  return !row.error && row.status === 'failed' && row.runKey.startsWith('fantrax:') && isFantraxAccessRefusal(row.result?.terminalError)
}

/**
 * How a league-sync heartbeat reports leagues that did not sync. Leagues Fantrax refused are a known gap
 * and leave the run `success`; one league failing for any other reason makes it `partial`.
 */
export function syncFailureOutcome(summary: Summary): { status: 'partial' | 'success'; warnings: string[]; knownGaps: string[] } {
  const refused = (summary.results ?? []).filter(isRefused).length
  const failed = Math.max(0, summary.failed - refused)
  const errored = summary.errored ?? 0
  return {
    status: failed > 0 || errored > 0 ? 'partial' : 'success',
    warnings: syncFailureWarnings({ results: (summary.results ?? []).filter((row) => !isRefused(row)), failed, errored }),
    knownGaps: refused > 0 ? [`${refused} Fantrax leagues not synced: Fantrax requires API access`] : [],
  }
}

// Only report aggregate counts. Run keys contain private league identifiers,
// and raw errors can contain provider URLs or authentication details.
function syncFailureWarnings(summary: Summary): string[] {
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
