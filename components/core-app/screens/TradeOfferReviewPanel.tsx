'use client'

import { useEffect, useRef, useState } from 'react'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { useMessages } from '@/components/i18n/useMessages'
import type { TradeOfferReview } from '@/lib/league-trade-engine/tradeOfferReview'
import { tradeOfferReviewMessages } from './tradeOfferReviewMessages'
import styles from './TradeOfferReviewPanel.module.css'

type Props = {
  leagueId: string
  proposerRosterId: string
  receiverRosterId: string
  partnerName?: string | null
  parentTradeId?: string | null
  assets: readonly {
    itemType: string
    itemReference?: string | null
    fromRosterId: string
    toRosterId: string
    faabAmount?: number | null
    metadata?: unknown
  }[]
}

export function TradeOfferReviewPanel({ leagueId, proposerRosterId, receiverRosterId, partnerName, parentTradeId, assets }: Props) {
  if (!assets.length) return null
  const body = JSON.stringify({ proposerRosterId, receiverRosterId, parentTradeId,
    assets: assets.map(({ itemType, fromRosterId, toRosterId, itemReference, faabAmount, metadata }) => {
      const pickTerms = itemType.endsWith('_pick') && metadata && typeof metadata === 'object' && 'pickTerms' in metadata
        ? metadata.pickTerms : undefined
      return { itemType, fromRosterId, toRosterId,
        ...(itemType === 'faab' ? { faabAmount } : { itemReference }),
        ...(pickTerms != null ? { metadata: { pickTerms } } : {}),
      }
    }),
  })
  // Changing the deal discards the previous result, including any in-flight response.
  return <Review key={leagueId + body} leagueId={leagueId} body={body} partnerName={partnerName} />
}

const issues = ['access', 'eligibility', 'protection', 'counter', 'assets', 'budget', 'deadline', 'roster', 'busy', 'unavailable'] as const
type Issue = typeof issues[number]

function Review({ leagueId, body, partnerName }: Pick<Props, 'leagueId' | 'partnerName'> & { body: string }) {
  const m = useMessages(tradeOfferReviewMessages)
  const request = useRef<AbortController | null>(null)
  const [result, setResult] = useState<TradeOfferReview | Issue | 'loading' | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function check() {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setResult('loading')
    try {
      const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/trades/offer-review', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        cache: 'no-store', body, signal: controller.signal,
      })
      const data = await response.json()
      if (controller.signal.aborted) return
      if (response.ok && data?.issue === null && data.teams?.length === 2 && data.lineups) setResult(data)
      else setResult(issues.find(code => code === data?.issue) ?? 'unavailable')
    } catch {
      if (!controller.signal.aborted) setResult('unavailable')
    }
  }

  const review = result && typeof result === 'object' ? result : null
  return (
    <section className={styles.review} aria-label={m.check}>
      <button type="button" disabled={result === 'loading'} onClick={() => void check()}>
        {result === 'loading' ? m.loading : result ? m.refresh : m.check}
      </button>
      <div aria-live="polite">
        {!result && <p>{m.intro}</p>}
        {typeof result === 'string' && result !== 'loading' && <p className={styles.warning}>{m[result]}</p>}
        {review && <>
          <p>{m.checked} {new Date(review.checked).toLocaleTimeString(getAppIntlLocale(), { hour: 'numeric', minute: '2-digit' })} · {m.note}</p>
          {review.held && <p className={styles.warning}>{m.held}</p>}
          {review.deadlinePassed && <p className={styles.warning}>{m.passed}</p>}
          <div className={styles.teams}>
            {review.teams.map(({ size, cap }, i) => {
              const points = review.lineups.points?.[i]
              const value = review.values
              return (
                <div key={i}>
                  <strong>{i === 0 ? m.mine : partnerName || m.partner}</strong>
                  <p>{m.size} · {size.before ?? '—'} → {size.after ?? '—'}<br />{m.limit} · {size.limit ?? '—'}</p>
                  {!!size.drops && <p className={styles.warning}>{i === 0 ? m.send(size.drops) : m.accept(size.drops)}</p>}
                  {cap && <p>{m.cap} · {cap.year}<br />{cap.spaceBefore} → {cap.spaceAfter}</p>}
                  {cap?.violation && <p className={styles.warning}>{m[cap.violation]} · {cap.violationYear}</p>}
                  {points && review.lineups.reason === null && <p>
                    {m.starters} · {review.lineups.season} · {m.weekLabel(review.lineups.week)}<br />
                    {points.before.toFixed(1)} → {points.after.toFixed(1)} ({points.delta > 0 ? '+' : ''}{points.delta.toFixed(1)})
                  </p>}
                  {value && <p>{m.value}<br />{i === 0 ? value.give : value.get} → {i === 0 ? value.get : value.give}</p>}
                </div>
              )
            })}
          </div>
          {review.capIssue && <p className={styles.warning}>{review.capIssue === 'contracts' ? m.contracts : m.capUnknown}</p>}
          {review.lineups.reason && <p>{m[review.lineups.reason]}</p>}
          {!review.values && <p>{review.terms ? m.terms : m.unpriced}</p>}
        </>}
      </div>
    </section>
  )
}
