'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { getIntlLocale } from '@/lib/i18n/constants'
import type { BigBrotherScheduleData } from '@/lib/big-brother/BigBrotherScheduleService'
import { bigBrotherDeadlineLabel, bigBrotherPhaseLabel } from './bigBrotherCopy'
import '@/components/core-app/af-core.css'
import '@/components/league/league-overview.css'
import './big-brother-schedule.css'

type Data = BigBrotherScheduleData & { isCommissioner?: boolean }

export function BigBrotherSchedule({ leagueId }: { leagueId: string }) {
  const es = useOptionalLanguage().language === 'es'
  const t = (en: string, spanish: string) => (es ? spanish : en)
  const [data, setData] = useState<Data | null>(null)
  const [week, setWeek] = useState<number | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setFailed(false)
    void fetch(`/api/leagues/${leagueId}/big-brother/schedule`, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (controller.signal.aborted) return
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) setData(null)
        throw new Error('schedule')
      }
      const next = await response.json() as Data
      if (!controller.signal.aborted) { setData(next); setWeek(current => next.weeks.some(w => w.week === current) ? current : next.currentWeek) }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [leagueId, refresh])
  const cycle = data?.weeks.find(c => c.week === week)
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const when = (at: string) => new Date(at).toLocaleString(es ? getIntlLocale('es') : undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  // A league that plays its season here runs on its own deadlines; one run by hand still needs them set.
  const played = Boolean(data?.stage && data.stage !== 'by_hand')
  const ahead = data?.ahead ?? []
  const double = t('Double eviction', 'Doble expulsión')
  const status = !data ? '' : data.winnerPublished ? t('Winner published', 'Ganador publicado')
    : data.finaleReady ? data.finale?.closesAt ? t(`The jury is voting until ${when(data.finale.closesAt)}`, `El jurado vota hasta ${when(data.finale.closesAt)}`) : t('Finale ready: jury voting', 'Final lista: vota el jurado')
      : data.paused ? t('Paused by the commissioner', 'En pausa por el comisionado')
        : cycle ? `${t('Round', 'Ronda')} ${cycle.week}: ${cycle.closed ? t('Completed', 'Completada') : bigBrotherPhaseLabel(cycle.phase, es)}`
          : data.stage === 'waiting_for_draft' ? t('Round 1 starts on its own once your league has drafted.', 'La ronda 1 empieza sola cuando tu liga termine el draft.')
            : data.stage === 'starting_soon' ? t('Round 1 starts within a few minutes.', 'La ronda 1 empieza en unos minutos.')
              : t('Round 1 has not started.', 'La ronda 1 no ha empezado.')
  const stateLabel = (state: string) => state === 'current' ? t('Now', 'Ahora') : state === 'conditional' ? t('If needed', 'Si hace falta') : state === 'skipped' ? t('Not needed', 'No hizo falta') : state === 'complete' ? t('Completed', 'Completado') : t('Upcoming', 'Próximo')
  const finaleAhead = Boolean(data?.finale) && !data?.finaleReady && !data?.winnerPublished

  return <section className="af-core af-league-overview bb-schedule" aria-label={t('Big Brother schedule', 'Calendario de Big Brother')} aria-busy={loading}>
    <header className="bb-schedule__header"><div><p className="bb-schedule__eyebrow">Big Brother</p><h2>{t('House schedule', 'Calendario de la casa')}</h2><p>{t('Every decision, and when it is due.', 'Cada decisión y su plazo.')}</p></div>
      <button type="button" className="bb-schedule__button" onClick={() => setRefresh(n => n + 1)} disabled={loading}>{t('Refresh schedule', 'Actualizar')}</button></header>
    {failed && <p role="alert">{t('Unable to load the league schedule. Please retry.', 'No se pudo cargar el calendario. Inténtalo de nuevo.')}</p>}
    {loading && !data && <p role="status">{t('Loading schedule...', 'Cargando calendario…')}</p>}
    {data && <>
      <nav className="bb-schedule__nav" aria-label={t('House schedule navigation', 'Navegación del calendario')}>
        <Link href={`/league/${leagueId}?tab=big_brother`}>{t('Open house', 'Abrir la casa')}</Link><Link href={`/league/${leagueId}?view=standings`}>{t('Standings', 'Clasificación')}</Link>
        <Link href={`/league/${leagueId}?tab=bb_jury`}>{t('Jury center', 'Jurado')}</Link>
        {data.isCommissioner && <Link href={`/league/${leagueId}?tab=commissioner`}>Commissioner Hub</Link>}
      </nav>
      <div className="bb-schedule__summary"><p>{status}</p>
        {data.weeks.length > 0 && <label>{t('House round', 'Ronda')}<select aria-label={t('House round', 'Ronda')} value={week ?? ''} onChange={e => setWeek(Number(e.target.value))}>{data.weeks.map(w => <option key={w.week} value={w.week}>{t('Round', 'Ronda')} {w.week}{w.closed ? t(' - completed', ' - completada') : ''}</option>)}</select></label>}
      </div>
      <p className="bb-schedule__note">{played
        ? t(`Times shown in ${timezone}. If nobody acts by a deadline, your league’s rules decide and the game moves on.`, `Horas en ${timezone}. Si nadie actúa a tiempo, deciden las reglas de tu liga y el juego sigue.`)
        : t(`Times shown in ${timezone}. Unset deadlines need commissioner setup. Veto challenge results wait for finalized scores in score-based mode.`, `Horas en ${timezone}. El comisionado debe fijar los plazos que faltan.`)}</p>
      {cycle?.doubleEviction && <p className="bb-schedule__double">{t(`${double}: Week ${cycle.fantasyWeek} decides two rounds, so these deadlines are shorter.`, `${double}: la semana ${cycle.fantasyWeek} decide dos rondas, así que los plazos son más cortos.`)}</p>}
      {cycle && <ol className="bb-schedule__timeline">{cycle.events.map(event => <li key={event.key} data-state={event.state} aria-current={event.state === 'current' ? 'step' : undefined}>
        <div><h3>{bigBrotherDeadlineLabel(event.label, es)}</h3><span>{stateLabel(event.state)}</span></div>
        {event.deadlineAt ? <time dateTime={event.deadlineAt}>{when(event.deadlineAt)}</time>
          : <p>{event.key === 'hoh' && cycle.fantasyWeek ? t(`Decided by the Week ${cycle.fantasyWeek} scores`, `Lo deciden los puntajes de la semana ${cycle.fantasyWeek}`)
            : played ? t('Set when the step before it ends', 'Se fija al terminar el paso anterior') : t('Deadline not set', 'Sin plazo')}</p>}
      </li>)}</ol>}
      {!data.winnerPublished && (ahead.length > 0 || finaleAhead) && <section className="bb-schedule__ahead" aria-label={t('Rounds ahead', 'Próximas rondas')}>
        <h3>{t('Rounds ahead', 'Próximas rondas')}</h3>
        <ol>
          {ahead.map(r => <li key={r.week}><b>{t('Round', 'Ronda')} {r.week}</b><span>{t(`Week ${r.fantasyWeek} scores`, `Puntajes de la semana ${r.fantasyWeek}`)}{r.doubleEviction ? ` · ${double}` : ''}</span></li>)}
          {finaleAhead && data.finale && <li><b>{t('Finale', 'Final')}</b><span>{t(`The jury votes in Week ${data.finale.fantasyWeek}`, `El jurado vota en la semana ${data.finale.fantasyWeek}`)}</span></li>}
        </ol>
      </section>}
    </>}
  </section>
}
