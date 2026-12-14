'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import type { Outlook } from '@/lib/core/forecast/leagueOutlook'

function percent(value: number) {
  if (value > 0 && value < 0.01) return '<1%'
  if (value > 0.99 && value < 1) return '>99%'
  return Math.round(value * 100) + '%'
}

export function PlayoffOutlook({ leagueId }: { leagueId: string }) {
  const { language } = useOptionalLanguage()
  const es = language === 'es'
  const [snapshot, setSnapshot] = useState<{ leagueId: string; outlook: Outlook } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    setSnapshot(null)
    fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/playoff-outlook-v1', {
      signal: controller.signal, cache: 'no-store',
    }).then(async response => {
      if (!response.ok) return
      const payload = await response.json()
      if (!controller.signal.aborted && payload?.version === 1 && payload.outlook) {
        setSnapshot({ leagueId, outlook: payload.outlook })
      }
    }).catch(() => { /* Optional insight. A failed request must never display zero odds. */ })
    return () => controller.abort()
  }, [leagueId])
  if (!snapshot || snapshot.leagueId !== leagueId) return null
  const o = snapshot.outlook
  const record = [o.wins, o.losses, ...(o.ties ? [o.ties] : [])].join('–')
  const metrics = [
    [es ? 'Clasificar' : 'Make playoffs', o.playoffOdds],
    [es ? 'Ganar el título' : 'Win title', o.titleOdds],
  ] as const
  return (
    <section className="af-card af-lh-panel" aria-label={es ? 'Probabilidades de playoffs' : 'Playoff odds'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{es ? 'Probabilidades de playoffs' : 'Playoff odds'}</h3>
        <span className="text-xs opacity-80">{es ? 'Confianza limitada' : 'Limited confidence'}</span>
      </div>
      <div className="my-3 grid grid-cols-2 gap-4">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <strong className="af-num block text-3xl">{percent(value)}</strong>
            <span className="text-sm">{label}</span>
            <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-current/10">
              <div className="h-full rounded-full bg-current" style={{ width: value * 100 + '%' }} />
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs opacity-80">
        {es ? `Hasta la semana ${o.through}` : `Through Week ${o.through}`}
        {o.inProgress && (es ? ' · Sin marcadores en vivo' : ' · Excludes live scores')}
      </p>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer py-2 font-semibold">{es ? '¿Por qué?' : 'Why these odds?'}</summary>
        <p>{es
          ? `Tu equipo va ${record} y promedia ${o.mean.toFixed(1)} puntos en ${o.played} semanas. Clasifican ${o.spots} de ${o.teams} equipos.`
          : `Your team is ${record} and averaged ${o.mean.toFixed(1)} points over ${o.played} weeks. ${o.spots} of ${o.teams} teams qualify.`}</p>
        <p className="mt-2">{es
          ? `Simulamos 10.000 veces las ${o.remaining} semanas restantes y los playoffs según el calendario y la variación de puntos de cada equipo. No incluimos lesiones ni cambios de alineación.`
          : `We simulated the remaining ${o.remaining} regular-season weeks and playoffs 10,000 times using your schedule and how much each team's scores varied. Injuries and lineup changes are excluded.`}</p>
        {o.median && <p>{es ? 'Incluye el partido contra la mediana.' : 'Includes the weekly game against the league median.'}</p>}
      </details>
    </section>
  )
}
