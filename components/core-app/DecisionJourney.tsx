'use client'

import { openTarget } from './LeagueJump'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { journeyMessages } from '@/lib/core-app/messages/coreJourney'
import { buildReviews, reviewHref, reviewKey, VERIFIED_SWAP, type Review } from '@/lib/core-app/coreJourney'
import { ScopeResetLink } from './ScopeSwitcher'
import { COMMS_OPEN_EVENT } from './comms/commsEvents'

type Props = {
  viewer: string
  active: string
  selected?: string | null
  leagues: { id: string; name: string }[]
  lineup?: string[] | null
  offers?: string[]
  review?: string | null
  native?: boolean
  source?: { href: string; platformLabel: string } | null
}

type Batch = { leagueId?: string; started: number; keys: string[]; reviewed: string[] }
const lifetime = 30 * 60_000

/** A review is local to one tab. Store identifiers only, never a provider result or a completion claim. */
function readBatch(key: string): Batch | null {
  try {
    const b = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    return b && Number.isFinite(b.started) && Date.now() - b.started < lifetime &&
      [b.keys, b.reviewed].every(a => Array.isArray(a) && a.every(k => typeof k === 'string')) ? b : null
  } catch { return null }
}

export function DecisionJourney({ viewer, active, selected, leagues, lineup, offers, review, native, source }: Props) {
  const panel = useRef<HTMLElement>(null)
  const restoreFocus = useRef(false)
  useEffect(() => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    panel.current?.querySelector<HTMLElement>('.af-review-go')?.focus()
  })
  const m = useMessages(journeyMessages)
  const storage = 'af-review-v1:' + viewer
  const [batch, setBatch] = useState<Batch | null>(null)
  const [verified, setVerified] = useState(false)
  useEffect(() => {
    setBatch(readBatch(storage))
  }, [storage])
  const started = batch?.started
  useEffect(() => {
    if (!started) return
    const timer = window.setTimeout(() => setBatch(null), Math.max(0, started + lifetime - Date.now()))
    return () => window.clearTimeout(timer)
  }, [started])

  const kind = active === 'my-team' ? 'lineup' : active === 'trades' ? 'offer' : null
  const here = leagues.find(l => l.id === selected)
  useEffect(() => {
    if (kind !== 'lineup' || !native) return
    function onSwap(e: Event) {
      if ((e as CustomEvent).detail?.leagueId === selected) setVerified(true)
    }
    window.addEventListener(VERIFIED_SWAP, onSwap)
    return () => window.removeEventListener(VERIFIED_SWAP, onSwap)
  }, [kind, native, selected])

  function save(next: Batch) {
    setBatch(next)
    try { sessionStorage.setItem(storage, JSON.stringify(next)) } catch { /* Keep this page usable in private mode. */ }
  }

  const live = buildReviews(leagues, lineup, offers)
  const current: Review | null = here && kind ? { leagueId: here.id, name: here.name, kind } : null
  const key = current && reviewKey(current)
  const requested = current && review === current.kind
  const currentLive = live.some(t => reviewKey(t) === key)
  // Only inside a review the reader started (its links carry `review=`), or to confirm a swap they just made.
  // Opening My team or Trades used to draw this panel above the page whenever the league had an alert.
  const activeReview = current && (verified || (requested && key && (currentLive || batch?.keys.includes(key))))
  const startScreen = active === 'home' || active === 'week'
  if (!startScreen && !activeReview) return null
  // Follow the selection the user started from, even after the URL switches to one league.
  const following = requested && key && batch?.keys.includes(key)
  const choices = following ? live.filter(t => batch?.keys.includes(reviewKey(t))) :
    selected && startScreen ? live.filter(t => t.leagueId === selected) : live
  const fresh = (): Batch => ({ leagueId: startScreen ? here?.id : following ? batch?.leagueId : undefined, started: Date.now(), keys: choices.map(reviewKey), reviewed: [] })
  const available = new Set(leagues.map(l => l.id))
  const done = new Set((batch?.reviewed ?? []).filter(k => {
    try { return available.has(JSON.parse(k)[0]) } catch { return false }
  }))
  function begin(task: Review) {
    const next = fresh()
    if (batch) {
      next.started = batch.started
      next.reviewed = Array.from(done).filter(k => k !== reviewKey(task))
    }
    save(next)
  }
  const remaining = choices.filter(t => !done.has(reviewKey(t)))

  if (!activeReview || !current || !key) {
    if (!choices.length) {
      if (!here || active !== 'home') return null
      return (
        <section className="af-review" aria-label={m.myTeam}>
          <div className="af-review-row">
            <div>
              <span className="af-review-progress">{here.name}</span>
              <strong>{Array.isArray(lineup) && Array.isArray(offers) ? m.quiet : m.unknown}</strong>
              <p>{m.checkTeam}</p>
            </div>
            <Link className="af-review-go" prefetch={false} href={'/core/my-team?league=' + encodeURIComponent(here.id)}>{m.roster} →</Link>
          </div>
        </section>
      )
    }
    const reviewed = choices.length - remaining.length
    const first = remaining[0] ?? choices[0]
    return (
      <section className="af-review" aria-label={m.choose}>
        <div className="af-review-row">
          <div>{here && <span className="af-review-progress">{m.progress(reviewed, choices.length)}</span>}
            <strong>{remaining.length ? m.remaining(remaining.length) : m.reviewed}</strong>
            <p>{remaining.length ? m[first.kind] + ' · ' + first.name : Array.isArray(lineup) && Array.isArray(offers) ? m.done : m.partial}</p></div>
          <Link className="af-review-go" href={reviewHref(first)} prefetch={false}
            onClick={() => remaining.length ? begin(first) : save(fresh())}>
            {remaining.length ? m.start : m.reviewAgain} →
          </Link>
        </div>
        {choices.length > 1 && <details>
          <summary>{m.choose}</summary>
          {choices.map(task => <Link key={reviewKey(task)} href={reviewHref(task)} prefetch={false}
            onClick={() => begin(task)}>
            {done.has(reviewKey(task)) && '✓ '}{m[task.kind]} · {task.name}
          </Link>)}
        </details>}
      </section>
    )
  }

  function showDecision() {
    const target = document.getElementById(kind === 'offer' ? 'af-review-offers' : 'af-mt-starters')
      ?? document.getElementById('af-review-screen')
    if (target) openTarget(target)
  }

  // A league review may follow a wider session. Count only items in this run.
  const scopedRun = following && batch?.leagueId === current.leagueId
  const checked = done.has(key)
  const next = remaining.find(t => reviewKey(t) !== key)
  const keys = Array.from(new Set([...choices.map(reviewKey), key, ...Array.from(done).filter(k => !following || batch?.keys.includes(k))]))
  const completeData = Array.isArray(lineup) && Array.isArray(offers)
  function toggle() {
    if (!key) return
    restoreFocus.current = true
    if (done.has(key)) done.delete(key)
    else done.add(key)
    save({ leagueId: following ? batch?.leagueId : undefined, started: batch?.started ?? Date.now(), keys: following && batch ? batch.keys : keys, reviewed: Array.from(done) })
  }
  return (
    <section ref={panel} className="af-review af-review-active" aria-label={m[current.kind]}>
      <div className="af-review-row">
        <div role="status">
          <span className="af-review-progress">{m.progress(keys.filter(k => done.has(k)).length, keys.length)}</span>
          <strong>{checked ? m.reviewed + ' · ' : ''}{current.name}</strong>
          {verified && <p>{m.confirmed}</p>}
          <p>{checked ? next ? m.nextUp + ' · ' + m[next.kind] + ' · ' + next.name : completeData ? m.done : m.partial : native ? m.native : m.pending}</p>
        </div>
        {checked ? next ?
          <Link className="af-review-go" href={reviewHref(next)} prefetch={false} onClick={() => begin(next)}>{m.next} →</Link> :
          scopedRun ? <Link className="af-review-go" href={'/core?league=' + encodeURIComponent(current.leagueId)}>{m.backLeague} →</Link> :
          <ScopeResetLink className="af-review-go">{m.homeLink} →</ScopeResetLink>
          : <button type="button" className="af-review-go" onClick={showDecision}>{m[current.kind]} ↓</button>}
      </div>
      <div className="af-review-tools">
        {checked ? <button type="button" onClick={toggle}>{m.undo}</button> : <>
          <button type="button" onClick={toggle}>{m.finish}</button>
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy', prefill: m[current.kind] + ' · ' + current.name } }))}>Chimmy</button>
          {!native && kind === 'lineup' && source && <a href={source.href} target="_blank" rel="noopener noreferrer">{m.handoff(source.platformLabel)} ↗</a>}
          {!native && <Link href={'/core/sync?league=' + encodeURIComponent(current.leagueId)}>{m.sync}</Link>}
        </>}
      </div>
    </section>
  )
}
