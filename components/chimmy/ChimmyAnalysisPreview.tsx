'use client'

import { isInIosAppWithoutIapClient } from '@/lib/platform/iosApp'
import type { DeepAnalysisPreview } from '@/lib/chimmy/deepAnalysisPreview'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { chimmyPreviewMessages } from '@/lib/core-app/messages/chimmyInlineCards'
import { messagesFor, translateKnown } from '@/lib/i18n/messages'
import styles from './ChimmyAnalysisPreview.module.css'

export function ChimmyAnalysisPreview({ preview, onUnlock, onRefresh, busy = false }: {
  preview: DeepAnalysisPreview
  onUnlock?: () => void
  onRefresh?: () => void
  busy?: boolean
}) {
  const { language } = useOptionalLanguage()
  const m = messagesFor(chimmyPreviewMessages, language)
  // The section names and the notice arrive from the server in English.
  const known = (english: string) => translateKnown(chimmyPreviewMessages, english, language)
  const included = preview.access === 'daily_answer'
  return <section className={styles.card} aria-label={m.label} data-testid="chimmy-analysis-preview">
    <span className={styles.label}>{m.free}</span>
    <p className={styles.summary}>{preview.summary}</p>
    <h3 className={styles.title}>{m.deeper}</h3>
    <ul className={styles.sections}>{preview.sections.map(section => <li key={section.title}>
      <strong>{known(section.title)}</strong><span>{known(section.description)}</span>
      <div className={styles.placeholder} aria-hidden="true"><i /><i /><i /></div>
    </li>)}</ul>
    {preview.notice ? <p className={styles.notice} role="status">{known(preview.notice)}</p> : null}
    <p className={styles.price}>{included
      ? m.included(preview.dailyRemaining ?? 0)
      : m.extra(preview.tokenCost, preview.currentBalance)}</p>
    <p className={styles.note}>{m.noneSpent}</p>
    {onUnlock ? <button className={styles.unlock} type="button" disabled={busy || !preview.canUnlock} onClick={onUnlock}>
      {busy ? m.opening : included ? m.useOne : m.unlock(preview.tokenCost)}
    </button> : onRefresh ? <button className={styles.unlock} type="button" disabled={busy} onClick={onRefresh}>{m.refreshPrice}</button>
      : <p className={styles.note}>{m.askAgain}</p>}
    {!preview.canUnlock ? <p className={styles.note}>{m.keep} {preview.resetsAt ? `${m.refill} ` : ''}
      {!isInIosAppWithoutIapClient() ? <a href="/tokens">{m.tokenOptions}</a> : null}</p> : null}
  </section>
}
