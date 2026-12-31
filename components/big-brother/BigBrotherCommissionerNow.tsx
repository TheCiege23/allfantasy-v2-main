'use client'

/**
 * What a commissioner needs from the house today: where the round stands, the one thing that moves it, and what can
 * still be put right. Everything here is optional: the game runs on its own deadlines.
 *
 * It replaced two menus of twenty engine actions as the first thing on the page ("Force advance week (by phase)",
 * "Repair duplicate/invalid phases"), where the commissioner had to know which of them applied right now. Those stay
 * under "More tools".
 */

import { useState, type ReactNode } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useUserTimezone } from '@/hooks/useUserTimezone'
import { bigBrotherPhaseLabel } from './bigBrotherCopy'
import type { BigBrotherSpecialtySummary } from './BigBrotherSpecialtyHome'

type Step = { label: string; explain: string }

/** The one button that finishes the step the house is on, in words that say what will happen. */
function stepFor(s: BigBrotherSpecialtySummary, es: boolean): Step | null {
  const say = (label: string, explain: string, labelEs: string, explainEs: string): Step => (es ? { label: labelEs, explain: explainEs } : { label, explain })
  const played = s.home?.stage === 'playing'
  switch (s.cycle?.phase) {
    case 'HOH_OPEN':
      return played ? null : say('Decide the Head of Household', 'Uses this round’s final scores.', 'Decidir el jefe de la casa', 'Usa los puntajes finales de esta ronda.')
    case 'NOMINATION_OPEN':
      return say('Nominate for the Head of Household', 'Puts up two teams by your league’s missed-deadline rule.', 'Nominar por el jefe de la casa', 'Nomina a dos equipos con la regla de tu liga para plazos vencidos.')
    case 'VETO_DRAW':
      return say('Draw the Veto players', 'The Head of Household and both nominees always play.', 'Sortear a los que juegan el Veto', 'El jefe y los dos nominados siempre juegan.')
    case 'VETO_CHALLENGE_OPEN':
      return say('Decide the Veto', 'Uses this round’s final scores.', 'Decidir el Veto', 'Usa los puntajes finales de esta ronda.')
    case 'VETO_DECISION_OPEN':
      return say('Keep the nominations and open the vote', 'The Veto goes unused this round.', 'Mantener las nominaciones y abrir el voto', 'El Veto no se usa esta ronda.')
    case 'REPLACEMENT_NOMINATION_OPEN':
      return say('Name the replacement', 'Puts up one team by your league’s missed-deadline rule.', 'Nombrar el reemplazo', 'Nomina a un equipo con la regla de tu liga para plazos vencidos.')
    case 'VOTING_OPEN':
    case 'VOTING_LOCKED':
      return say('Count the votes and evict', 'Counts the votes cast so far. The team leaves and its players go to waivers.', 'Contar los votos y expulsar', 'Cuenta los votos recibidos. El equipo sale y sus jugadores pasan a agentes libres.')
    case 'HOH_LOCKED':
    case 'NOMINATION_LOCKED':
      return say('Move to the next step', 'Nothing is waiting on a manager.', 'Pasar al siguiente paso', 'Nadie tiene nada pendiente.')
    default:
      return null
  }
}

