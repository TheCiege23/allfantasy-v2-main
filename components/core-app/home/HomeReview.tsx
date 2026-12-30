'use client'

import { createContext, useContext, useMemo } from 'react'
import Link from 'next/link'
import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'
import type { GlanceRow } from '@/lib/core-app/homeGlance'
import { nextRunSignal, weeklyCheck, type RunSignal } from '@/lib/core-app/homeReview'
import { PublishLeagueTask, type LeagueTask } from '../RoleOverview'
import { useViewerZone } from '../useViewerZone'
import './home-review.css'

const copy = defineMessages({
  en: {
    locale: 'en', draft: 'Draft scheduled', stale: 'League data is outdated', unknown: 'No sync recorded',
    sync: 'Review sync', review: 'Review league', unavailable: 'Weekly starters unknown', week: 'Week', old: 'Over 24h old', checked: 'Read',
    heading: 'Weekly starters', recent: 'read in 24h', older: 'over 24h', missing: 'unknown',
    detail: 'When AllFantasy last read weekly starters from Sleeper for leagues in this view. This does not assess lineup quality or confirm a submission. Other providers, missing reads and leagues without a reported week count as unknown.',
    link: 'Open My Week across leagues',
  },
  es: {
    locale: 'es-US', draft: 'Draft programado', stale: 'Datos de liga desactualizados', unknown: 'Sin sincronización registrada',
    sync: 'Revisar sincronización', review: 'Revisar liga', unavailable: 'Titulares semanales sin datos', week: 'Semana', old: 'Más de 24 h', checked: 'Lectura',
    heading: 'Titulares semanales', recent: 'en 24 h', older: 'más de 24 h', missing: 'sin datos',
    detail: 'Última lectura de titulares semanales de Sleeper en esta vista. No evalúa la alineación ni confirma su envío. Otros proveedores, lecturas ausentes o semanas sin datos se cuentan como desconocidos.',
    link: 'Abrir Mi semana para todas las ligas',
  },
})

export const HomeReviewContext = createContext<{ rows: GlanceRow[]; now: number }>({ rows: [], now: 0 })

// The optional card owns publication when enabled. This path never opens the
// panel, requests the commissioner queue or grants access to a league.
export function RunSignalPublisher({ signals }: { signals: RunSignal[] }) {
  const { rows, now } = useContext(HomeReviewContext)
  const m = useMessages(copy)
  const zone = useViewerZone()
  const lead = nextRunSignal(signals, rows, now)
  const signal = lead?.signal
  const name = lead?.name
  const id = signal?.id
  const draft = signal?.kind === 'draft'
  const title = !signal ? null : signal.kind === 'draft'
    ? m.draft + ' · ' + new Intl.DateTimeFormat(m.locale, {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone, timeZoneName: 'short',
      }).format(signal.at)
    : m[signal.kind]
  // Publishing updates the parent shell. Keep the payload stable across its renders.
  const task = useMemo<LeagueTask | null>(() => !id || !title || !name ? null : ({
    fallback: true, leagueId: id, leagueName: name, title, severity: draft ? 'info' : 'warn',
    action: { label: draft ? m.review : m.sync, external: false,
      href: (draft ? '/core/commissioner?league=' : '/core/sync?league=') + encodeURIComponent(id) },
  }), [id, name, title, draft, m.review, m.sync])
  return task ? <PublishLeagueTask task={task} /> : null
}

export function WeeklyCoverage() {
  const { rows, now } = useContext(HomeReviewContext)
  const m = useMessages(copy)
  if (!rows.length) return null
  let recent = 0, older = 0
  for (const row of rows) {
    const check = weeklyCheck(row, now)
    if (check?.stale) older++
    else if (check) recent++
  }
  return <details className="af-week-checks">
    <summary>
      <b>{m.heading}</b>
      <span>{recent} {m.recent} · {older} {m.older} · {rows.length - recent - older} {m.missing}</span>
    </summary>
    <p>{m.detail}</p>
    <Link href="/core/week">{m.link} →</Link>
  </details>
}

export function LineupStamp({ row }: { row: GlanceRow }) {
  const { now } = useContext(HomeReviewContext)
  const m = useMessages(copy)
  const zone = useViewerZone()
  const check = weeklyCheck(row, now)
  if (!check) return <span className="af-week-stamp af-week-unknown">{m.unavailable}</span>
  const iso = check.date.toISOString()
  // Over a day old, the day is the news; within the day, the hour is.
  const when = new Intl.DateTimeFormat(m.locale, check.stale
    ? { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone }
    : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone, timeZoneName: 'short' })
  return <span className="af-week-stamp" data-old={check.stale || undefined}>
    {m.week} {check.week} · {check.stale ? m.old : m.checked} <time dateTime={iso}>
      {when.format(check.date)}
    </time>
  </span>
}
