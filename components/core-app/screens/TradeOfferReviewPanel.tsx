'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { DraftCounterEdit } from '@/lib/league-trade-engine/draftCounterEdit'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { useMessages } from '@/components/i18n/useMessages'
import type { TradeOfferReview } from '@/lib/league-trade-engine/tradeOfferReview'
import { tradeOfferReviewMessages } from './tradeOfferReviewMessages'
import styles from './TradeOfferReviewPanel.module.css'

type Props = {
  onApply?: (edit: DraftCounterEdit) => boolean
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

export function TradeOfferReviewPanel({ leagueId, proposerRosterId, receiverRosterId, partnerName, parentTradeId, assets, onApply }: Props) {
  const [applied, setApplied] = useState<string | null>(null)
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
  const scope = JSON.stringify([leagueId, proposerRosterId, receiverRosterId, parentTradeId])
  function apply(edit: DraftCounterEdit) {
    if (!onApply?.(edit)) return false
    setApplied(scope)
    return true
  }
  return <Review key={leagueId + body} leagueId={leagueId} body={body} partnerName={partnerName}
    onApply={onApply ? apply : undefined} recheck={applied === scope} clearRecheck={setApplied} />
}

const issues = ['access', 'eligibility', 'protection', 'counter', 'assets', 'budget', 'deadline', 'roster', 'busy', 'unavailable'] as const
type Issue = typeof issues[number]

function Review({ leagueId, body, partnerName, onApply, recheck, clearRecheck }: Pick<Props, 'leagueId' | 'partnerName' | 'onApply'> & {
  body: string; recheck: boolean; clearRecheck: (value: null) => void
}) {
  const m = useMessages(tradeOfferReviewMessages)
  const request = useRef<AbortController | null>(null)
  const [result, setResult] = useState<TradeOfferReview | Issue | 'loading' | null>(null)
  const [edited] = useState(recheck)
  const [stale, setStale] = useState(false)
  const check = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setStale(false)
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
  }, [leagueId, body])

  // A successful edit remounts this keyed review. Only the new draft gets a read-only refresh.
  useEffect(() => {
    if (edited) {
      clearRecheck(null)
      void check()
    }
    return () => request.current?.abort()
  }, [edited, check, clearRecheck])

  const review = result && typeof result === 'object' ? result : null
  return (
    <section className={styles.review} aria-label={m.check}>
      <button type="button" disabled={result === 'loading'} onClick={() => void check()}>
        {result === 'loading' ? m.loading : result ? m.refresh : m.check}
      </button>
      <div aria-live="polite">
        {edited && <p role="status">{m.appliedEdit}</p>}
        {stale && <p className={styles.warning}>{m.staleEdit}</p>}
        {!result && <p>{m.intro}</p>}
        {typeof result === 'string' && result !== 'loading' && <p className={styles.warning}>{m[result]}</p>}
        {review && <>
          <p>{m.checked} {new Date(review.checked).toLocaleTimeString(getAppIntlLocale(), { hour: 'numeric', minute: '2-digit' })} · {m.note}</p>
          {review.held && <p className={styles.warning}>{m.held}</p>}
          {review.deadlinePassed && <p className={styles.warning}>{m.passed}</p>}
          <div className={styles.teams}>
            {review.teams.map(({ size, cap, focus }, i) => {
              const points = review.lineups.points?.[i]
              const value = review.values
              return (
                <div key={i}>
                  <strong>{i === 0 ? m.mine : partnerName || m.partner}</strong>
                  {focus ? <p>{m.record} · {focus.wins}–{focus.losses}–{focus.ties}<br />{m[focus.focus]}</p>
                    : <p>{m.noFocus}</p>}
                  <p>{m.size} · {size.before ?? '—'} → {size.after ?? '—'}<br />{m.limit} · {size.limit ?? '—'}</p>
                  {!!size.drops && <p className={styles.warning}>{i === 0 ? m.send(size.drops) : m.accept(size.drops)}</p>}
                  {cap && <p>{m.cap} · {cap.year}<br />{cap.spaceBefore} → {cap.spaceAfter}</p>}
                  {cap?.violation && <p className={styles.warning}>{m[cap.violation]} · {cap.violationYear}</p>}
                  {points && review.lineups.reason === null && <p>
                    {m.starters} · {review.lineups.season} · {m.weekLabel(review.lineups.week)}<br />
                    {points.before.toFixed(1)} → {points.after.toFixed(1)} ({points.delta > 0 ? '+' : ''}{points.delta.toFixed(1)})
                  </p>}
                  {!!points?.covered?.length && <p>{m.covered} · {points.covered.join(', ')}</p>}
                  {!!points?.uncovered?.length && <p className={styles.warning}>{m.uncovered} · {points.uncovered.join(', ')}</p>}
                  {value && <p>{m.value}<br />{i === 0 ? value.give : value.get} → {i === 0 ? value.get : value.give}</p>}
                </div>
              )
            })}
          </div>
          {review.capIssue && <p className={styles.warning}>{review.capIssue === 'contracts' ? m.contracts : m.capUnknown}</p>}
          {review.lineups.reason && <p>{m[review.lineups.reason]}</p>}
          {!review.values && <p>{review.terms ? m.terms : m.unpriced}</p>}
          {review.guidance && <Guidance review={review} partner={partnerName || m.partner}
            onApply={onApply && !stale ? edit => { if (!onApply(edit)) setStale(true) } : undefined} />}
        </>}
      </div>
    </section>
  )
}