export function BigBrotherCommissionerNow({ leagueId, summary, onAction }: { leagueId: string; summary: BigBrotherSpecialtySummary; onAction?: () => void }) {
  const es = useOptionalLanguage().language === 'es'
  const t = (en: string, spanish: string) => (es ? spanish : en)
  const { formatInTimezone } = useUserTimezone()
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const { cycle, home } = summary
  const nameOf = (id: string) => summary.rosterDisplayNames[id] ?? t('A houseguest', 'Un participante')
  const phase = cycle?.phase
  const finale = Boolean(home?.finaleClosesAt) || Boolean(home?.winnerRosterId)

  const run = async (action: string, params?: Record<string, unknown>) => {
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(params ? { params } : {}) }),
      })
      const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
      setResult(res.ok ? { ok: true, text: es ? 'Listo.' : data.message ?? 'Done.' } : { ok: false, text: data.error ?? t('That did not work. Try again.', 'No funcionó. Inténtalo de nuevo.') })
      if (res.ok) onAction?.()
    } catch {
      setResult({ ok: false, text: t('That did not work. Check your connection and try again.', 'No funcionó. Revisa tu conexión e inténtalo de nuevo.') })
    } finally {
      setBusy(false)
      setAsking(null)
    }
  }

  const buttonCls = 'min-h-11 rounded-xl border border-[var(--line2)] bg-[var(--chip)] px-4 py-2 text-left text-sm font-semibold text-[var(--text)] disabled:opacity-50'
  /** Every one of these changes the game for the whole league, so each one asks first, in place. */
  const action = (id: string, label: string, explain: string, onYes: () => void, primary = false) => (
    <div key={id} className="grid gap-1" data-testid={`bb-now-${id}`}>
      {asking === id ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
          <span className="text-sm font-semibold text-[var(--text)]">{t('Are you sure?', '¿Seguro?')}</span>
          <button type="button" disabled={busy} onClick={onYes} className="min-h-11 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] disabled:opacity-50">
            {busy ? t('Working…', 'Procesando…') : `${t('Yes', 'Sí')}: ${label}`}
          </button>
          <button type="button" disabled={busy} onClick={() => setAsking(null)} className={buttonCls}>{t('Cancel', 'Cancelar')}</button>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => { setResult(null); setAsking(id) }} className={primary ? 'min-h-11 w-full rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] disabled:opacity-50 sm:w-auto sm:justify-self-start' : `${buttonCls} w-full sm:w-auto sm:justify-self-start`}>
          {label}
        </button>
      )}
      {explain ? <p className="text-[13px] text-[var(--text2)]">{explain}</p> : null}
    </div>
  )

  const status = home?.winnerRosterId
    ? t(`${nameOf(home.winnerRosterId)} won the house. The season is finished.`, `${nameOf(home.winnerRosterId)} ganó la casa. La temporada terminó.`)
    : home?.finaleClosesAt
      ? t(`The jury is voting until ${formatInTimezone(home.finaleClosesAt)}. The winner is published on its own.`, `El jurado vota hasta ${formatInTimezone(home.finaleClosesAt)}. El ganador se publica solo.`)
      : !cycle
        ? home?.stage === 'waiting_for_draft'
          ? t('Round 1 starts on its own once your league has drafted.', 'La ronda 1 empieza sola cuando tu liga termine el draft.')
          : home?.stage === 'by_hand'
            ? t('Round 1 has not started.', 'La ronda 1 no ha empezado.')
            : t('Round 1 starts on its own within a few minutes.', 'La ronda 1 empieza sola en unos minutos.')
        : phase === 'HOH_OPEN' && home?.fantasyWeek
          ? t(`The Week ${home.fantasyWeek} games decide the Head of Household. There is nothing to do until they are final.`, `Los juegos de la semana ${home.fantasyWeek} deciden el jefe de la casa. No hay nada que hacer hasta que terminen.`)
          : home?.nextDecision
            ? t(`This moves on its own ${formatInTimezone(home.nextDecision.at)}, even if nobody acts.`, `Esto avanza solo ${formatInTimezone(home.nextDecision.at)}, aunque nadie haga nada.`)
            : t('No deadline is set for this step, so it waits for you.', 'Este paso no tiene plazo, así que te espera a ti.')

  const step = finale ? null : stepFor(summary, es)
  const out = home?.lastEviction
  // The same three conditions the server checks (lib/big-brother/undoEviction.ts); it has the last word.
  const canUndo = Boolean(out && out.nominatedByRosterId && !finale && cycle && (cycle.week === out.week ? cycle.closedAt : cycle.week === out.week + 1 && !cycle.hohRosterId))
  const fixes: ReactNode[] = []
  if (canUndo && out) {
    fixes.push(action('undo', t(`Undo the eviction of ${nameOf(out.evictedRosterId)}`, `Deshacer la expulsión de ${nameOf(out.evictedRosterId)}`), t('The team comes back with every player, and the vote opens again.', 'El equipo vuelve con todos sus jugadores y la votación se abre de nuevo.'), () => void run('undo_eviction')))
  }
  if (phase === 'NOMINATION_LOCKED' || phase === 'VETO_DRAW') {
    fixes.push(action('reopen-nominations', t('Let the Head of Household nominate again', 'Dejar que el jefe nomine otra vez'), t('Clears this round’s two nominees.', 'Quita a los dos nominados de esta ronda.'), () => void run('reopen_nominations')))
  }
  if (phase === 'REPLACEMENT_NOMINATION_OPEN' || phase === 'VOTING_OPEN') {
    fixes.push(action('reopen-veto', t('Let the Veto winner decide again', 'Dejar que el ganador del Veto decida otra vez'), t('Takes back the save, and any vote waits until it is decided.', 'Anula el rescate, y la votación espera hasta que decida.'), () => void run('reopen_veto')))
  }
  if (phase === 'VOTING_OPEN') {
    fixes.push(action('more-time', t('Give 12 more hours to vote', 'Dar 12 horas más para votar'), t('Moves the deadline for the whole house.', 'Mueve el plazo para toda la casa.'), () => void run('extend_vote_window', { minutes: 720 })))
  }
  const tieIsYours = summary.config.evictionTieBreakMode === 'commissioner' && (phase === 'VOTING_OPEN' || phase === 'VOTING_LOCKED')

  return (
    <div className="space-y-4" data-testid="bb-commissioner-now">
      <section className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-4" aria-labelledby="bb-now-title">
        <h3 id="bb-now-title" className="text-base font-bold text-[var(--text)]">
          {cycle && !finale ? `${t('Round', 'Ronda')} ${cycle.week} · ${bigBrotherPhaseLabel(cycle.phase, es)}` : t('The house', 'La casa')}
        </h3>
        <p className="mt-1 text-sm text-[var(--text2)]">{summary.paused ? t('The game is paused. Nothing moves until you resume it.', 'El juego está en pausa. Nada avanza hasta que lo reanudes.') : status}</p>
        {result ? <p role={result.ok ? 'status' : 'alert'} className={`mt-2 text-sm font-semibold ${result.ok ? 'text-[var(--good)]' : 'text-[var(--bad)]'}`}>{result.text}</p> : null}
        <div className="mt-3 grid gap-3">
          {!cycle && home?.stage === 'by_hand' ? action('start', t('Start round 1', 'Empezar la ronda 1'), t('Opens the first Head of Household competition.', 'Abre la primera competencia por jefe de la casa.'), () => void run('start_week_one'), true) : null}
          {step && !summary.paused ? action('step', step.label, step.explain, () => void run('force_advance_week'), home?.stage !== 'playing') : null}
          {tieIsYours ? (
            <div className="grid gap-2" data-testid="bb-now-tie">
              <p className="text-sm text-[var(--text2)]">{t('A tied vote is yours to break. If the vote is tied, evict:', 'Tú decides un empate. Si la votación está empatada, expulsa a:')}</p>
              <div className="flex flex-wrap gap-2">
                {summary.finalNomineeRosterIds.map((id) => action(`tie-${id}`, nameOf(id), '', () => void run('resolve_eviction_tie', { rosterId: id })))}
              </div>
            </div>
          ) : null}
          {finale
            ? null
            : summary.paused
              ? action('pause', t('Resume the game', 'Reanudar el juego'), t('Deadlines run again. A step whose time passed finishes within minutes.', 'Los plazos corren de nuevo. Un paso vencido termina en minutos.'), () => void run('resume_week'))
              : action('pause', t('Pause the game', 'Pausar el juego'), t('Stops every deadline until you resume.', 'Detiene todos los plazos hasta que lo reanudes.'), () => void run('pause_week'))}
        </div>
      </section>

      {fixes.length ? (
        <section className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-4" aria-labelledby="bb-fix-title">
          <h3 id="bb-fix-title" className="text-base font-bold text-[var(--text)]">{t('Put something right', 'Corregir algo')}</h3>
          <div className="mt-3 grid gap-3">{fixes}</div>
        </section>
      ) : null}
    </div>
  )
}
