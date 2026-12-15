'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { readScoringPreview } from '@/lib/core-app/commissioner/readScoringPreview'
import styles from './ScoringPreview.module.css'

type Preview = NonNullable<Awaited<ReturnType<typeof readScoringPreview>>>
type Choice = 'keep' | 'defer' | 'propose' | 'cancel'

const messages = defineMessages({
  en: {
    withdraw: 'Cancel proposal', confirmCancel: 'Confirm cancellation', back: 'Keep proposal',
    cancelNotice: (week: number) => `Cancel the Week ${week} proposal for every team? The original receipt will remain. Game rules and past scores will stay unchanged.`,
    cancelled: 'Proposal cancelled. No scores or rules changed.',
    blocked: 'This proposal cannot be cancelled here. Review the league activity before making a correction.',
    title: 'Commissioner decision', keep: 'Keep game rules', defer: 'Decide later', propose: 'Propose setup rules',
    kept: 'Game rules acknowledged. This warning will reopen if the rules change.',
    deferred: 'Decision deferred. The review stays open.',
    pending: (week: number) => `Proposal recorded for Week ${week}. It still needs approval. Nothing is scheduled.`,
    date: 'Proposed first week', week: (week: number) => `Week ${week}`,
    unavailable: 'A proposal needs a future kickoff and a complete team list.',
    locked: 'Scoring is locked. New proposals are unavailable.',
    scope: (n: number, through: number) => `All ${n} teams would use the setup values above through Week ${through}.`,
    team: (n: number) => `Team ${n}`,
    notice: 'This saves a proposal only. It needs separate approval before any game can use it. Past scores stay unchanged.',
    keepNotice: 'Keep the current game values for every team and close this warning. Setup values stay as shown.',
    deferNotice: 'Leave the warning open for another review. No team or game will change.',
    confirm: 'Confirm decision', cancel: 'Back', busy: 'Saving…', reload: 'Reload review',
    failed: 'Could not verify the decision. Reload to check the latest review.',
    stale: 'This review is out of date. Reload before deciding.',
    premium: 'Proposing custom scoring requires an AF Commissioner subscription.',
    denied: 'Scoring permission is required.', unavailableGate: 'League rules do not allow a proposal right now.',
    locale: 'en-US',
  },
  es: {
    withdraw: 'Cancelar propuesta', confirmCancel: 'Confirmar cancelación', back: 'Conservar propuesta',
    cancelNotice: week => `¿Cancelar la propuesta de la semana ${week} para todos los equipos? Se conservará el comprobante original. Las reglas y los resultados anteriores no cambiarán.`,
    cancelled: 'Propuesta cancelada. Las reglas y los resultados no cambiaron.',
    blocked: 'Esta propuesta no se puede cancelar aquí. Revisa la actividad de la liga antes de realizar una corrección.',
    title: 'Decisión del comisionado', keep: 'Mantener reglas de juego', defer: 'Decidir después', propose: 'Proponer los ajustes',
    kept: 'Se mantienen las reglas de juego. El aviso volverá si cambian las reglas.',
    deferred: 'Decisión aplazada. La revisión sigue abierta.',
    pending: week => `Propuesta registrada para la semana ${week}. Falta la aprobación. No hay cambios programados.`,
    date: 'Primera semana propuesta', week: week => `Semana ${week}`,
    unavailable: 'La propuesta requiere una fecha de inicio futura y la lista completa de equipos.',
    locked: 'La puntuación está bloqueada. No se admiten propuestas nuevas.',
    scope: (n, through) => `Los ${n} equipos usarían los ajustes indicados hasta la semana ${through}.`,
    team: n => `Equipo ${n}`,
    notice: 'Solo se guarda la propuesta. Requiere otra aprobación antes de aplicarse. Se conservan los resultados anteriores.',
    keepNotice: 'Conserva los valores de juego para todos los equipos y cierra el aviso. Los ajustes no cambian.',
    deferNotice: 'Mantén el aviso abierto para otra revisión. Ningún equipo ni partido cambiará.',
    confirm: 'Confirmar decisión', cancel: 'Volver', busy: 'Guardando…', reload: 'Recargar revisión',
    failed: 'No se pudo verificar la decisión. Recarga la revisión para comprobarla.',
    stale: 'Esta revisión está desactualizada. Vuelve a cargarla antes de decidir.',
    premium: 'Proponer puntuación personalizada requiere una suscripción AF Commissioner.',
    denied: 'Necesitas permiso para modificar la puntuación.', unavailableGate: 'La liga no permite propuestas en este momento.',
    locale: 'es-ES',
  },
})

