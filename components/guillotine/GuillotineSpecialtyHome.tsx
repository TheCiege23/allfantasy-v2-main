'use client'

/**
 * The chop moment and the "what do I need" block of a Guilly league's Chop page, in the specialty-league design
 * (design-refs/native-league-handoff/specialty-leagues/guillotine/GuillotineChop). Presentation only — every
 * number is the engine's, as served by /api/leagues/[leagueId]/guillotine/summary (`home`).
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ChopExplainerBlock } from '@/components/scenario-explainer/WhatDoINeed'
import Link from 'next/link'
import { RotateCcw } from 'lucide-react'
import { usePrefersReducedMotion } from '@/components/league/specialty/SpecialtyShell'
import type { GuillotineHomeExtras } from '@/lib/league-specialty/guillotineHome'
import { censorProfanity } from '@/lib/chat-core/censorProfanity'
import { guillyHead } from '@/lib/guillotine/guillyArt'
import { GuillyRig, GuillySceneBox } from './GuillyStage'
import { chopSeenKey, chopSeenWeek, rememberChopSeen } from './chopSeen'
import { useChopDrop } from './useChopDrop'
import { shareChopCard, type ChopShareResult } from './shareChopCard'
import { shareChopVideo, type ChopVideoShareResult } from './chopVideoRecorder'
import './guilly-moment.css'

export { chopSeenKey }

const fmt = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(1) : '—')

/**
 * What the Chop page draws under its list (components/guillotine/GuillotineHome.tsx): "what do I need to avoid
 * the chop" once there are scores to model, and the latest chop's moment. Both sit in the specialty shell, whose
 * tokens the chop moment reads.
 *
 * This file used to be the whole hub: a hero, a second chop line, a "your survival" card, a tiebreak card, a
 * feed and a phone-only copy of all of it. The Chop page is one list now (owner's decision, 2026-11-25), drawn by
 * GuillySurvivalBoard, so those are gone rather than kept beside it.
 */
export function GuillotineChopExtras({
  leagueId,
  home,
  lastWords,
  boardHasOdds,
  leagueName,
  sport,
  seenWeek,
}: {
  leagueId: string
  /** Whose ball the heads are (lib/guillotine/guillyArt.ts). */
  sport?: string | null
  /** A chop week the viewer has just watched somewhere else on the page (./ChoppedReveal.tsx). */
  seenWeek?: number | null
  home: GuillotineHomeExtras | null | undefined
  /** Shown on the chop video (./chopVideoRecorder.ts). */
  leagueName?: string | null
  /** The list above already shows this week's survival odds, so the block below must not show a second, different one. */
  boardHasOdds?: boolean
  /** Each chopped team's last words (lib/guillotine/lastWords.ts); the moment shows the latest chop's. */
  lastWords?: ReadonlyArray<{ rosterId: string; text: string }> | null
}) {
  return (
    <div className="gcm-extras" data-testid="guillotine-chop-extras">
      {/* What do I need to avoid the chop — lib/scenario-explainer. Hidden until there are chop scores to model. */}
      <ChopExplainerBlock leagueId={leagueId} weekOdds={!boardHasOdds} />
      {home?.lastChop ? (
        <GuillotineChopMoment
          // A new chop is a new moment: it starts armed whatever the last one's state was.
          key={home.lastChop.week}
          leagueId={leagueId}
          lastChop={home.lastChop}
          aliveCount={home.aliveCount}
          waiverLabel={home.waiverLabel}
          leagueName={leagueName}
          sport={sport}
          seenWeek={seenWeek}
          lastWords={(lastWords ?? []).filter((w) => home.lastChop!.choppedRosterIds.includes(w.rosterId))}
        />
      ) : null}
    </div>
  )
}

/** The chop video button's words: what it is doing, or what happened — including when the still card went instead. */
export function chopVideoButtonLabel(state: 'idle' | 'recording' | ChopVideoShareResult): string {
  if (state === 'idle') return 'Share the chop video'
  if (state === 'recording') return 'Recording clip…'
  if (state.kind === 'video') return state.result === 'shared' ? 'Video shared ✓' : state.result === 'downloaded' ? 'Video saved ✓' : 'Retry video'
  // No video on this browser: the still card went instead, and the button says so.
  return state.result === 'shared' ? 'Card shared ✓' : state.result === 'copied' ? 'Link copied ✓' : state.result === 'downloaded' ? 'Card saved ✓' : 'Retry video'
}

/**
 * The signature moment: the lowest team of the latest chopped week under the blade. "Drop the blade" drops it: the
 * hit, the head over the side and into the basket, and the Chopped stamp on their name. The released roster follows,
 * with Bid buttons that stay disabled until each player's FAAB window opens. Replay raises the blade again.
 * Reduced motion: opens on the result, with no movement. The scene is a night picture in both colour modes.
 */
