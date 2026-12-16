import { historyMessages } from '@/lib/i18n/sleeperHistoryMessages'
import type { SleeperHistoryHealth } from '@/lib/league-import/sleeper/historyHealth'
import type { Existing } from './useImportHistory'

export function HistoryOverview({ rows, es }: { rows: Existing[]; es: boolean }) {
  const history = rows.flatMap(row => row.historyHealth ? [row.historyHealth] : [])
  if (!history.length) return null
  const copy = historyMessages(es)
  const metrics = [
    [copy.verified, history.filter(h => h.verified).length],
    [copy.incomplete, history.filter(h => h.status === 'partial' || h.status === 'failed').length],
    [copy.provider, history.filter(h => h.draftUnavailable || h.status === 'source_unavailable').length],
    [copy.unchecked, history.filter(h => !h.verified && ['pending', 'skipped', 'unknown', 'complete'].includes(h.status)).length],
  ] as const
  return (
    <section className="af-mi-history-overview">
      <strong>{copy.title} · {history.length}</strong>
      <dl>{metrics.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
      <small>{copy.note}</small>
    </section>
  )
}

export function HistoryDetails({ health: h, es }: { health: SleeperHistoryHealth; es: boolean }) {
  const copy = historyMessages(es)
  const labels = copy.status
  const c = h.coverage
  const years = c?.unavailableDraftSeasons.join(', ')
  return (
    <details className="af-mi-history">
      <summary>{copy.heading} · {h.verified ? (copy.verified) : labels[h.status]}</summary>
      {c?.verifiedLineups != null && <p>{copy.lineups} · {c.verifiedLineups}</p>}
      {!!c?.eliminatedSlots && <p>{copy.eliminated} · {c.eliminatedSlots}</p>}
      {!!h.recheckSlots && <p>{copy.empty} · {h.recheckSlots}</p>}
      {c?.verifiedTradeIds != null && <p>{copy.trades} · {c.verifiedTradeIds}</p>}
      {h.unresolvedTrades != null && <p>{copy.unresolved} · {h.unresolvedTrades}</p>}
      {h.draftUnavailable && <p>{copy.picks}{years && ' · ' + years}</p>}
      {h.status === 'source_unavailable' && <p>{copy.wait}</p>}
      {!h.verified && h.status !== 'pending' && h.status !== 'source_unavailable' &&
        <p>{copy.repair}</p>}
      {h.status === 'pending' && <p>{copy.checking}</p>}
    </details>
  )
}
