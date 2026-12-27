'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

type Progress = {
  state: string
  step: string
  lastAttempt?: string
  issue?: string
  roster?: string
  graded: boolean
}

export function preparationText(job: Progress, es: boolean) {
  if (job.state === 'ready') return (es ? 'Tu liga está lista.' : 'Your league is ready.') +
    (job.graded ? '' : es ? ' Calificaciones pendientes.' : ' Grades pending.')
  if (job.state === 'retry') return es ? 'Selecciones guardadas. Reintentaremos automáticamente.' : 'Picks saved. We’ll retry automatically.'
  if (job.state === 'blocked') return es ? 'Selecciones guardadas. El comisionado debe revisar la liga.' : 'Picks saved. Commissioner review needed.'
  if (job.step === 'board') return es ? 'Verificando las selecciones.' : 'Verifying draft picks.'
  if (job.step === 'rosters') return es ? 'Verificando las plantillas.' : 'Verifying rosters.'
  return es ? 'Preparando la temporada.' : 'Preparing the season.'
}

type PreparationProps = { leagueId: string; sessionId: string; commissioner: boolean }

export function DraftPreparation(props: PreparationProps) {
  // Discard stale diagnostics and retry intent on navigation or a role change.
  return <PreparationStatus key={JSON.stringify([props.leagueId, props.sessionId, props.commissioner])} {...props} />
}

function correction(job: Progress, es: boolean) {
  switch (job.issue) {
    case 'identity':
      return es ? 'Verifica el identificador de cada jugador seleccionado.' : 'Check the player ID on each selection.'
    case 'capacity':
      return es ? 'Revisa el límite de jugadores de la plantilla.' : 'Check the roster size limit.'
    case 'inventory':
      return es ? 'Verifica la disponibilidad de las selecciones futuras y el saldo de FAAB.' : 'Check future pick availability and FAAB balances.'
    case 'price':
    case 'budget':
      return es ? 'Revisa los precios y el presupuesto de la subasta.' : 'Check auction prices and the team budget.'
    case 'keeper':
      return es ? 'Compara las selecciones con los jugadores retenidos.' : 'Compare picks with keeper assignments.'
    case 'season_changed':
      return es ? 'Verifica que la temporada coincida con el draft.' : 'Check that the season matches the draft.'
    case 'ownership':
    case 'mapping':
    case 'membership':
      return es ? 'Verifica el equipo asignado a cada puesto del draft.' : 'Check which team owns each draft slot.'
    case 'assignment':
      return es ? 'Compara la plantilla con las selecciones del equipo.' : 'Compare the roster with the team’s picks.'
    case 'contract':
      return es ? 'Verifica el salario y la duración del contrato.' : 'Check the salary and contract length.'
    case 'rights':
      return es ? 'Verifica quién tiene los derechos del jugador.' : 'Check who holds the player’s rights.'
    default:
      if (job.step === 'board') return es ? 'Revisa las selecciones.' : 'Check picks.'
      if (job.step === 'rosters') return es ? 'Revisa las plantillas.' : 'Check rosters.'
      return es ? 'Revisa la configuración de temporada.' : 'Check season setup.'
  }
}

function PreparationStatus({ leagueId, sessionId, commissioner }: PreparationProps) {
  const es = useOptionalLanguage().language === 'es'
  const [job, setJob] = useState<Progress>()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read(post: boolean) {
      try {
        const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/finalization?sessionId=${encodeURIComponent(sessionId)}`,
          { method: post ? 'POST' : 'GET', cache: 'no-store', signal: controller.signal })
        if (res.status === 404 || res.status === 403) { setJob(undefined); setFailed(false); return }
        if (!res.ok) throw new Error()
        const next: Progress = await res.json()
        setJob(next)
        setFailed(false)
        if (next.state === 'ready' && next.graded || next.state === 'superseded') return
      } catch {
        if (controller.signal.aborted) return
        setFailed(true)
      } finally {
        if (!controller.signal.aborted) setBusy(false)
      }
      timer = setTimeout(() => void read(false), 15000)
    }
    void read(retry > 0)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [leagueId, sessionId, retry])
  if (failed) return <p role="status">{es ? 'No se pudo verificar la liga.' : 'Could not verify league status.'}</p>
  if (!job || job.state === 'superseded') return null
  const rosters = ['season','specialty','verify','done'].includes(job.step)
  return <section role="status" className="break-words px-3 py-2 text-sm">
    <p>{preparationText(job, es)}</p>
    {commissioner && job.state !== 'ready' && <>
      <p>{es ? 'Draft completo' : 'Board complete'} · {rosters ? (es ? 'Plantillas verificadas' : 'Rosters verified') :
        (es ? 'Plantillas pendientes' : 'Rosters pending')} · {es ? 'Temporada pendiente' : 'Season pending'}</p>
      {job.issue && <p>{correction(job, es)} {job.roster}</p>}
      {job.lastAttempt && <p>{es ? 'Último intento' : 'Last attempt'} {new Date(job.lastAttempt).toLocaleString(es ? 'es-US' : 'en')}</p>}
      {['blocked','retry'].includes(job.state) && <button type="button" className="min-h-11 underline" disabled={busy}
        onClick={() => { setBusy(true); setRetry(n => n + 1) }}>{es ? 'Reintentar' : 'Retry preparation'}</button>}
    </>}
  </section>
}