export function ScoringDecision({ preview, language }: { preview: Preview; language?: string }) {
  const m = messagesFor(messages, language)
  const router = useRouter()
  const [choice, choose] = useState<Choice | null>(null)
  const [week, select] = useState(preview.proposedWeek ?? preview.dates[0]?.week)
  const [recorded, save] = useState<Choice | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const submitted = useRef(false)
  const current = recorded ?? preview.choice
  const date = preview.dates.find(d => d.week === week)
  const kickoff = (iso: string) => new Intl.DateTimeFormat(m.locale, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York',
  }).format(new Date(iso)) + ' ET'

  async function confirm() {
    if (!choice || submitted.current) return
    submitted.current = true
    setBusy(true)
    try {
      const response = await fetch('/api/commissioner/leagues/' + encodeURIComponent(preview.leagueId) + '/scoring-review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: preview.version, confirmed: true, choice,
          ...(choice === 'cancel' ? { proposalId: preview.cancelId } : {}),
          ...(choice === 'propose' ? { week, confirmMidSeasonChange: true } : {}) }),
      })
      const result = await response.json()
      if (!response.ok || result.code !== 'recorded') {
        const errors: Record<string, string> = { stale: m.stale, premium: m.premium, denied: m.denied, unavailable: m.unavailableGate }
        fail(errors[result.code] ?? m.failed)
        return
      }
      save(choice)
      choose(null)
      router.refresh()
    } catch {
      fail(m.failed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={styles.decision} aria-label={m.title}>
      <strong>{m.title}</strong>
      <p role="status">
        {current === 'cancel' && m.cancelled}
        {current === 'keep' && m.kept}
        {current === 'defer' && m.deferred}
        {current === 'propose' && m.pending(week)}
      </p>
      {error ? (
        <><p role="alert">{error}</p><button type="button" onClick={() => window.location.reload()}>{m.reload}</button></>
      ) : !recorded && current !== 'propose' && !choice && (
        <>
          {!date && <p>{preview.locked ? m.locked : m.unavailable}</p>}
          <div className={styles.actions}>
            {current !== 'keep' && <button type="button" onClick={() => choose('keep')}>{m.keep}</button>}
            {date && <button type="button" onClick={() => choose('propose')}>{m.propose}</button>}
            {current !== 'defer' && <button type="button" onClick={() => choose('defer')}>{m.defer}</button>}
          </div>
        </>
      )}
      {!error && (choice === 'propose' || current === 'propose') && date && preview.window && (
        <>
          {choice === 'propose' ? <label>{m.date}
            <select disabled={busy} value={week} onChange={e => select(Number(e.target.value))}>
              {preview.dates.map(d => <option key={d.week} value={d.week}>{m.week(d.week)}</option>)}
            </select>
          </label> : null}
          <p><time dateTime={date.kickoff}>{kickoff(date.kickoff)}</time></p>
          <p>{m.scope(preview.teams.length, preview.window.through)}</p>
          <ul>{preview.teams.map((team, i) => <li key={team.id}>{team.teamName || m.team(i + 1)}</li>)}</ul>
          {current === 'propose' && !choice && !recorded && (
            preview.cancelId
              ? <button type="button" onClick={() => choose('cancel')}>{m.withdraw}</button>
              : <p>{m.blocked}</p>
          )}
        </>
      )}
      {!error && choice && (
        <>
          <p>{choice === 'cancel' ? m.cancelNotice(week) : choice === 'keep' ? m.keepNotice : choice === 'defer' ? m.deferNotice : m.notice}</p>
          <div className={styles.actions}>
            <button type="button" disabled={busy} onClick={() => choose(null)}>{choice === 'cancel' ? m.back : m.cancel}</button>
            <button type="button" className={styles.confirm} disabled={busy} onClick={confirm}>{busy ? m.busy : choice === 'cancel' ? m.confirmCancel : m.confirm}</button>
          </div>
        </>
      )}
    </section>
  )
}
