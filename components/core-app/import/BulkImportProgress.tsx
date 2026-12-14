'use client'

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

export function BulkImportProgress({ leagues, status, platform, spanish: es, background, backingOff }: {
  leagues: League[]
  status: Record<string, BulkStatus>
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
  const percent = Math.floor(processed * 100 / leagues.length)
  const waiting = backingOff || !active && status[finished[0]?.sourceId] === 'provider-unavailable'
  const labels: Record<BulkStatus, string> = {
    done: es ? 'Importada' : 'Imported',
    exists: es ? 'Ya importada' : 'Already imported',
    'needs-attestation': es ? 'Por confirmar' : 'Needs confirmation',
    'not-found': es ? 'No encontrada' : 'Not found',
    'provider-unavailable': es ? 'No disponible' : 'Unavailable',
    unconfirmed: es ? 'Sin verificar' : 'Unconfirmed',
    failed: es ? 'Falló' : 'Failed',
    importing: es ? 'Importando' : 'Importing',
  }
  const count = es ? `${processed} de ${leagues.length} procesadas` : `${processed} of ${leagues.length} processed`
  const now = active ? (es ? 'Importando' : 'Importing now')
    : waiting ? (es ? 'Pausa breve · Siguiente' : 'Brief pause · Up next') : (es ? 'Siguiente' : 'Up next')

  return (
    <section className="af-receipt af-batch" data-testid="import-live">
      <header>
        <span className="af-im-kicker">{platform}</span>
        <h2 ref={heading} tabIndex={-1}>{es ? 'Importando ligas' : 'Importing leagues'}</h2>
        {background ? (
          <p>{es ? 'Puedes cerrar esta página. Te avisaremos en AllFantasy cuando termine.' : 'You can close this page. We’ll notify you in AllFantasy when the import finishes.'}</p>
        ) : <p>{es ? 'Mantén esta página abierta hasta que termine la importación.' : 'Keep this page open until the import finishes.'}</p>}
      </header>
      <div className="af-receipt-box">
        <div className="af-batch-meter">
          <div><strong>{count}</strong><b>{percent}%</b></div>
          <div className="af-receipt-track" role="progressbar" aria-label={es ? 'Progreso' : 'Import progress'}
            aria-valuenow={processed} aria-valuemin={0} aria-valuemax={leagues.length} aria-valuetext={count}>
            <span style={{ width: percent + '%' }} />
          </div>
          <dl>
            <div><dt>{es ? 'Importadas' : 'Imported'}</dt><dd>{imported}</dd></div>
            <div><dt>{es ? 'Existentes' : 'Existing'}</dt><dd>{existing}</dd></div>
            <div><dt>{es ? 'Por revisar' : 'Needs attention'}</dt><dd>{issues}</dd></div>
          </dl>
        </div>
        <div className="af-batch-active" role="status" aria-atomic="true">
          {active ? <LoaderCircle aria-hidden size={24} /> : <Pause aria-hidden size={20} />}
          <div><small>{now}</small><strong>{(active || next)?.name}</strong></div>
        </div>
      </div>
      {background && <a className="af-btn af-im-alldone-go af-continue" href="/core/leagues">
        {es ? 'Ir a mis ligas' : 'Go to my leagues'}
      </a>}
      <div className="af-receipt-box">
        <div className="af-receipt-head">
          <h3>{expanded ? (es ? 'Resultados' : 'All results') : (es ? 'Resultados recientes' : 'Latest results')}</h3>
          {processed > 4 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? (es ? 'Ver menos' : 'Show less') : (es ? 'Ver todo' : 'Show all') + ' (' + processed + ')'}
          </button>}
        </div>
        {!processed && <p className="af-batch-note">{es ? 'Esperando el primer resultado…' : 'Waiting for the first result…'}</p>}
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
        {issues > 0 && <p className="af-batch-note">{es ? 'Podrás revisar los problemas al terminar.' : 'You can review issues when the import finishes.'}</p>}
      </div>
    </section>
  )
}
