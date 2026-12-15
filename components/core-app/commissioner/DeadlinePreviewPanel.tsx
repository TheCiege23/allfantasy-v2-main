'use client'

import { useEffect, useState } from 'react'
import { useHydrationSafeId } from '@/hooks/useHydrationSafeId'
import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'
import type { DeadlinePreview } from '@/lib/deadline-autopilot/previewDeadline'
import type { AutopilotView } from '@/lib/deadline-autopilot/autopilotService'
import styles from './DeadlinePreviewPanel.module.css'

const messages = defineMessages({
  en: {
    locale: 'en-US', open: 'Preview reminders', close: 'Close preview', refresh: 'Refresh preview',
    title: 'Reminder preview', readOnly: 'Nothing sent. Eligibility is checked again at delivery.',
    loading: 'Checking the deadline and audience…', dirty: 'Save deadline edits before previewing.',
    failed: 'Could not check this reminder. Try again.', denied: 'Managing league settings is required to preview recipients.',
    changed: 'This deadline changed or expired. Reload the page to see current deadlines.',
    expired: 'This preview has expired. Refresh to check again.', deadline: 'Deadline', checked: 'Checked',
    manual: 'Manual reminder', automatic: 'Automatic reminder', now: 'Now', next: 'Next window',
    off: 'League automation is off.', platform: 'Automatic delivery is paused on AllFantasy.',
    plan: 'The commissioner account has no active automation access.',
    cooldown: 'The six-hour manual cooldown is active.',
    complete: 'All remaining reminder windows have already been handled.',
    nobody: 'No managers to remind.', anonymous: (n: number) => `Manager ${n}`,
    count: (n: number, total: number) => `${n} of ${total} eligible`,
    stage: (hours: string) => `${hours} window`, manager: 'Manager',
    keeper: 'Keeper picks due', custom: 'League deadline', submitted: 'Already submitted',
    unavailable: 'No linked account', preferences: 'Delivery unavailable',
    note: 'Eligibility reflects saved preferences, quiet hours and available delivery methods. Times are in your time zone.',
  },
  es: {
    locale: 'es-ES', open: 'Vista previa de avisos', close: 'Cerrar vista previa', refresh: 'Actualizar vista previa',
    title: 'Vista previa de avisos', readOnly: 'No se envió nada. Los requisitos se vuelven a comprobar al enviar.',
    loading: 'Comprobando el plazo y los destinatarios…', dirty: 'Guarda los cambios de plazo para ver la vista previa.',
    failed: 'No se pudo comprobar el aviso. Inténtalo de nuevo.', denied: 'Necesitas permiso para gestionar los ajustes de la liga y ver los destinatarios.',
    changed: 'El plazo cambió o venció. Vuelve a cargar la página para ver los plazos actuales.',
    expired: 'La vista previa venció. Actualízala para volver a comprobar.', deadline: 'Plazo', checked: 'Comprobado',
    manual: 'Aviso manual', automatic: 'Aviso automático', now: 'Ahora', next: 'Próximo aviso',
    off: 'La automatización de la liga está desactivada.', platform: 'AllFantasy tiene los envíos automáticos en pausa.',
    plan: 'La cuenta del comisionado no tiene acceso activo a la automatización.',
    cooldown: 'Sigue vigente la espera de seis horas entre avisos manuales.',
    complete: 'Ya se procesaron todos los avisos restantes.',
    nobody: 'No hay destinatarios pendientes.', anonymous: n => `Mánager ${n}`,
    count: (n, total) => `${n} de ${total} cumplen los requisitos`,
    stage: hours => `Aviso de ${hours}`, manager: 'Mánager',
    keeper: 'Selección pendiente', custom: 'Plazo de liga', submitted: 'Ya envió su selección',
    unavailable: 'Sin cuenta vinculada', preferences: 'Envío no disponible',
    note: 'La selección considera las preferencias, el horario de silencio y los métodos de envío disponibles. Las horas están en tu zona horaria.',
  },
})

type Deadline = AutopilotView['deadlines'][number]
type Reason = DeadlinePreview['audience'][number]['now'] | null
const eligible = (reason: Reason) => reason === 'custom' || reason === 'keeper'