function Guidance({ review, partner, onApply }: { review: TradeOfferReview; partner: string; onApply?: (edit: DraftCounterEdit) => void }) {
  const m = useMessages(tradeOfferReviewMessages)
  const { values, guidance: { counter, status, picks } } = review
  const num = (n: number) => n.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 1 })
  const delta = (n: number) => n.toLocaleString(getAppIntlLocale(), { maximumFractionDigits: 1, signDisplay: 'exceptZero' })
  const reason = {
    search: m.noCounter, rules: m.rulesStop, terms: m.priceStop, unpriced: m.priceStop,
    lineups: m.noLineup, picks: m.pickStop, even: null,
  }[status]
  return (
    <>
      {picks.length > 0 && <div className={styles.analysis}>
        <strong>{m.pickTitle}</strong>
        {picks.map(({ index, sent, year, round, overall, terms, range, value }) => (
          <div key={index} className={styles.pick}>
            <b>{sent ? m.sentPick : m.receivedPick} · {year ?? '—'} · {m.round} {round ?? '—'}</b>
            {overall != null && <p>{m.selection} · {overall}</p>}
            {terms?.kind === 'protected' && <p>{terms.action === 'stays' ? m.stays(terms.top) : m.rolls(terms.top)}</p>}
            {terms?.kind === 'conditional' && <p>
              {terms.event === 'makes_playoffs' ? m.makes : m.misses},{' '}
              {terms.action === 'does_not_convey' ? m.noPick : m.becomes + ' ' + terms.round}. {m.otherwise}
            </p>}
            {value != null && <p>{m.estimate} · {num(value)}</p>}
            {range ? <p>{m.tiers} · {num(range.early)} / {num(range.mid)} / {num(range.late)}</p>
              : !terms && !overall && <p>{m.uncertain}</p>}
          </div>
        ))}
        {picks.some(p => p.range) && <p>{m.scenarios}</p>}
      </div>}
      <div className={styles.analysis}>
        <strong>{m.balanceTitle}</strong>
        {values && <p>{review.guidance.even ? m.equal : m.leans + ' · ' + (values.get > values.give ? m.mine : partner)}</p>}
        {review.lineups.points?.some(p => p.delta < 0) && <p className={styles.warning}>{m.depthCost}</p>}
        {reason && !counter && <p>{reason}</p>}
      </div>
      {counter && values && <div className={styles.suggestion}>
        <strong>{m.counterTitle}</strong>
        <p>{counter.from === 0 ? m.yourSide : m.theirSide}</p>
        <b>{counter.add && counter.remove
          ? [m.replace, counter.remove, m.withPlayer, counter.add].join(' ')
          : counter.add ? m.add + ' ' + counter.add : m.remove + ' ' + counter.remove}</b>
        <p>{m.gap} · {num(Math.abs(values.give - values.get))} → {num(Math.abs(counter.give - counter.get))}</p>
        <p>{m.afterEdit} · {num(counter.give)} → {num(counter.get)}</p>
        <p>{m.gains}<br />{m.mine} {delta(counter.gains[0])} · {partner} {delta(counter.gains[1])}</p>
        {onApply && counter.edit && counter.edit.from === counter.from
          ? <button type="button" className={styles.apply} onClick={() => onApply(counter.edit)}>{m.applyEdit}</button>
          : <p>{m.manual}</p>}
      </div>}
    </>
  )
}
