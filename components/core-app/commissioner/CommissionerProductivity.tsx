'use client'

import { useEffect, useRef, useState } from 'react'
import { messagesFor } from '@/lib/i18n/messages'
import { productivity, readTimings, type Timing } from '@/lib/commissioner-hub/productivity'
import type { ProductivityReport } from '@/lib/commissioner-hub/productivityService'
import { productivityMessages } from './CommissionerProductivityMessages'
import styles from './CommissionerProductivity.module.css'

type Props = { leagueId: string; language: string }
type Copy = typeof productivityMessages.en

export function CommissionerProductivity({ leagueId, language }: Props) {
  const m = messagesFor(productivityMessages, language)
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [previous, setPrevious] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [report, setReport] = useState<ProductivityReport | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const fold = root.current?.closest('details')
    const sync = () => setOpen(fold?.open ?? true)
    sync()
    fold?.addEventListener('toggle', sync)
    return () => fold?.removeEventListener('toggle', sync)
  }, [])

  useEffect(() => {
    if (!open) return
    const refreshQueue = (event: Event) => {
      if ((event as CustomEvent).detail?.leagueId === leagueId) setRefresh(n => n + 1)
    }
    window.addEventListener('af-commissioner-queue-refresh', refreshQueue)
    return () => window.removeEventListener('af-commissioner-queue-refresh', refreshQueue)
  }, [open, leagueId])

  useEffect(() => {
    setReport(null)
    setFailed(false)
    if (!open) return
    const controller = new AbortController()
    const params = new URLSearchParams({ league: leagueId, period: previous ? 'previous' : 'current' })
    async function load() {
      try {
        const result = await fetch('/api/core/commissioner-productivity?' + params, {
          cache: 'no-store', signal: controller.signal,
        })
        if (!result.ok) throw new Error()
        const data: ProductivityReport = await result.json()
        if (data.leagueId !== leagueId || data.previous !== previous) throw new Error()
        if (!controller.signal.aborted) setReport(data)
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [open, leagueId, previous, refresh])

  return <div className={styles.root} id="ch-productivity" ref={root}>
    {open && <>
      <div className={styles.bar} role="group" aria-label={m.period}>
        <button type="button" aria-pressed={!previous} onClick={() => setPrevious(false)}>{m.current}</button>
        <button type="button" aria-pressed={previous} onClick={() => setPrevious(true)}>{m.previous}</button>
        <button type="button" onClick={() => setRefresh(n => n + 1)}>{failed ? m.retry : m.refresh}</button>
      </div>
      {failed ? <p role="alert">{m.error}</p>
        : report?.leagueId === leagueId && report.previous === previous
          ? <Activity key={report.scope} report={report} m={m} />
          : <p role="status">{m.loading}</p>}
    </>}
  </div>
}

function Activity({ report, m }: { report: ProductivityReport; m: Copy }) {
  const key = 'af:commissioner-time:v1:' + report.scope
  const [unavailable, setUnavailable] = useState(false)
  const [timings, setTimings] = useState<Timing[]>([])
  useEffect(() => {
    try {
      setTimings(readTimings(JSON.parse(localStorage.getItem(key) ?? '[]')))
    } catch { setUnavailable(true) }
  }, [key])
  function save(next: Timing[]) {
    setTimings(next)
    try {
      if (next.length) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
      setUnavailable(false)
    } catch { setUnavailable(true) }
  }
  const { rows, seconds, covered } = productivity(report.receipts, timings)
  const date = new Intl.DateTimeFormat(m.locale, {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
  const stamp = (iso: string) => date.format(new Date(iso))
  const number = new Intl.NumberFormat(m.locale, { maximumFractionDigits: 1 })
  const duration = (s: number) => Math.abs(s) >= 60
    ? number.format(Math.abs(s) / 60) + ' min' : number.format(Math.abs(s)) + ' s'
  const states = { open: m.open, in_progress: m.in_progress,
    waiting_on_manager: m.waiting_on_manager, waiting_on_league_vote: m.waiting_on_league_vote }

  return <>
    <div><strong>{report.name}</strong>
      <small>{stamp(report.start)} – {date.format(new Date(Date.parse(report.end) - (report.previous ? 1 : 0)))} UTC</small>
    </div>
    <dl className={styles.stats} aria-live="polite">
      <div><dt>{m.automated}</dt><dd>{report.receipts.length}</dd></div>
      <div><dt>{m.done}</dt><dd>{report.completed.length}</dd></div>
      <div><dt>{m.pending}</dt><dd>{report.pending.length}</dd></div>
      <div><dt>{seconds !== null && seconds < 0 ? m.extra : m.saved}</dt>
        <dd>{seconds === null ? m.missing : duration(seconds)}</dd></div>
    </dl>
    <section>
      <div className={styles.bar}><h3>{m.pending}</h3><a href="#ch-queue">{m.tracker}</a></div>
      <small>{m.checked} · {stamp(report.checked)} UTC</small>
      {!report.pending.length && <p>{m.noOpen}</p>}
      {report.pending.map((task, i) => <p key={i}>{task.title}
        <small>{states[task.status as keyof typeof states]}{task.due && ` · ${m.due} ${stamp(task.due)} UTC`}</small>
      </p>)}
    </section>
    <section>
      <div className={styles.bar}><h3>{m.receipts}</h3>
        <a href={`/league/${encodeURIComponent(report.leagueId)}/log`}>{m.log}</a>
      </div>
      {!rows.length ? <p>{m.none}</p> : <>
        <p>{m.covered(covered, report.receipts.length)}</p>
        <small>{m.method} {m.privacy}</small>
      </>}
      {unavailable && <p role="alert">{m.unavailable}</p>}
      {rows.map(({ kind, items, manual, review, samples, estimate }) => (
        <details key={kind}>
          <summary>{m[kind]} · {items.length}</summary>
          <ul>{items.map(r => <li key={r.source + r.id}>
            {m[r.source]}{r.week != null && ` · ${m.week} ${r.week}`}{r.pick != null && ` · ${m.pick} ${r.pick}`}
            <small>{stamp(r.at)} UTC · #{r.id.slice(-10)}</small>
          </li>)}</ul>
          {manual !== null && review !== null && estimate !== null && <>
            <p>{m.mean} · {duration(manual)} / {duration(review)}</p>
            <strong>{estimate < 0 ? m.extra : m.saved} · {duration(estimate)}</strong>
            <p>{m.samples} · {samples.length}</p>
            {samples.map((t, i) => <div className={styles.bar} key={i}>
              <span>{t.manual} s / {t.review} s</span>
              <button type="button" onClick={() => save(timings.filter(other => other !== t))}>{m.remove}</button>
            </div>)}
          </>}
          <form onSubmit={event => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            const [sample] = readTimings([{ kind, manual: Number(fields.get('manual')), review: Number(fields.get('review')) }])
            if (sample) {
              save([...timings, sample])
              event.currentTarget.reset()
            }
          }}>
            <strong>{m.sample}</strong>
            <div className={styles.bar}>
              <label>{m.baseline}<input type="number" name="manual" required min="1" max="86400" /></label>
              <label>{m.review}<input type="number" name="review" required min="0" max="86400" /></label>
              <button type="submit">{m.add}</button>
            </div>
          </form>
        </details>
      ))}
      {timings.length > 0 && <button type="button" onClick={() => save([])}>{m.clear} ({timings.length})</button>}
    </section>
    <section>
      <h3>{m.manual}</h3>
      {!report.completed.length && <p>{m.noManual}</p>}
      {report.completed.map(task => <p key={task.id}>{task.title}
        <small>{stamp(task.at)} UTC · #{task.id.slice(-10)}</small>
      </p>)}
    </section>
  </>
}
