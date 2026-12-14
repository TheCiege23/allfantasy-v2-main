'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, Check, ChevronLeft, ChevronRight, CircleAlert, Layers3, Pause, RefreshCw, Search, Settings2 } from 'lucide-react'
import { getImportProviderLabel } from '@/lib/league-import/provider-ui-config'
import { matchesImportSearch } from '@/lib/league-import/importListSearch'
import type { Existing } from './useImportHistory'
import './manage-imports.css'

export function ImportTabs({ id, spanish, managing, change, count, busy }: {
  id: string; spanish: boolean; managing: boolean; change: (next: boolean) => void; count?: number; busy: boolean
}) {
  const names = spanish ? ['Importar ligas', 'Mis importaciones'] : ['Import leagues', 'Manage imports']
  return (
    <div className="af-mi-tabs" role="tablist" aria-label={spanish ? 'Importaciones' : 'League imports'}>
      {['add', 'manage'].map((key, i) => {
        const selected = managing === Boolean(i)
        return (
          <button key={key} id={id + '-' + key + '-tab'} type="button" role="tab"
            data-testid={'import-' + key + '-tab'} disabled={busy && !selected}
            aria-selected={selected} aria-controls={id + '-' + key} tabIndex={selected ? 0 : -1}
            onClick={() => change(Boolean(i))}
            onKeyDown={(e) => {
              if (busy || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
              e.preventDefault()
              const next = e.key === 'Home' ? false : e.key === 'End' ? true : !managing
              change(next)
              document.getElementById(id + (next ? '-manage-tab' : '-add-tab'))?.focus()
            }}>
            {i ? <Layers3 size={17} aria-hidden /> : <ArrowDownToLine size={17} aria-hidden />}
            {names[i]}{i === 1 && count !== undefined && <span>{count}</span>}
          </button>
        )
      })}
    </div>
  )
}

type Scope = 'all' | 'issues' | 'paused'
type Result = 'locked' | 'failed' | 'synced'
const pageSize = 8
const platformName = (l: Existing) => l.platform === 'mfl' ? 'MFL' : getImportProviderLabel(l.platform)

export function ManageImports({ active, spanish: es, leagues, refresh, refreshing, canSync, goImport }: {
  active: boolean; spanish: boolean; leagues?: Existing[] | null
  refresh: () => Promise<Existing[] | null>; refreshing: boolean; canSync?: boolean; goImport: () => void
}) {
  const [scope, setScope] = useState<Scope>('all')
  const [query, setQuery] = useState('')
  const [platform, setPlatform] = useState('')
  const [sport, setSport] = useState('')
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState('')
  const [feedback, setFeedback] = useState<{ name: string; result: Result } | null>(null)
  const [espnExpired, setEspnExpired] = useState(false)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    setEspnExpired(false)
    void fetch('/api/league/auth', { cache: 'no-store', signal: controller.signal })
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (!controller.signal.aborted && Array.isArray(data?.auths)) {
          setEspnExpired(data.auths.some((a: { platform: string; needsReconnect?: boolean }) =>
            a.platform === 'espn' && a.needsReconnect === true))
        }
      }).catch(() => {})
    return () => controller.abort()
  }, [active])

  async function sync(row: Existing) {
    // An empty "only" array means every league. Only send a single eligible key.
    if (!canSync || !row.syncKey?.trim() || row.paused || busy || refreshing) return
    setBusy(row.id)
    setFeedback(null)
    let result: Result = 'failed'
    try {
      const response = await fetch('/api/core/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ only: [row.syncKey] }),
      })
      const body = await response.json()
      const outcome = body?.results?.find((r: { key: string }) => r.key === row.syncKey)
      if (response.ok && body.ok === true && (outcome?.status === 'locked' || outcome?.status === 'synced')) {
        result = outcome.status
      }
    } catch {
      // Don't present a transport error as a completed sync.
    } finally {
      setFeedback({ name: row.name, result })
      await refresh()
      setBusy('')
    }
  }

  const rows = leagues ?? []
  const needsAttention = (r: Existing) => !r.paused && (r.freshness?.state === 'failed' ||
    r.freshness?.state === 'stale' || (r.platform === 'espn' && espnExpired))
  const scopes: [Scope, string, number][] = [
    ['all', es ? 'Todas' : 'All leagues', rows.length],
    ['issues', es ? 'Revisar' : 'Needs attention', rows.filter(needsAttention).length],
    ['paused', es ? 'En pausa' : 'Paused', rows.filter(r => r.paused).length],
  ]
  const filtered = rows.filter((r) => (!platform || r.platform === platform) && (!sport || r.sport === sport)
    && (scope === 'all' || (scope === 'issues' ? needsAttention(r) : r.paused))
    && matchesImportSearch(query, [r.name, platformName(r), r.season, r.sport]))
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  const start = current * pageSize
  const date = new Intl.DateTimeFormat(es ? 'es' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  const messages = es ? {
    synced: 'Sincronización completada.', locked: 'Ya se está sincronizando.', failed: 'No se pudo confirmar la sincronización. Inténtalo de nuevo.',
  } : {
    synced: 'Sync completed.', locked: 'A sync is already running.', failed: 'Couldn’t confirm the sync. Please try again.',
  }
  const labels = es ? {
    fresh: 'Sincronizada', stale: 'Desactualizada', failed: 'Error', syncing: 'Sincronizando', never_synced: 'Sin sincronizar',
    not_applicable: 'Manual', paused: 'En pausa', reconnect: 'Reconectar',
  } : {
    fresh: 'Synced', stale: 'Out of date', failed: 'Sync failed', syncing: 'Syncing', never_synced: 'No sync yet',
    not_applicable: 'Manual', paused: 'Paused', reconnect: 'Reconnect',
  }
  function nextPage(index: number) {
    setPage(index)
    list.current?.focus({ preventScroll: true })
    list.current?.scrollIntoView?.({ block: 'start' })
  }
  if (!active) return null
  return (
    <>
      <header className="af-mi-heading">
        <div>
          <h1 className="af-im-title">{es ? 'Mis importaciones' : 'Manage imports'}</h1>
          <p>{es ? 'Consulta la última sincronización de cada liga.' : 'Check the last sync or open a league.'}</p>
        </div>
        <Link href="/core/sync"><Settings2 size={17} aria-hidden />{es ? 'Ajustes de sincronización' : 'Sync settings'}</Link>
      </header>
      {leagues === undefined || (!leagues && refreshing) ? <p role="status">{es ? 'Cargando…' : 'Loading your leagues…'}</p>
        : leagues === null ? (
          <p role="alert">{es ? 'No se pudieron cargar tus ligas.' : 'Couldn’t load your leagues.'}{' '}
            <button type="button" className="af-im-fold-btn" onClick={() => void refresh()}>{es ? 'Reintentar' : 'Try again'}</button>
          </p>
        ) : !rows.length ? (
          <div className="af-mi-empty">
            <Layers3 size={36} aria-hidden />
            <h2>{es ? 'Aún no hay ligas importadas' : 'No imported leagues yet'}</h2>
            <button type="button" className="af-btn" onClick={goImport}>{es ? 'Importar una liga' : 'Import a league'}</button>
          </div>
        ) : (
          <>
            {espnExpired && rows.some(r => r.platform === 'espn') && (
              <div className="af-mi-warning" role="status">
                <CircleAlert size={18} aria-hidden />
                {es ? 'Vuelve a conectar ESPN para actualizar tus ligas.' : 'Reconnect ESPN to refresh your leagues.'}
                <Link href="/import?provider=espn">{es ? 'Reconectar' : 'Reconnect ESPN'} →</Link>
              </div>
            )}
            {canSync === false && !refreshing && <p role="status">
              {es ? 'No pudimos verificar qué ligas puedes actualizar.' : 'We couldn’t verify which leagues can sync.'}{' '}
              <button type="button" className="af-im-fold-btn" onClick={() => void refresh()}>{es ? 'Reintentar' : 'Try again'}</button>
            </p>}
            <div className="af-mi-scopes" role="group" aria-label={es ? 'Estado' : 'Sync status'}>
              {scopes.map(([value, label, count]) => (
                <button type="button" key={value} aria-pressed={scope === value} onClick={() => { setPage(0); setScope(value) }}>
                  {value === 'issues' && <CircleAlert size={15} aria-hidden />}
                  {value === 'paused' && <Pause size={14} aria-hidden />}
                  {label} <span>{count}</span>
                </button>
              ))}
            </div>
            <div className="af-mi-controls">
              <label><Search size={18} aria-hidden />
                <input type="search" aria-label={es ? 'Buscar ligas' : 'Search imported leagues'}
                  placeholder={es ? 'Buscar por liga o año' : 'Search by league or year'}
                  value={query} onChange={e => { setPage(0); setQuery(e.target.value) }} />
              </label>
              <select value={platform} aria-label={es ? 'Plataforma' : 'Platform'} onChange={e => { setPage(0); setPlatform(e.target.value) }}>
                <option value="">{es ? 'Plataformas' : 'All platforms'}</option>
                {[...new Set(rows.map(r => r.platform))].sort().map(p =>
                  <option key={p} value={p}>{p === 'mfl' ? 'MFL' : getImportProviderLabel(p)}</option>)}
              </select>
              <select value={sport} aria-label={es ? 'Deporte' : 'Sport'} onChange={e => { setPage(0); setSport(e.target.value) }}>
                <option value="">{es ? 'Deportes' : 'All sports'}</option>
                {[...new Set(rows.map(r => r.sport))].filter(Boolean).sort().map(p => <option key={p}>{p}</option>)}
              </select>
            </div>
            {feedback && <p role="status" className="af-mi-feedback">{feedback.name} · {messages[feedback.result]}</p>}
            <div ref={list} tabIndex={-1} className="af-mi-table" aria-busy={refreshing}>
              {!filtered.length ? (
                <div className="af-mi-empty">
                  <p>{es ? 'No hay coincidencias.' : 'No leagues match your filters.'}</p>
                  <button type="button" className="af-im-fold-btn" onClick={() => {
                    setPage(0); setQuery(''); setPlatform(''); setSport(''); setScope('all')
                  }}>{es ? 'Quitar filtros' : 'Clear filters'}</button>
                </div>
              ) : (
                <>
                  <div className="af-mi-row af-mi-labels" aria-hidden>
                    <span>{es ? 'Liga' : 'League'}</span><span>{es ? 'Estado' : 'Status'}</span>
                    <span>{es ? 'Última sincronización' : 'Last sync'}</span>
                  </div>
                  <ul>
                    {filtered.slice(start, start + pageSize).map(r => {
                      const expired = espnExpired && r.platform === 'espn'
                      const status = busy === r.id ? 'syncing' : r.paused ? 'paused' : expired ? 'reconnect' : r.freshness?.state ?? 'never_synced'
                      const last = r.freshness?.lastSyncedAt
                      const href = '/core?league=' + encodeURIComponent(r.id)
                      return (
                        <li className="af-mi-row" key={r.id}>
                          <Link href={href} className="af-mi-name">
                            <span aria-hidden className="af-platform af-im-mark" data-platform={r.platform}>
                              {r.platform === 'fleaflicker' ? 'FL' : r.platform[0].toUpperCase()}
                            </span>
                            <span><strong>{r.name}</strong><small>{[platformName(r), r.sport, r.season].filter(Boolean).join(' · ')}</small></span>
                          </Link>
                          <span className="af-mi-state" data-status={status}>{labels[status]}</span>
                          <span className="af-mi-date">{last ? <time dateTime={last}>{date.format(new Date(last))}</time> : '—'}</span>
                          <div className="af-mi-actions">
                            {canSync && r.syncKey && !expired && !r.paused && status !== 'not_applicable' && (
                              <button type="button" disabled={!!busy || refreshing || status === 'syncing'}
                                onClick={() => void sync(r)} aria-label={(es ? 'Sincronizar ' : 'Sync ') + r.name}>
                                <RefreshCw size={15} aria-hidden />{es ? 'Actualizar' : 'Sync'}
                              </button>
                            )}
                            <Link href={href} aria-label={(es ? 'Abrir ' : 'Open ') + r.name}><ChevronRight size={19} aria-hidden /></Link>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                  <footer>
                    <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, filtered.length)} {es ? 'de' : 'of'} {filtered.length}</span>
                    <button type="button" disabled={!current} aria-label={es ? 'Anterior' : 'Previous page'} onClick={() => nextPage(current - 1)}><ChevronLeft size={17} /></button>
                    <button type="button" disabled={start + pageSize >= filtered.length} aria-label={es ? 'Siguiente' : 'Next page'} onClick={() => nextPage(current + 1)}><ChevronRight size={17} /></button>
                  </footer>
                </>
              )}
            </div>
          </>
        )}
    </>
  )
}
