'use client'

import { useState, type FormEvent } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

type Props = { leagueId: string; season: number; leagueType?: string | null; variant?: string | null }
type Job = { id: string; status: string; scheduledFor: string; lastError?: string | null
  metadata: { kind?: string; action?: { kind: string }; expireRights?: boolean } }

export default function SeasonActionSchedule({ leagueId, season, leagueType, variant }: Props) {
  const { language } = useOptionalLanguage()
  const es = language === 'es'
  const tags = [leagueType, variant].map(v => v?.toLowerCase())
  const devy = tags.includes('devy')
  const [jobs, setJobs] = useState<Job[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  if (!devy && !tags.some(t => t === 'salary_cap' || t === 'salarycap')) return null

  const path = '/api/leagues/' + encodeURIComponent(leagueId) + '/specialty-automation/schedule'
  const labels: Record<string, string> = {
    devy_sync: es ? 'Actualizar derechos universitarios' : 'Sync college player rights',
    cap_expiration: es ? 'Procesar contratos vencidos' : 'Process expired contracts',
    cap_rollover: es ? 'Trasladar saldo disponible' : 'Carry unused cap space forward',
    cap_advance: es ? 'Avanzar contratos al año siguiente' : 'Advance contracts to next season',
  }
  const statuses: Record<string, string> = es
    ? { scheduled: 'Programada', completed: 'Completada', review: 'Revisar', cancelled: 'Cancelada', running: 'En curso' }
    : { scheduled: 'Scheduled', completed: 'Complete', review: 'Review required', cancelled: 'Cancelled', running: 'Running' }
  async function refresh(method: 'GET' | 'POST' | 'DELETE' = 'GET', payload?: object, id?: string) {
    setBusy(true)
    setNotice('')
    try {
      if (method !== 'GET') {
        const response = await fetch(id ? path + '?id=' + encodeURIComponent(id) : path, {
          method, headers: { 'Content-Type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined,
        })
        if (!response.ok) {
          setNotice(es ? 'No se guardó. Verifica los permisos y las tareas existentes.' : 'Change declined. Check owner access and existing jobs.')
          return
        }
      }
      const response = await fetch(path, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      setJobs((await response.json()).jobs)
      if (method !== 'GET') setNotice(es ? 'Calendario actualizado.' : 'Schedule updated.')
    } catch {
      setNotice(es ? 'No se pudo verificar el calendario. Actualiza antes de reintentar.' : 'Could not verify the schedule. Refresh before retrying.')
    } finally { setBusy(false) }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const date = new Date(String(form.get('time')))
    if (!(date.getTime() > Date.now())) {
      setNotice(es ? 'Elige una hora futura.' : 'Choose a future time.')
      return
    }
    const action = { kind: form.get('kind'), season, ...(devy ? { expireRights: form.has('expire') } : {}) }
    void refresh('POST', { scheduledFor: date.toISOString(), action })
  }

  const field = 'block w-full rounded-lg border border-slate-600 bg-slate-900 p-2 text-sm text-white'
  return <details className="rounded-xl border border-slate-700 p-4 text-sm text-slate-200"
    onToggle={e => { if (e.currentTarget.open) void refresh() }}>
    <summary className="cursor-pointer font-semibold">{es ? 'Programar acciones de temporada' : 'Schedule season actions'} · {season}</summary>
    <p className="mt-3 text-xs">{es ? 'Solo el propietario. Cada tarea se ejecuta una vez, en el primer ciclo por hora disponible.' :
      'League owners only. Each action runs once on the first available hourly pass.'} {!devy && (es ? 'Se requiere una temporada finalizada.' : 'The season must be finalized.')}</p>
    <form className="my-3 space-y-3" onSubmit={submit}>
      <label className="block">{es ? 'Acción' : 'Action'}
        <select name="kind" className={field} required>
          {Object.entries(labels).filter(([key]) => (key === 'devy_sync') === devy).map(([key, label]) =>
            <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
      {devy && <label className="block"><input type="checkbox" name="expire" /> {es ? 'Aplicar también la regla de vencimiento de derechos' : 'Also apply the league’s rights expiration rule'}</label>}
      <label className="block">{es ? 'Fecha y hora local' : 'Local date and time'}
        <input type="datetime-local" name="time" required className={field} />
      </label>
      <button disabled={busy} className="rounded-lg bg-sky-300 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
        {es ? 'Programar una vez' : 'Schedule once'}
      </button>
      <button type="button" disabled={busy} className="px-3 underline" onClick={() => void refresh()}>{es ? 'Actualizar' : 'Refresh'}</button>
    </form>
    <p role="status">{notice}</p>
    <ul>{jobs.map(job => <li className="border-t border-slate-700 py-2" key={job.id}>
      {labels[job.metadata.kind ?? job.metadata.action?.kind ?? '']} · {new Date(job.scheduledFor).toLocaleString()} · {statuses[job.status] ?? job.status}
      {job.metadata.expireRights && (es ? ' · con vencimiento' : ' · includes expiration')}
      {job.lastError && <p>{job.lastError}</p>}
      {job.status === 'scheduled' && <button disabled={busy} className="ml-3 underline" onClick={() => void refresh('DELETE', undefined, job.id)}>
        {es ? 'Cancelar' : 'Cancel'}
      </button>}
    </li>)}</ul>
  </details>
}
