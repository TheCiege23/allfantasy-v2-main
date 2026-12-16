import type { SleeperHistoryHealth } from '@/lib/league-import/sleeper/historyHealth'
import type { Existing } from './useImportHistory'

export function HistoryOverview({ rows, es }: { rows: Existing[]; es: boolean }) {
  const history = rows.flatMap(row => row.historyHealth ? [row.historyHealth] : [])
  if (!history.length) return null
  const metrics = [
    [es ? 'Verificado' : 'Verified', history.filter(h => h.verified).length],
    [es ? 'Incompleto' : 'Incomplete', history.filter(h => h.status === 'partial' || h.status === 'failed').length],
    [es ? 'Datos no disponibles' : 'Provider gaps', history.filter(h => h.draftUnavailable || h.status === 'source_unavailable').length],
    [es ? 'Sin verificar' : 'Unchecked', history.filter(h => !h.verified && ['pending', 'skipped', 'unknown', 'complete'].includes(h.status)).length],
  ] as const
  return (
    <section className="af-mi-history-overview">
      <strong>{es ? 'Historial de Sleeper' : 'Sleeper history'} · {history.length}</strong>
      <dl>{metrics.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
      <small>{es ? 'Una liga puede tener varios avisos. La sincronización actual se muestra por separado.'
        : 'A league can have multiple flags. Current sync is shown separately.'}</small>
    </section>
  )
}

export function HistoryDetails({ health: h, es }: { health: SleeperHistoryHealth; es: boolean }) {
  const labels = es
    ? { partial: 'Incompleto', source_unavailable: 'Datos no disponibles', failed: 'Error al importar', pending: 'En curso', complete: 'Importado', unknown: 'Sin verificar', skipped: 'Omitido' }
    : { partial: 'Incomplete', source_unavailable: 'Provider data unavailable', failed: 'Import failed', pending: 'In progress', complete: 'Imported', unknown: 'Unchecked', skipped: 'Skipped' }
  const c = h.coverage
  const years = c?.unavailableDraftSeasons.join(', ')
  return (
    <details className="af-mi-history">
      <summary>{es ? 'Historial' : 'History'} · {h.verified ? (es ? 'Verificado' : 'Verified') : labels[h.status]}</summary>
      {c?.verifiedLineups != null && <p>{es ? 'Alineaciones verificadas' : 'Verified weekly lineups'} · {c.verifiedLineups}</p>}
      {!!c?.eliminatedSlots && <p>{es ? 'Semanas de equipos eliminados excluidas' : 'Team-weeks excluded after elimination'} · {c.eliminatedSlots}</p>}
      {!!h.recheckSlots && <p>{es ? 'Alineaciones vacías por revisar' : 'Empty lineups awaiting review'} · {h.recheckSlots}</p>}
      {c?.verifiedTradeIds != null && <p>{es ? 'IDs de intercambios verificados' : 'Verified trade IDs'} · {c.verifiedTradeIds}</p>}
      {h.unresolvedTrades != null && <p>{es ? 'Intercambios con mánager sin verificar' : 'Trades with unverified managers'} · {h.unresolvedTrades}</p>}
      {h.draftUnavailable && <p>{es ? 'Sleeper indica que el draft terminó, pero no envió selecciones.'
        : 'Sleeper marked a draft complete but returned no picks.'}{years && ' · ' + years}</p>}
      {h.status === 'source_unavailable' && <p>{es ? 'Espera a que Sleeper publique los datos.' : 'Wait for Sleeper to provide the missing data.'}</p>}
      {!h.verified && h.status !== 'pending' && h.status !== 'source_unavailable' &&
        <p>{es ? 'Usa Reparar historial para revisar los datos disponibles.' : 'Use Repair history to check available records.'}</p>}
      {h.status === 'pending' && <p>{es ? 'Comprobando temporadas anteriores…' : 'Checking previous seasons…'}</p>}
    </details>
  )
}