export function GuillotineChopMoment({
  leagueId,
  lastChop,
  aliveCount,
  waiverLabel,
  lastWords,
  leagueName,
  sport,
  seenWeek,
  now = Date.now(),
}: {
  leagueId: string
  lastChop: NonNullable<GuillotineHomeExtras['lastChop']>
  aliveCount: number
  waiverLabel?: string | null
  /** The league's name, drawn on the chop video. */
  leagueName?: string | null
  sport?: string | null
  seenWeek?: number | null
  /** The chopped teams' last words. Shown once the blade has dropped: they are the end of the moment. */
  lastWords?: ReadonlyArray<{ rosterId: string; text: string }> | null
  now?: number
}) {
  const reduced = usePrefersReducedMotion()
  // Armed the first time a manager sees this week's chop; after they have dropped the blade once, later visits
  // open on the result with Replay. It re-armed on every visit before, so the page's newest card always asked
  // for a press to show something already seen. Read here and not in an effect: the Chop page fetches its
  // summary in the browser, so this never renders on the server and an effect would replay the drop each visit.
  const [seenBefore] = useState(() => chopSeenWeek(leagueId) >= lastChop.week)
  const { rig, drop, arm, settle } = useChopDrop(seenBefore ? 'down' : 'armed', reduced)
  const sceneRef = useRef<HTMLElement | null>(null)
  const onDrop = () => {
    // Keyboard and small screens: whatever was on screen, the blade is what falls.
    sceneRef.current?.querySelector('.gcm-rig')?.scrollIntoView?.({ block: 'nearest' })
    drop()
    rememberChopSeen(leagueId, lastChop.week)
    moveFocus('.gcm-headline')
  }
  // The button that was pressed is gone, so focus goes to what replaced it and not back to the top of the page.
  const moveFocus = (selector: string) =>
    window.setTimeout(() => sceneRef.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }), 0)
  const onReplay = () => {
    arm()
    moveFocus('.gcm-btn-drop')
  }
  // The chopped manager has just watched this same chop full screen: show the result here, not the raised blade.
  const watchedElsewhere = seenWeek != null && seenWeek >= lastChop.week
  useEffect(() => {
    if (watchedElsewhere) settle()
  }, [watchedElsewhere, settle])
  const shownRig = reduced ? 'down' : rig
  const done = shownRig !== 'armed'
  // Share this chop (./shareChopCard.ts): the card image through the share sheet, or the Chop page's link copied.
  const [share, setShare] = useState<'idle' | 'working' | ChopShareResult>('idle')
  const onShare = () => {
    setShare('working')
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    void shareChopCard({
      imageUrl: `/api/share/rivalry-card?kind=chop&leagueId=${encodeURIComponent(leagueId)}&week=${lastChop.week}`,
      filename: `guillotine-chop-week-${lastChop.week}.png`,
      title: `The chop · week ${lastChop.week}`,
      link: `${origin}/league/${encodeURIComponent(leagueId)}#guillotine-chop`,
    }).then(setShare)
  }
  // The chop as a short vertical video for a group chat (./chopVideoRecorder.ts), made in the browser. The still
  // card above is its fallback when the browser cannot record.
  const [video, setVideo] = useState<'idle' | 'recording' | ChopVideoShareResult>('idle')
  const onShareVideo = () => {
    setVideo('recording')
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const title = `The chop · week ${lastChop.week}`
    const link = `${origin}/league/${encodeURIComponent(leagueId)}#guillotine-chop`
    void shareChopVideo({
      leagueName: leagueName ?? null,
      week: lastChop.week,
      bottom: lastChop.bottom,
      choppedRosterIds: lastChop.choppedRosterIds,
      aliveCount,
      title,
      link,
      card: {
        imageUrl: `/api/share/rivalry-card?kind=chop&leagueId=${encodeURIComponent(leagueId)}&week=${lastChop.week}`,
        filename: `guillotine-chop-week-${lastChop.week}.png`,
        title,
        link,
      },
    })
      .then(setVideo)
      .catch(() => setVideo({ kind: 'video', result: 'failed' }))
  }
  const chopped = new Set(lastChop.choppedRosterIds)
  const cut = lastChop.bottom.find((b) => chopped.has(b.rosterId)) ?? lastChop.bottom[lastChop.bottom.length - 1] ?? null
  const cutName = cut?.name ?? 'The lowest score'
  const waivers = `/league/${encodeURIComponent(leagueId)}?view=players`

  const taken = lastChop.choppedRosterIds.length
  const shareLabel =
    share === 'working' ? 'Building card…'
    : share === 'shared' ? 'Shared ✓'
    : share === 'copied' ? 'Link copied ✓'
    : share === 'downloaded' ? 'Card saved ✓'
    : share === 'failed' ? 'Retry share'
    : 'Share the chop'

  return (
    <section
      ref={sceneRef}
      id="guillotine-chop"
      className="gcm"
      data-testid="guillotine-chop-moment"
      data-state={done ? 'chopped' : 'armed'}
      data-falling={shownRig === 'falling' || undefined}
      aria-labelledby="guillotine-chop-title"
    >
      <GuillySceneBox scene="square-night" state={shownRig} className="gcm-scene">
        <div className="gcm-grid">
          <GuillyRig sport={sport} state={shownRig} heads={Math.max(1, taken)} className="gcm-rig" />
          <div className="gcm-words">
            <h2 id="guillotine-chop-title" className="gcm-kicker">The chop · week {lastChop.week}</h2>
            <p className="gcm-headline" tabIndex={-1}>
              {done ? <>Off with {taken > 1 ? 'their heads' : 'their head'}<em>!</em></> : <>The blade is <em>ready</em></>}
            </p>
            {/* Right under the guillotine, so a phone still shows the blade when it is pressed. */}
            {done ? null : (
              <button type="button" className="gcm-btn gcm-btn-drop" data-primary onClick={onDrop} data-testid="guillotine-drop-blade">
                Drop the blade
              </button>
            )}
            <ul className="gcm-bottom" aria-label={`Bottom ${lastChop.bottom.length} in week ${lastChop.week}`}>
              {lastChop.bottom.map((b) => {
                const isTarget = chopped.has(b.rosterId) || cut?.rosterId === b.rosterId
                const sub = isTarget ? (done ? 'Roster released' : 'Lowest score') : cut ? `Survived by ${fmt(b.points - cut.points)}` : 'Survived'
                return (
                  <li key={b.rosterId} data-target={isTarget || undefined}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={guillyHead(sport, isTarget ? (done ? 'ko' : 'terrified') : done ? 'calm' : 'nervous')} alt="" aria-hidden="true" />
                    <span className="gcm-team"><strong>{b.name}</strong><small>{sub}</small></span>
                    {isTarget && done ? <span className="gcm-stamp">Chopped</span> : null}
                    <b>{fmt(b.points)}</b>
                  </li>
                )
              })}
            </ul>
            <p className="gcm-sub" aria-live="polite">
              {done
                ? `${cutName} is out${cut ? ` with ${fmt(cut.points)}` : ''}. ${aliveCount} teams remain. Their roster is on waivers.`
                : 'Scores are final. The lowest score is chopped when the blade drops.'}
            </p>
            {done && lastWords?.length
              ? lastWords.map((w) => (
                  <blockquote key={w.rosterId} className="gcm-last-words" data-testid={`guillotine-chop-last-words-${w.rosterId}`}>
                    “{censorProfanity(w.text)}”
                    <span> {lastChop.bottom.find((b) => b.rosterId === w.rosterId)?.name ?? cutName}&rsquo;s last words</span>
                  </blockquote>
                ))
              : null}
            {done ? (
              <div className="gcm-actions">
                <button type="button" className="gcm-btn" data-primary onClick={onShare} disabled={share === 'working'} data-testid="guillotine-chop-share" data-state={share}>
                  {shareLabel}
                </button>
                <button
                  type="button"
                  className="gcm-btn"
                  onClick={onShareVideo}
                  disabled={video === 'recording'}
                  data-testid="guillotine-chop-video-share"
                  data-state={typeof video === 'string' ? video : `${video.kind}-${video.result}`}
                >
                  {chopVideoButtonLabel(video)}
                </button>
                <button type="button" className="gcm-btn gcm-btn-quiet" onClick={onReplay} data-testid="specialty-replay">
                  <RotateCcw aria-hidden /> Replay
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </GuillySceneBox>

      <div className="gcm-loot">
        <h3>{done ? `Released to waivers · ${lastChop.releases.length}` : 'Roster to be released'}</h3>
        {lastChop.releases.length === 0 ? (
          <p className="gcm-empty">The released players show here once the roster is processed.</p>
        ) : (
          <ul className="gcm-players" data-armed={!done || undefined}>
            {lastChop.releases.map((p, i) => {
              const opens = p.availableAt ? new Date(p.availableAt).getTime() : NaN
              const open = done && p.status !== 'claimed' && (!Number.isFinite(opens) || opens <= now)
              return (
                <li key={p.playerId} style={{ '--gcm-i': i } as CSSProperties}>
                  <span className="gcm-pos">{p.position || '—'}</span>
                  <span className="gcm-player"><strong>{p.playerName}</strong>{p.team ? <small>{p.team}</small> : null}</span>
                  {open ? (
                    <Link className="gcm-bid" href={waivers} aria-label={`Bid on ${p.playerName}`}>
                      Bid
                    </Link>
                  ) : (
                    <button type="button" className="gcm-bid" disabled aria-label={`Bid on ${p.playerName} (opens when the FAAB window opens)`}>
                      {p.status === 'claimed' ? 'Claimed' : 'Bid'}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {waiverLabel ? (
          <p className="gcm-note">Bids on released players run with the league&rsquo;s next waiver process ({waiverLabel}).</p>
        ) : null}
      </div>
    </section>
  )
}
