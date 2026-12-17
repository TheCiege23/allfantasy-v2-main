'use client'

import { PlatformMark } from './PlatformMark'
import { importCopy, processedCount } from '@/lib/i18n/importMessages'

import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert, LoaderCircle, Pause } from 'lucide-react'

export type BulkStatus =
  | 'importing'
  | 'done'
  | 'exists'
  | 'needs-attestation'
  | 'not-found'
  | 'provider-unavailable'
  | 'unconfirmed'
  | 'failed'

type League = { sourceId: string; name: string }

export function BulkImportProgress({ provider, leagues, status, platform, spanish: es, background, backingOff }: {
  leagues: League[]
  status: Record<string, BulkStatus>
  provider?: string
  platform: string
  spanish: boolean
  background?: boolean
  backingOff?: boolean
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.closest('.af-im-workspace')?.scrollIntoView?.({ block: 'start' })
    if (background) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [background])

  // The queue runs sequentially. During provider backoff no request is in flight.
  const active = leagues.find(l => status[l.sourceId] === 'importing')
  const next = leagues.find(l => !status[l.sourceId])
  const finished = leagues.filter(l => status[l.sourceId] && status[l.sourceId] !== 'importing').reverse()
  const processed = finished.length
  const imported = finished.filter(l => status[l.sourceId] === 'done').length
  const existing = finished.filter(l => status[l.sourceId] === 'exists').length
  const issues = processed - imported - existing
  const percent = leagues.length ? Math.floor(processed * 100 / leagues.length) : 0
  const waiting = backingOff || !active && status[finished[0]?.sourceId] === 'provider-unavailable'
  const labels: Record<BulkStatus, string> = {
    done: importCopy(es).imported,
    exists: importCopy(es).progressExisting,
    'needs-attestation': importCopy(es).needsConfirmation,
    'not-found': importCopy(es).notFound,
    'provider-unavailable': importCopy(es).progressUnavailable,
    unconfirmed: importCopy(es).unconfirmed,
    failed: importCopy(es).progressFailed,
    importing: importCopy(es).importing,
  }
  const count = processedCount(es, processed, leagues.length)
  const now = active ? (importCopy(es).importingNow)
    : waiting ? (importCopy(es).pause) : (importCopy(es).next)

  return (
    <section className="af-receipt af-batch" data-testid="import-live">
      <header>
        <span className="af-im-kicker">{provider && <PlatformMark provider={provider} />}{platform}</span>
        <h2 ref={heading} tabIndex={-1}>{importCopy(es).importingLeagues}</h2>
        {background ? (
          <p>{importCopy(es).canClose}</p>
        ) : <p>{importCopy(es).stay}</p>}
      </header>
      <div className="af-receipt-box">
        <div className="af-batch-meter">
          <div><strong>{count}</strong><b aria-hidden className="af-im-dial" style={{ background: `conic-gradient(#51e4bb ${percent}%, #314360 0)` }}><span>{percent}%</span></b></div>
          <div className="af-receipt-track" role="progressbar" aria-label={importCopy(es).progress}
            aria-valuenow={processed} aria-valuemin={0} aria-valuemax={leagues.length} aria-valuetext={count + ' · ' + percent + '%'}>
            <span style={{ width: percent + '%' }} />
          </div>
          <dl>
            <div><dt>{importCopy(es).importedTotal}</dt><dd>{imported}</dd></div>
            <div><dt>{importCopy(es).existingTotal}</dt><dd>{existing}</dd></div>
            <div><dt>{importCopy(es).attention}</dt><dd>{issues}</dd></div>
          </dl>
        </div>
        <div className="af-batch-active" role="status" aria-atomic="true">
          {active ? <LoaderCircle aria-hidden size={24} /> : <Pause aria-hidden size={20} />}
          <div><small>{now}</small><strong>{(active || next)?.name}</strong></div>
        </div>
      </div>
      {background && <a className="af-btn af-im-alldone-go af-continue" href="/core/leagues">
        {importCopy(es).allResultsLink}
      </a>}
      <div className="af-receipt-box">
        <div className="af-receipt-head">
          <h3>{expanded ? (importCopy(es).allResults) : (importCopy(es).latest)}</h3>
          {processed > 4 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? (importCopy(es).less) : (importCopy(es).all) + ' (' + processed + ')'}
          </button>}
        </div>
        {!processed && <p className="af-batch-note">{importCopy(es).waiting}</p>}
        {(expanded ? finished : finished.slice(0, 4)).map(l => {
          const outcome = status[l.sourceId]
          const ok = outcome === 'done' || outcome === 'exists'
          return (
            <div className="af-receipt-row" key={l.sourceId}>
              <strong>{l.name}</strong>
              <span data-ok={ok}>{ok ? <Check size={16} aria-hidden /> : <CircleAlert size={15} aria-hidden />}{labels[outcome]}</span>
            </div>
          )
        })}
        {issues > 0 && <p className="af-batch-note">{importCopy(es).reviewLater}</p>}
      </div>
    </section>
  )
}
