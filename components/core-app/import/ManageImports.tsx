'use client'

import { HistoryDetails, HistoryOverview } from './HistoryHealth'
import { PlatformMark } from './PlatformMark'
import { importCopy, importTabs, syncMessages } from '@/lib/i18n/importMessages'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, Check, ChevronLeft, ChevronRight, CircleAlert, Layers3, Pause, RefreshCw, Search, Settings2 } from 'lucide-react'
import { getImportProviderLabel } from '@/lib/league-import/provider-ui-config'
import { matchesImportSearch } from '@/lib/league-import/importListSearch'
import type { Existing } from './useImportHistory'
import { needsAttention as hasIssue, type Connection } from './importStatus'
import './manage-imports.css'

export function ImportTabs({ id, spanish, managing, change, count, busy }: {
  id: string; spanish: boolean; managing: boolean; change: (next: boolean) => void; count?: number; busy: boolean
}) {
  const names = importTabs(spanish)
  return (
    <div className="af-mi-tabs" role="tablist" aria-label={importCopy(spanish).tabs}>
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

export function ManageImports({ active, connectionChanged, spanish: es, leagues, refresh, refreshing, canSync, goImport }: {
  connectionChanged?: (state: Connection) => void
  active: boolean; spanish: boolean; leagues?: Existing[] | null
  refresh: () => Promise<Existing[] | null>; refreshing: boolean; canSync?: boolean; goImport: () => void
}) {
  const [scope, setScope] = useState<Scope>('all')
  const [query, setQuery] = useState('')
  const [platform, setPlatform] = useState('')
  const [sport, setSport] = useState('')
  const [page, setPage] = useState(0)
  const [repairing, setRepairing] = useState(false)
  const [busy, setBusy] = useState('')
  const [feedback, setFeedback] = useState<{ name: string; result: Result } | null>(null)
  const [connection, setConnection] = useState<Connection>('checking')
  const espnExpired = connection === 'expired'
  const list = useRef<HTMLDivElement>(null)
  const checkEspn = Boolean(leagues?.some(r => r.platform === 'espn'))

  useEffect(() => {
    if (!checkEspn || refreshing) return
    const controller = new AbortController()
    let current = true
    function publish(value: Connection) {
      if (!current) return
      setConnection(value)
      connectionChanged?.(value)
    }
    publish('checking')
    const timer = setTimeout(() => controller.abort(), 6000)
    void fetch('/api/league/auth', { cache: 'no-store', signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!Array.isArray(data?.auths)) return publish('unknown')
        const expired = data.auths.some((a: { platform: string; needsReconnect?: boolean }) =>
          a.platform === 'espn' && a.needsReconnect === true)
        publish(expired ? 'expired' : 'ok')
      }).catch(() => publish('unknown')).finally(() => clearTimeout(timer))
    return () => { current = false; clearTimeout(timer); controller.abort() }
  }, [checkEspn, refreshing, connectionChanged, leagues])

  const [repairNotice, setRepairNotice] = useState('')
  const repairAbort = useRef<AbortController | null>(null)
  useEffect(() => () => repairAbort.current?.abort(), [])

  async function repair(row: Existing) {
    if (busy || refreshing || !row.canRepairHistory) return
    const controller = new AbortController()
    repairAbort.current = controller
    const { signal } = controller
    const base = '/api/leagues/' + encodeURIComponent(row.id)
    const labels = importCopy(es)
    const notify = (message: string) => setRepairNotice(row.name + ' · ' + message)
    setBusy(row.id)
    setFeedback(null)
    setRepairing(true)
    notify(labels.repairingHistory)
    try {
      const response = await fetch(base + '/backfill/retry', { method: 'POST', signal })
      if (!response.ok || !(await response.json()).ok) throw new Error()
      for (let poll = 0; poll < 24 && !signal.aborted; poll++) {
        await new Promise(resolve => setTimeout(resolve, 5000))
        const status = await fetch(base + '/history', { cache: 'no-store', signal })
        if (!status.ok) throw new Error()
        const result = (await status.json()).historicalBackfill?.status
        if (result === 'pending') continue
        notify(result === 'complete' ? labels.historyDone :
          result === 'partial' ? labels.historyPartial : result === 'source_unavailable' ? labels.historyUnavailable : labels.historyError)
        await refresh()
        return
      }
      if (!signal.aborted) notify(labels.historyPending)
    } catch {
      if (!signal.aborted) notify(labels.historyError)
    } finally {
      if (!signal.aborted) { setBusy(''); setRepairing(false) }
    }
  }

  async function sync(row: Existing) {
    // An empty "only" array means every league. Only send a single eligible key.
    if (!canSync || !row.syncKey?.trim() || row.paused || busy || refreshing) return
    setBusy(row.id)
    setFeedback(null)
    setRepairNotice('')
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
  const needsAttention = (r: Existing) => hasIssue(r, connection)
    || r.historyHealth?.status === 'partial' || r.historyHealth?.status === 'failed' || r.historyHealth?.status === 'source_unavailable'
  const scopes: [Scope, string, number][] = [
    ['all', importCopy(es).allLeagues, rows.length],
    ['issues', importCopy(es).filterAttention, rows.filter(needsAttention).length],
    ['paused', importCopy(es).paused, rows.filter(r => r.paused).length],
  ]
  const filtered = rows.filter((r) => (!platform || r.platform === platform) && (!sport || r.sport === sport)
    && (scope === 'all' || (scope === 'issues' ? needsAttention(r) : r.paused))
    && matchesImportSearch(query, [r.name, platformName(r), r.season, r.sport]))
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  const start = current * pageSize
  const date = new Intl.DateTimeFormat(importCopy(es).locale, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  const { messages, labels } = syncMessages(es)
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
          <h1 className="af-im-title">{importCopy(es).manage}</h1>
          <p>{importCopy(es).intro}</p>
        </div>
        <Link href="/core/sync"><Settings2 size={17} aria-hidden />{importCopy(es).settings}</Link>
      </header>
      {leagues === undefined || (!leagues && refreshing) ? <p role="status">{importCopy(es).loading}</p>
        : leagues === null ? (
          <p role="alert">{importCopy(es).loadFailed}{' '}
            <button type="button" className="af-im-fold-btn" onClick={() => void refresh()}>{importCopy(es).tryAgain}</button>
          </p>
        ) : !rows.length ? (
          <div className="af-mi-empty">
            <Layers3 size={36} aria-hidden />
            <h2>{importCopy(es).empty}</h2>
            <button type="button" className="af-btn" onClick={goImport}>{importCopy(es).add}</button>
          </div>
        ) : (
          <>
            {espnExpired && rows.some(r => r.platform === 'espn') && (
              <div className="af-mi-warning" role="status">
                <CircleAlert size={18} aria-hidden />
                {importCopy(es).refreshEspn}
                <Link href="/import?provider=espn">{importCopy(es).reconnectEspn} →</Link>
              </div>
            )}
            {canSync === false && !refreshing && <p role="status">
              {importCopy(es).unknownSync}{' '}
              <button type="button" className="af-im-fold-btn" onClick={() => void refresh()}>{importCopy(es).tryAgain}</button>
            </p>}
            <HistoryOverview rows={rows} es={es} />
            <div className="af-mi-scopes" role="group" aria-label={importCopy(es).syncStatus}>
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
                <input type="search" aria-label={importCopy(es).search}
                  placeholder={importCopy(es).placeholder}
                  value={query} onChange={e => { setPage(0); setQuery(e.target.value) }} />
              </label>
              <select value={platform} aria-label={importCopy(es).platform} onChange={e => { setPage(0); setPlatform(e.target.value) }}>
                <option value="">{importCopy(es).platforms}</option>
                {[...new Set(rows.map(r => r.platform))].sort().map(p =>
                  <option key={p} value={p}>{p === 'mfl' ? 'MFL' : getImportProviderLabel(p)}</option>)}
              </select>
              <select value={sport} aria-label={importCopy(es).sport} onChange={e => { setPage(0); setSport(e.target.value) }}>
                <option value="">{importCopy(es).sports}</option>
                {[...new Set(rows.map(r => r.sport))].filter(Boolean).sort().map(p => <option key={p}>{p}</option>)}
              </select>
            </div>
            {repairNotice && <p role="status" className="af-mi-feedback">{repairNotice}</p>}
            {feedback && <p role="status" className="af-mi-feedback">{feedback.name} · {messages[feedback.result]}</p>}
            <div ref={list} tabIndex={-1} className="af-mi-table" aria-busy={refreshing}>
              {!filtered.length ? (
                <div className="af-mi-empty">
                  <p>{importCopy(es).noMatches}</p>
                  <button type="button" className="af-im-fold-btn" onClick={() => {
                    setPage(0); setQuery(''); setPlatform(''); setSport(''); setScope('all')
                  }}>{importCopy(es).clear}</button>
                </div>
              ) : (
                <>
                  <div className="af-mi-row af-mi-labels" aria-hidden>
                    <span>{importCopy(es).league}</span><span>{importCopy(es).status}</span>
                    <span>{importCopy(es).lastSync}</span>
                  </div>
                  <ul>
                    {filtered.slice(start, start + pageSize).map(r => {
                      const expired = espnExpired && r.platform === 'espn'
                      const status = !repairing && busy === r.id ? 'syncing' : r.paused ? 'paused' : expired ? 'reconnect'
                        : r.pasted ? 'pasted' : r.freshness?.state ?? 'never_synced'
                      const last = r.freshness?.lastSyncedAt
                      const href = '/core?league=' + encodeURIComponent(r.id)
                      return (
                        <li className="af-mi-row" key={r.id}>
                          <Link href={href} className="af-mi-name">
                            <PlatformMark provider={r.platform} className="af-im-mark" />
                            <span><strong>{r.name}</strong><small>{[platformName(r), r.sport, r.season].filter(Boolean).join(' · ')}</small></span>
                          </Link>
                          <span className="af-mi-state" data-status={status}>{r.platform === 'espn' && !r.paused && connection === 'unknown'
                            ? (importCopy(es).unverified)
                            : r.platform === 'espn' && !r.paused && connection === 'checking'
                              ? (importCopy(es).checking) : labels[status]}</span>
                          <span className="af-mi-date">{last ? <time dateTime={last}>{date.format(new Date(last))}</time> : '—'}
                            {r.canRepairHistory && (
                              <button className="af-mi-repair" type="button" disabled={!!busy || refreshing || status === 'syncing'}
                                aria-label={importCopy(es).repairHistory + ' · ' + r.name} onClick={() => void repair(r)}>
                                {importCopy(es).repairHistory}
                              </button>
                            )}
                          </span>
                          <div className="af-mi-actions">
                            {canSync && r.syncKey && !expired && !r.paused && status !== 'not_applicable' && (
                              <button type="button" disabled={!!busy || refreshing || status === 'syncing'}
                                onClick={() => void sync(r)} aria-label={(importCopy(es).syncPrefix) + r.name}>
                                <RefreshCw size={15} aria-hidden />{importCopy(es).sync}
                              </button>
                            )}
                            {r.pasted && !r.syncKey && (
                              <Link className="af-mi-connect" href={'/core/sync?league=' + encodeURIComponent(r.id)}
                                aria-label={importCopy(es).connectPrefix + r.name}>{importCopy(es).connect}</Link>
                            )}
                            <Link href={href} aria-label={(importCopy(es).openPrefix) + r.name}><ChevronRight size={19} aria-hidden /></Link>
                          </div>
                          {r.historyHealth && <HistoryDetails health={r.historyHealth} es={es} />}
                        </li>
                      )
                    })}
                  </ul>
                  <footer>
                    <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, filtered.length)} {importCopy(es).of} {filtered.length}</span>
                    <button type="button" disabled={!current} aria-label={importCopy(es).previous} onClick={() => nextPage(current - 1)}><ChevronLeft size={17} /></button>
                    <button type="button" disabled={start + pageSize >= filtered.length} aria-label={importCopy(es).nextPage} onClick={() => nextPage(current + 1)}><ChevronRight size={17} /></button>
                  </footer>
                </>
              )}
            </div>
          </>
        )}
    </>
  )
}
