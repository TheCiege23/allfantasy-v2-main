import { importCopy } from '@/lib/i18n/importMessages'
import type { Existing } from './useImportHistory'
import { summarize, type Connection, type Filters, type ReviewRow } from './importStatus'

export function ImportOverview({ rows, auth, pausedKnown, es, manage, retry }: {
  rows?: Existing[] | null; auth: Connection; pausedKnown: boolean; es: boolean
  manage: () => void; retry: () => void
}) {
  const labels = importCopy(es)
  if (rows === undefined) return <p role="status">{labels.checkingLeagues}</p>
  if (!rows?.length) return null
  const checking = rows.some(r => r.platform === 'espn') && auth === 'checking'
  const unavailable = !pausedKnown || (rows.some(r => r.platform === 'espn') && auth === 'unknown')
  const { fresh, paused, issues, other, last } = summarize(rows, auth)
  return (
    <div className="af-overview">
      <button type="button" className="af-im-summary" onClick={manage}>
        <span className="af-im-dial" aria-hidden style={{ background: unavailable || checking ? '#314360' :
          'conic-gradient(#51e4bb ' + 100 * fresh / rows.length + '%, #314360 0)' }}>
          <span>{rows.length}</span>
        </span>
        <span>
          <strong>{labels.connectedLeagues} · {rows.length}</strong>
          {checking || unavailable ? <small role="status">{checking
            ? (labels.checkingConnection)
            : (labels.statusUnavailable)}</small> :
            <span className="af-health">
              <span>{fresh} {labels.freshLabel}</span>
              <span>{issues} {issues === 1 ? labels.issue : labels.issues}</span>
              <span>{paused} {labels.pausedLabel}</span>
              {other > 0 && <span>{other} {labels.otherStates}</span>}
            </span>}
          {last > 0 && <small>{labels.latestSync} · <time dateTime={new Date(last).toISOString()}>
            {new Date(last).toLocaleString(labels.locale, { dateStyle: 'medium', timeStyle: 'short' })}
          </time></small>}
        </span>
        <span>{labels.manageImports} →</span>
      </button>
      {unavailable && !checking && <button type="button" className="af-im-fold-btn" onClick={retry}>{labels.retryStatus}</button>}
    </div>
  )
}

export function LeagueFilters({ rows, filters, change, es }: {
  rows: ReviewRow[]; filters: Filters; change: (next: Filters) => void; es: boolean
}) {
  const labels = importCopy(es)
  const seasons = Array.from(new Set(rows.flatMap(r => r.season ? [String(r.season)] : []))).sort().reverse()
  const types = Array.from(new Set(rows.flatMap(r => r.leagueType ? [r.leagueType] : [])))
  return <div className="af-review-filters">
    {seasons.length > 1 && <select aria-label={labels.season} value={filters.season} onChange={e => change({ ...filters, season: e.target.value })}>
      <option value="">{labels.allSeasons}</option>
      {seasons.map(s => <option key={s}>{s}</option>)}
    </select>}
    <select aria-label={labels.leagueType} value={filters.kind} onChange={e => change({ ...filters, kind: e.target.value })}>
      <option value="">{labels.allFormats}</option>
      {types.map(t => <option key={t}>{t}</option>)}
    </select>
    <select aria-label={labels.importStatus} value={filters.status} onChange={e => change({ ...filters, status: e.target.value })}>
      <option value="">{labels.allStatuses}</option>
      <option value="new">{labels.newLabel}</option>
      <option value="imported">{labels.importedLabel}</option>
      <option value="removed">{labels.removedLabel}</option>
    </select>
  </div>
}
