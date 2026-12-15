import type { Existing } from './useImportHistory'
import { summarize, type Connection, type Filters, type ReviewRow } from './importStatus'

export function ImportOverview({ rows, auth, pausedKnown, es, manage, retry }: {
  rows?: Existing[] | null; auth: Connection; pausedKnown: boolean; es: boolean
  manage: () => void; retry: () => void
}) {
  if (rows === undefined) return <p role="status">{es ? 'Buscando ligas…' : 'Checking connected leagues…'}</p>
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
          <strong>{es ? 'Ligas conectadas' : 'Connected leagues'} · {rows.length}</strong>
          {checking || unavailable ? <small role="status">{checking
            ? (es ? 'Comprobando conexión…' : 'Checking connection…')
            : (es ? 'Estado no disponible' : 'Sync status unavailable')}</small> :
            <span className="af-health">
              <span>{fresh} {es ? 'al día' : 'up to date'}</span>
              <span>{issues} {es ? 'requieren atención' : issues === 1 ? 'needs attention' : 'need attention'}</span>
              <span>{paused} {es ? 'en pausa' : 'paused'}</span>
              {other > 0 && <span>{other} {es ? 'otros estados' : 'other'}</span>}
            </span>}
          {last > 0 && <small>{es ? 'Última sincronización' : 'Latest sync'} · <time dateTime={new Date(last).toISOString()}>
            {new Date(last).toLocaleString(es ? 'es' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })}
          </time></small>}
        </span>
        <span>{es ? 'Gestionar' : 'Manage imports'} →</span>
      </button>
      {unavailable && !checking && <button type="button" className="af-im-fold-btn" onClick={retry}>{es ? 'Reintentar' : 'Retry status check'}</button>}
    </div>
  )
}

export function LeagueFilters({ rows, filters, change, es }: {
  rows: ReviewRow[]; filters: Filters; change: (next: Filters) => void; es: boolean
}) {
  const seasons = Array.from(new Set(rows.flatMap(r => r.season ? [String(r.season)] : []))).sort().reverse()
  const types = Array.from(new Set(rows.flatMap(r => r.leagueType ? [r.leagueType] : [])))
  return <div className="af-review-filters">
    {seasons.length > 1 && <select aria-label={es ? 'Temporada' : 'Season'} value={filters.season} onChange={e => change({ ...filters, season: e.target.value })}>
      <option value="">{es ? 'Todas las temporadas' : 'All seasons'}</option>
      {seasons.map(s => <option key={s}>{s}</option>)}
    </select>}
    <select aria-label={es ? 'Tipo de liga' : 'League type'} value={filters.kind} onChange={e => change({ ...filters, kind: e.target.value })}>
      <option value="">{es ? 'Todos los tipos' : 'All formats'}</option>
      {types.map(t => <option key={t}>{t}</option>)}
    </select>
    <select aria-label={es ? 'Estado' : 'Import status'} value={filters.status} onChange={e => change({ ...filters, status: e.target.value })}>
      <option value="">{es ? 'Todos los estados' : 'All statuses'}</option>
      <option value="new">{es ? 'Nuevas' : 'New'}</option>
      <option value="imported">{es ? 'Importadas' : 'Already imported'}</option>
      <option value="removed">{es ? 'Eliminadas' : 'Previously removed'}</option>
    </select>
  </div>
}
