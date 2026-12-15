'use client'

import { useState } from 'react'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { readScoringPreview } from '@/lib/core-app/commissioner/readScoringPreview'
import { ScoringReceipts } from './ScoringReceipts'
import { ScoringDecision } from './ScoringDecision'
import styles from './ScoringPreview.module.css'

type Preview = NonNullable<Awaited<ReturnType<typeof readScoringPreview>>>

const messages = defineMessages({
  en: {
    locale: 'en-US', title: 'Compare scoring rules',
    body: 'Games use different points than league setup. Try sample counts to see the difference for these rules alone.',
    rule: 'Category', active: 'Games', setup: 'Setup', count: 'Count', unit: 'Points per unit',
    entry: (name: string) => `Example count for ${name}`,
    error: 'Enter a whole number from 0 to 999 for each category.',
    total: 'Example points', delta: 'Change', reset: 'Reset example',
    weeks: (year: number, from: number, through: number) =>
      from === through ? `Example for week ${from} of ${year}.` : `Example for weeks ${from}–${through} of ${year}.`,
    noDates: 'No upcoming weeks confirmed.',
    note: 'This preview cannot change rules, scores or lineups.',
  },
  es: {
    locale: 'es-ES', title: 'Comparar reglas de puntuación',
    body: 'Los puntos de los partidos difieren de la configuración de la liga. Prueba otras cantidades para ver el efecto solo de estas reglas.',
    rule: 'Categoría', active: 'Partidos', setup: 'Ajustes', count: 'Cant.', unit: 'Puntos por unidad',
    entry: name => `Cantidad de ejemplo para ${name}`,
    error: 'Ingresa un número entero entre 0 y 999 para cada categoría.',
    total: 'Puntos de ejemplo', delta: 'Cambio', reset: 'Restablecer ejemplo',
    weeks: (year, from, through) => from === through
      ? `Ejemplo para la semana ${from} de ${year}.` : `Ejemplo para las semanas ${from}–${through} de ${year}.`,
    noDates: 'No hay próximas semanas confirmadas.',
    note: 'Esta vista previa no cambia las reglas, los resultados ni las alineaciones.',
  },
})

function sample({ field }: Preview['rows'][number]) {
  if (field === 'ppr') return '4'
  if (field === 'passingYards') return '250'
  if (field === 'receivingYards' || field === 'rushingYards') return '50'
  return '1'
}

export function ScoringPreview({ preview, language }: { preview: Preview; language?: string }) {
  const m = messagesFor(messages, language)
  const { rows, window, season } = preview
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const number = new Intl.NumberFormat(m.locale, { maximumFractionDigits: 10 })
  const value = (row: Preview['rows'][number]) => inputs[row.field] ?? sample(row)
  const valid = (v: string) => /^\d{1,3}$/.test(v)
  const sum = (key: 'stored' | 'effective') => rows.reduce((n, row) => n + Number(value(row)) * row[key], 0)
  const active = sum('effective')
  const setup = sum('stored')
  const delta = Number((setup - active).toFixed(10))
  const ready = rows.every(row => valid(value(row))) && [active, setup, delta].every(Number.isFinite)

  const history = <ScoringReceipts preview={preview} language={language} />
  if (!rows.length) return <div className={styles.review}>{history}</div>
  return (
    <details className={styles.review} id="scoring-review">
      <summary>{m.title}</summary>
      <p>{m.body}</p>
      <table>
        <caption>{m.unit}</caption>
        <thead><tr><th scope="col">{m.rule}</th><th scope="col">{m.active}</th><th scope="col">{m.setup}</th><th scope="col">{m.count}</th></tr></thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.field}>
              <th scope="row">{row.label}</th>
              <td>{number.format(row.effective)}</td>
              <td>{number.format(row.stored)}</td>
              <td>
                <input aria-label={m.entry(row.label)} inputMode="numeric" value={value(row)}
                  aria-invalid={!valid(value(row))}
                  onChange={e => setInputs({ ...inputs, [row.field]: e.target.value })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-live="polite" aria-atomic="true">
        {ready ? (
          <div className={styles.example}>
            <strong>{m.total}</strong>
            <span>{m.active} <b>{number.format(active)}</b></span>
            <span>{m.setup} <b>{number.format(setup)}</b></span>
            <span>{m.delta} <b>{delta > 0 ? '+' : ''}{number.format(delta || 0)}</b></span>
          </div>
        ) : <p role="alert">{m.error}</p>}
      </div>
      <div className={styles.footer}>
        <p>{window ? m.weeks(season, window.from, window.through) : m.noDates} {m.note}</p>
        <button type="button" onClick={() => setInputs({})}>{m.reset}</button>
      </div>
      <ScoringDecision key={preview.version} preview={preview} language={language} />
      {history}
    </details>
  )
}
