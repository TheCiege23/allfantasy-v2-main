import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { readScoringPreview } from '@/lib/core-app/commissioner/readScoringPreview'
import styles from './ScoringPreview.module.css'

type Preview = NonNullable<Awaited<ReturnType<typeof readScoringPreview>>>

const messages = defineMessages({
  en: {
    locale: 'en-US', title: 'Recent scoring receipts', actor: 'Former commissioner',
    keep: 'Game rules kept', defer: 'Decision deferred', propose: 'Proposal recorded', cancel: 'Proposal cancelled',
    scope: (season: number, teams: number) => `${season} season · ${teams} teams`,
    range: (week: number, through: number) => week === through ? `Week ${week}` : `Weeks ${week}–${through}`,
    start: 'Proposed start', category: 'Category', game: 'Games', setup: 'Setup',
    note: 'Recorded values only. These decisions did not change scores.',
    original: 'Original proposal', receipt: 'Receipt', inactive: 'No longer pending',
  },
  es: {
    locale: 'es-ES', title: 'Comprobantes de puntuación recientes', actor: 'Comisionado anterior',
    keep: 'Reglas de juego conservadas', defer: 'Decisión aplazada', propose: 'Propuesta registrada', cancel: 'Propuesta cancelada',
    scope: (season, teams) => `Temporada ${season} · ${teams} equipos`,
    range: (week, through) => week === through ? `Semana ${week}` : `Semanas ${week}–${through}`,
    start: 'Inicio propuesto', category: 'Categoría', game: 'Partidos', setup: 'Ajustes',
    note: 'Valores registrados. Estas decisiones no cambiaron la puntuación.',
    original: 'Propuesta original', receipt: 'Comprobante', inactive: 'Ya no está pendiente',
  },
})

export function ScoringReceipts({ preview, language }: { preview: Preview; language?: string }) {
  const m = messagesFor(messages, language)
  if (!preview.receipts.length) return null
  const number = new Intl.NumberFormat(m.locale, { maximumFractionDigits: 10 })
  const stamp = new Intl.DateTimeFormat(m.locale, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York',
  })
  const time = (iso: string) => <time dateTime={iso}>{stamp.format(new Date(iso))} ET</time>
  return (
    <details className={styles.receipts}>
      <summary>{m.title} ({preview.receipts.length})</summary>
      <p>{m.note}</p>
      {preview.receipts.map((item, index) => (
        <article className={styles.receipt} key={item.id}>
          <strong>{m[item.choice]}</strong>
          {item.choice === 'propose' && (index > 0 || preview.choice !== 'propose') && <span> · {m.inactive}</span>}
          <p>{item.actor ?? m.actor} · {time(item.at)}</p>
          <p>{m.scope(item.season, item.teamCount)}
            {item.week && item.through && <> · {m.range(item.week, item.through)}</>}
          </p>
          {item.kickoff && <p>{m.start} · {time(item.kickoff)}</p>}
          <table aria-label={m[item.choice]}>
            <thead><tr><th scope="col">{m.category}</th><th scope="col">{m.game}</th><th scope="col">{m.setup}</th></tr></thead>
            <tbody>{item.rows.map(row => (
              <tr key={row.field}>
                <th scope="row">{row.label}</th>
                <td>{number.format(row.effective)}</td>
                <td>{number.format(row.stored)}</td>
              </tr>
            ))}</tbody>
          </table>
          <small>{m.receipt} #{item.id.slice(-10)}
            {item.proposalId && <> · {m.original} #{item.proposalId.slice(-10)}</>}
          </small>
        </article>
      ))}
    </details>
  )
}
