'use client'

import { readerLocale } from '@/lib/i18n/appLocale'
import { useState, type FormEvent } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

import { resolveSpecialtyConceptKey } from '@/lib/specialty-automation/types'
import type { SeasonChoices } from '@/lib/specialty-automation/seasonChoices'
import type { SeasonAction } from '@/lib/specialty-automation/seasonActions'
import type { Prisma } from '@prisma/client'
import SpecialtyFields, { field, hasOptions, selectedAction } from './SpecialtyFields'

type Props = { leagueId: string; season: number; leagueType?: string | null; variant?: string | null; sport?: string; settings?: unknown }
type Job = { id: string; status: string; scheduledFor: string; lastError?: string | null
  metadata: Partial<SeasonAction> & { action?: SeasonAction; result?: {
    ranking?: { userId: string; points: number }[]; outcome?: string; moves?: { playerId: string }[]
  } } }

export default function SeasonActionSchedule({ leagueId, season, leagueType, variant, sport, settings }: Props) {
  const { language } = useOptionalLanguage()
  const es = language === 'es'
  const tags = [leagueType, variant].map(v => v?.toLowerCase())
  const concept = resolveSpecialtyConceptKey({ leagueType: leagueType ?? null, leagueVariant: variant ?? null,
    settings: (settings ?? null) as Prisma.JsonValue, guillotineMode: false, survivorMode: false })
  const devy = concept === 'devy'
  const cap = concept === 'standard' && tags.some(t => t === 'salary_cap' || t === 'salarycap')
  const special = concept === 'royal' ? 'royal_standings' : sport && sport !== 'NFL' ? null :
    concept === 'pirate_vampire' && tags.includes('vampire') ? 'vampire_swap' : null
  const [choices, setChoices] = useState<SeasonChoices>(null)
  const [version, setVersion] = useState(0)
  const [jobs, setJobs] = useState<Job[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  if (!devy && !cap && !special) return null

  const path = '/api/leagues/' + encodeURIComponent(leagueId) + '/specialty-automation/schedule'
  const labels: Record<string, string> = {
    // Retired (the crown releases players itself). The label stays for jobs already in the history list.
    crown_release: es ? 'Liberar jugadores al perder la corona' : 'Release players after a crown loss',
    vampire_swap: es ? 'Intercambio del Vampiro' : 'Vampire player swap',
    royal_standings: es ? 'Clasificación Royal' : 'Royal weighted standings',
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
    if (special && method === 'GET') { setJobs([]); setChoices(null) }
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
      const response = await fetch(special ? path + '?season=' + season : path, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const data = await response.json()
      setJobs(data.jobs)
      if (special) {
        if (data.choices?.kind !== special) throw new Error()
        setChoices(data.choices)
        setVersion(v => v + 1)
      }
      if (method !== 'GET') setNotice(es ? 'Calendario actualizado.' : 'Schedule updated.')
    } catch {
      setChoices(null)
      setJobs([])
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
    const action = special ? choices && selectedAction(choices, season, leagueId, form) : { kind: form.get('kind'), season, ...(devy ? { expireRights: form.has('expire') } : {}) }
    if (!action) {
      setNotice(es ? 'Verifica las selecciones y confirma la regla. Elige solo una liga por deporte.' :
        'Check your selections and confirm the rule. Choose only one league per sport.')
      return
    }
    void refresh('POST', { scheduledFor: date.toISOString(), action })
  }

  const ready = !special || hasOptions(choices, leagueId)
  return <details className="rounded-xl border border-slate-700 p-4 text-sm text-slate-200"
    onToggle={e => { if (e.currentTarget.open) void refresh() }}>
    <summary className="cursor-pointer font-semibold">{es ? 'Programar acciones de temporada' : 'Schedule season actions'} · {season}</summary>
    <p className="mt-3 text-xs">{es ? 'Solo el propietario. Cada tarea se ejecuta una vez, en el primer ciclo por hora disponible.' :
      'League owners only. Each action runs once on the first available hourly pass.'} {cap && (es ? 'Se requiere una temporada finalizada.' : 'The season must be finalized.')}</p>
    <form className="my-3 space-y-3" onSubmit={submit}>
      <label className="block">{es ? 'Acción' : 'Action'}
        <select name="kind" className={field} required>
          {Object.entries(labels).filter(([key]) => special ? key === special : devy ? key === 'devy_sync' : key.startsWith('cap_')).map(([key, label]) =>
            <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
      {choices && <SpecialtyFields key={version} choices={choices} home={leagueId} es={es} />}
      {devy && <label className="block"><input type="checkbox" name="expire" /> {es ? 'Aplicar también la regla de vencimiento de derechos' : 'Also apply the league’s rights expiration rule'}</label>}
      <label className="block">{es ? 'Fecha y hora local' : 'Local date and time'}
        <input type="datetime-local" name="time" required className={field} />
      </label>
      <button disabled={busy || !ready} className="rounded-lg bg-sky-300 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
        {es ? 'Programar una vez' : 'Schedule once'}
      </button>
      <button type="button" disabled={busy} className="px-3 underline" onClick={() => void refresh()}>{es ? 'Actualizar' : 'Refresh'}</button>
    </form>
    <p role="status">{notice}</p>
    <ul>{jobs.map(job => <li className="border-t border-slate-700 py-2" key={job.id}>
      {labels[job.metadata.kind ?? job.metadata.action?.kind ?? '']} · {new Date(job.scheduledFor).toLocaleString(readerLocale())} · {statuses[job.status] ?? job.status}
      {(() => {
        const action = job.metadata.action ?? job.metadata
        const result = job.metadata.result
        return <>
          {'week' in action && <span> · {es ? 'Semana' : 'Week'} {action.week}</span>}
          {action.kind === 'royal_standings' && choices?.kind === 'royal_standings' &&
            <p>{action.legs?.map(l => (choices.leagues.find(o => o.id === l.leagueId)?.name ?? l.leagueId) +
              ' × ' + l.weight).join(' · ')}</p>}
          {action.kind === 'vampire_swap' && choices?.kind === 'vampire_swap' && <p>
            {[action.givePlayerId, action.takePlayerId].map(id =>
              choices.teams.flatMap(t => t.players).find(p => p.playerId === id)?.playerName ?? id).join(' ⇄ ')}
          </p>}
          {result?.ranking && <ol className="ml-5 list-decimal break-all">{result.ranking.map(r =>
            <li key={r.userId}>{r.userId} · {r.points} {es ? 'puntos' : 'points'}</li>)}</ol>}
          {result?.outcome && <span>{es ? ' · Sin cambios' : ' · No roster changes'}</span>}
          {result?.moves && <span> · {result.moves.length} {es ? 'movimientos' : 'roster moves'}</span>}
          {'expireRights' in action && action.expireRights && (es ? ' · con vencimiento' : ' · includes expiration')}
        </>
      })()}
      {job.lastError && <p>{job.lastError}</p>}
      {job.status === 'scheduled' && <button disabled={busy} className="ml-3 underline" onClick={() => void refresh('DELETE', undefined, job.id)}>
        {es ? 'Cancelar' : 'Cancel'}
      </button>}
    </li>)}</ul>
  </details>
}
