'use client'

import type { OffseasonPick, OffseasonReview } from '@/lib/decision-os/trade/offseasonReview'
import { useTradeVisualCopy } from './useTradeVisualCopy'
import styles from './TradeVisuals.module.css'

const pickStatus: Record<OffseasonPick['status'], string> = {
  drafted: 'Drafted player',
  future: 'Draft outcome pending',
  rerouted: 'Traded away before the draft',
  unavailable: 'Draft result unavailable',
}

export function OffseasonTradeReview({ current, history }: {
  current: OffseasonReview | null
  history: OffseasonReview[]
}) {
  const { copy, locale } = useTradeVisualCopy({ current, history })
  const latest = current ?? history[0]
  if (!latest) return null
  return <section className={styles.panel} aria-label={copy('Offseason trade reviews')}>
    <h4>{copy('Offseason trade reviews')}</h4>
    {history.length > 0 ? <div className={styles.table}><table>
      <thead><tr><th>{copy('After season')}</th><th>{copy('Reviewed on')}</th><th>{copy('Your grade')}</th><th>{copy('Other side')}</th></tr></thead>
      <tbody>{history.map(({ season, capturedAt, value, reason }) => <tr key={season}>
        <th scope="row">{season}</th><td>{new Date(capturedAt).toLocaleDateString(locale)}</td>
        <td title={value?.basis ?? undefined}>{value?.letter ?? copy(reason ?? 'Unavailable')}</td>
        <td>{value?.partnerLetter ?? '—'}</td>
      </tr>)}</tbody>
    </table></div> : <p>{copy('No offseason checkpoint has been captured for this trade yet.')}</p>}
    {latest.picks.length > 0 && <div className={styles.table}><table>
      <thead><tr><th>{copy('Side')}</th><th>{copy('Original pick')}</th><th>{copy('Latest recorded outcome')}</th><th>{copy('League value')}</th></tr></thead>
      <tbody>{latest.picks.map((pick, index) => <tr key={`${pick.side}-${index}`}>
        <td>{copy(pick.side === 'get' ? 'Received' : 'Sent')}</td>
        <th scope="row">{pick.label}</th><td>{pick.player ?? copy(pickStatus[pick.status])}</td>
        <td>{pick.value == null ? '—' : pick.value.toLocaleString(locale, { maximumFractionDigits: 1 })}</td>
      </tr>)}</tbody>
    </table></div>}
    <p>{copy('These grades use the values available on each review date. Young players and unused picks can keep changing the result.')}</p>
  </section>
}
