'use client'

import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import type { ReviewCheck } from '@/lib/decision-os/trade/tradeReview'

const messages = defineMessages({
  en: {
    title: 'Fairness and risk', historical: 'Recorded value gap', current: 'Current value gap',
    toward: 'favors', level: 'Even league value', noValue: 'Value gap unavailable',
    lineup: 'Projected change in starter points', unknown: 'Unavailable',
    counts: (raised: number, clear: number, missing: number) => `${raised} flagged · ${clear} clear · ${missing} not checked`,
    partial: 'Verify the missing evidence before relying on this review.',
    check: 'Ask both managers', caution: 'A flag alone does not establish misconduct.',
    heavily_lopsided: 'What does each side gain that could explain the difference in league value?',
    tanking_signal: 'Which players will replace the starters leaving this week?',
    rebuild_signal: 'How does the return support a rebuild under this league’s rules?',
    repeat_partners: 'Were the deals independent, and what did each team receive across them?',
    inactive_manager: 'Did each manager personally review the latest terms?',
    eliminated_team_dumping: 'What benefit does the eliminated team retain under these rules?',
    deadline_rush: 'When did negotiations start, and what changed near the deadline?',
    class_gap: 'Does each manager understand the assets and their long-term value?',
    picks: 'Verify the draft year, slot, protections and conditions before relying on any pick value.',
  },
  es: {
    title: 'Equilibrio y riesgos', historical: 'Diferencia de valor registrada', current: 'Diferencia de valor actual',
    toward: 'favorece a', level: 'Valor de liga equilibrado', noValue: 'Diferencia de valor no disponible',
    lineup: 'Cambio proyectado en puntos de titulares', unknown: 'No disponible',
    counts: (raised: number, clear: number, missing: number) => `${raised} alertas · ${clear} sin alertas · ${missing} sin verificar`,
    partial: 'Verifica los datos faltantes antes de basarte en esta revisión.',
    check: 'Pregunta a ambos mánagers', caution: 'Una alerta por sí sola no demuestra una infracción.',
    heavily_lopsided: '¿Qué gana cada parte que podría explicar la diferencia de valor en esta liga?',
    tanking_signal: '¿Quién reemplazará a los titulares que salen esta semana?',
    rebuild_signal: '¿Cómo favorece lo recibido a la reconstrucción según las reglas de la liga?',
    repeat_partners: '¿Fueron acuerdos independientes y qué recibió cada equipo en total?',
    inactive_manager: '¿Revisó cada mánager personalmente las condiciones más recientes?',
    eliminated_team_dumping: '¿Qué beneficio mantiene el equipo eliminado según estas reglas?',
    deadline_rush: '¿Cuándo empezó la negociación y qué cambió cerca del plazo?',
    class_gap: '¿Entienden ambos mánagers los activos y su valor a largo plazo?',
    picks: 'Verifica el año, el puesto, las protecciones y las condiciones antes de usar el valor de una selección.',
  },
})

export type ReviewSummary = {
  gap: number | null
  historical: boolean
  lineup: (number | null)[] | null
  hasPicks: boolean
}

const priority = { high: 3, medium: 2, low: 1 }

export function TradeReviewSummary({ summary, sides, checks }: {
  summary?: ReviewSummary
  sides: [string, string]
  checks: ReviewCheck[]
}) {
  const m = useMessages(messages)
  const raised = checks.filter(c => c.status === 'raised').sort((a, b) => priority[b.severity] - priority[a.severity])
  const missing = checks.filter(c => c.status === 'not_computed').length
  const gap = summary?.gap
  const format = (n: number, signed = false) => n.toLocaleString(getAppIntlLocale(), {
    maximumFractionDigits: 2, signDisplay: signed ? 'exceptZero' : 'auto',
  })
  return (
    <section data-testid="trade-review-summary" className="space-y-2 rounded-lg border border-indigo-300/30 p-3 text-sm text-white/90">
      <h4 className="font-semibold">{m.title}</h4>
      <p>{m.counts(raised.length, checks.length - raised.length - missing, missing)}</p>
      <p>{gap == null || !Number.isFinite(gap) ? m.noValue : gap === 0 ? m.level : <>
        {summary?.historical ? m.historical : m.current} · {format(Math.abs(gap))}% · {m.toward} {sides[gap > 0 ? 0 : 1]}
      </>}</p>
      {summary?.lineup && <div>
        <p>{m.lineup}</p>
        {sides.map((side, i) => {
          const change = summary.lineup?.[i]
          return <p key={i}>{side} · {change != null && Number.isFinite(change) ? format(change, true) : m.unknown}</p>
        })}
      </div>}
      {summary?.hasPicks && <p>{m.picks}</p>}
      {(missing > 0 || !checks.length || gap == null) && <p className="text-amber-200">{m.partial}</p>}
      {!!raised.length && <>
        <p className="font-semibold">{m.check}</p>
        <ul className="list-disc space-y-1 ps-4">
          {raised.slice(0, 2).map(c => <li key={c.code}>{m[c.code]}</li>)}
        </ul>
        <p>{m.caution}</p>
      </>}
    </section>
  )
}