function Result({ data }: { data: DeadlinePreview }) {
  const m = useMessages(messages)
  const format = new Intl.DateTimeFormat(m.locale, {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
  const time = (iso: string) => <time dateTime={iso}>{format.format(new Date(iso))}</time>
  const count = (when: 'now' | 'next') => m.count(data.audience.filter(row => eligible(row[when])).length, data.audience.length)
  const { next } = data
  return (
    <>
      <strong>{m.title}</strong>
      <p>{m.readOnly}</p>
      <p>{m.deadline} · {time(data.at)}</p>
      <div className={styles.windows}>
        <div>
          <strong>{m.manual}</strong>
          <p>{data.hasPending ? count('now') : m.nobody}</p>
          {!data.manualAllowed && <p>{m.cooldown}</p>}
        </div>
        <div>
          <strong>{m.automatic}</strong>
          {next ? <>
            <p>{m.stage(next.stage)} · {next.due ? m.now : time(next.at)}</p>
            <p>{count('next')}</p>
          </> : <p>{data.hasPending ? m.complete : m.nobody}</p>}
          {!data.enabled && <p>{m.off}</p>}
          {!data.entitled && <p>{m.plan}</p>}
          {!data.sendEnabled && <p>{m.platform}</p>}
        </div>
      </div>
      {data.audience.length > 0 && (
        <table aria-label={m.title}>
          <thead><tr><th scope="col">{m.manager}</th><th scope="col">{m.now}</th>{next && <th scope="col">{m.next}</th>}</tr></thead>
          <tbody>{data.audience.map((row, index) => (
            <tr key={index}>
              <th scope="row">{row.name ?? m.anonymous(index + 1)}</th>
              <td data-eligible={eligible(row.now)}>{m[row.now]}</td>
              {next && <td data-eligible={eligible(row.next)}>{row.next && m[row.next]}</td>}
            </tr>
          ))}</tbody>
        </table>
      )}
      <p>{m.note}</p>
      <p>{m.checked} · {time(data.checkedAt)}</p>
    </>
  )
}

export function DeadlinePreviewPanel({ endpoint, deadline, dirty }: {
  endpoint: string; deadline: Deadline; dirty: boolean
}) {
  const m = useMessages(messages)
  const id = useHydrationSafeId()
  const [request, setRequest] = useState(0)
  const [data, setData] = useState<DeadlinePreview | null>(null)
  const [error, setError] = useState<'denied' | 'changed' | 'failed' | 'expired' | null>(null)
  const { key, at, label, kind } = deadline
  useEffect(() => {
    if (!request || dirty) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        const params = new URLSearchParams({ preview: key, at })
        const res = await fetch(endpoint + '?' + params, {
          credentials: 'same-origin', cache: 'no-store', signal: abort.signal,
        })
        if (abort.signal.aborted) return
        if (!res.ok) {
          setError(res.status === 403 || res.status === 401 ? 'denied' : res.status === 409 ? 'changed' : 'failed')
          return
        }
        const result = await res.json() as DeadlinePreview
        if (abort.signal.aborted) return
        if (result.key !== key || result.at !== at || result.label !== label || result.kind !== kind) {
          setError('changed')
          return
        }
        setData(result)
        const expires = Math.min(60000, Date.parse(at) - Date.parse(result.checkedAt))
        timer = setTimeout(() => { setData(null); setError('expired') }, expires)
      } catch {
        if (!abort.signal.aborted) setError('failed')
      }
    }
    void check()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [request, dirty, endpoint, key, at, label, kind])

  function inspect(sequence: number) {
    setData(null)
    setError(null)
    setRequest(sequence)
  }
  if (dirty) return <p className="af-ch-recipe-meta">{m.dirty}</p>
  return (
    <div className={styles.wrap}>
      <button type="button" className="af-btn" aria-expanded={!!request} aria-controls={request ? id : undefined}
        onClick={() => inspect(request ? 0 : 1)}>{request ? m.close : m.open}</button>
      {request !== 0 && (
        <section id={id} className={styles.preview} aria-label={m.title}>
          {error ? <p role="alert">{m[error]}</p> : data ? <Result data={data} /> : <p role="status">{m.loading}</p>}
          {(data || error) && <button className="af-btn" type="button" onClick={() => inspect(request + 1)}>{m.refresh}</button>}
        </section>
      )}
    </div>
  )
}
