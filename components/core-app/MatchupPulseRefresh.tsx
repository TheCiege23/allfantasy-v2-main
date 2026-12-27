'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { claimRouteRefresh } from '@/components/core-app/routeRefreshClaim'
import { primeDeployBaseline, refreshInBackground } from '@/lib/core-app/deployGuard'
import { useMessages } from '@/components/i18n/useMessages'
import { matchupPulseRefreshMessages } from '@/lib/core-app/messages/matchupPulseRefresh'

/**
 * Keeps "Where you stand" current while games are being played.
 *
 * The handoff asks for this board to update live during games, at the same
 * cadence as the live-scores feed. It was the one requirement the screen did not
 * meet: the pulse is server-rendered once and then sits there, so a margin read
 * "+62.9" for as long as the tab stayed open, whatever the score did.
 *
 * ⚠ IT REFRESHES THE ROUTE RATHER THAN FETCHING AN ENDPOINT, AND THAT IS A
 * DELIBERATE TRADE. A dedicated `/api/dashboard/matchup-pulse` would be the
 * obvious shape and it costs a ROUTE — this repo counts 1924 route/page files
 * against a production-adjusted GREEN limit of 1900 in
 * `__tests__/route-budget.test.ts`, and the whole `/core/[[...screen]]` catch-all
 * exists because that ceiling is real. `router.refresh()` re-runs the server
 * component that already computes the pulse, so there is no second data path to
 * keep in step with the first and no serialisation contract to drift. If this
 * board ever needs to update without the rest of the screen, that is the moment
 * to spend the route, not before.
 *
 * ⚠ THE CADENCE IS GATED ON WHETHER ANYTHING CAN ACTUALLY CHANGE. Polling a
 * board whose every row is a pre-kickoff projection re-reads every claimed team
 * across the whole portfolio to redraw numbers that cannot move. `inPlay` is
 * false then, and the slow interval is what notices kickoff has happened.
 */

/** Matches lib/live's own split — see LiveScores.tsx. */
const LIVE_POLL_MS = 20_000
const IDLE_POLL_MS = 120_000

type MatchupPulseRefreshProps = {
  /**
   * A starter on screen has a game in progress right now, so the numbers can move within seconds —
   * the 20s cadence. Not "starters still to play": that held 20s from Thursday to Monday.
   */
  inPlay: boolean
  /**
   * The next kickoff of a starter on screen, as an ISO instant. While idle, the control refreshes
   * once just after it, so the board notices a game starting without polling for it.
   */
  nextKickoffAt?: string | null
  /** The refresh button's accessible name. The league Matchup screen reuses this control. */
  label?: string
}

/** How long after kickoff to look: the provider's status usually lands a poll after the whistle. */
const KICKOFF_GRACE_MS = 45_000
/** A kickoff further out than this is left to the idle cadence — no timer is held that long. */
const KICKOFF_TIMER_MAX_MS = 6 * 60 * 60 * 1000

export function MatchupPulseRefresh({ inPlay, nextKickoffAt = null, label }: MatchupPulseRefreshProps) {
  const router = useRouter()
  /* Status words in the reader's language — this sits on both matchup screens (2026-10-03). */
  const m = useMessages(matchupPulseRefreshMessages)
  const buttonLabel = label ?? m.refreshLabel
  const [pending, startTransition] = useTransition()

  /*
   * ⚠ BOTH START NULL AND ARE SET IN AN EFFECT. `Date.now()` in an initialiser
   * runs on the server too, so the first client render would disagree with the
   * markup it is hydrating and React would discard it. This is the same shape
   * `LiveScores` uses for its own age label, for the same reason.
   */
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null)
  const [now, setNow] = useState<number | null>(null)

  const wasPending = useRef(false)
  /*
   * ⚠ A REFRESH CAN OUTLAST THE INTERVAL THAT SCHEDULED IT. Measured on this
   * account in dev: one `router.refresh()` over a 65-league portfolio took
   * 13-20 seconds against a 20-second live cadence, so the next tick can land on
   * a refresh still in flight and start a second read of the same data. Mirrored
   * into a ref because the interval closure would otherwise capture a stale
   * `pending`, and re-creating the interval on every state change would reset
   * the cadence each time.
   */
  const pendingRef = useRef(false)
  pendingRef.current = pending

  /*
   * This control owns the route's refresh for as long as it is mounted — see routeRefreshClaim.
   *
   * 🛑 IT USED TO CLAIM ONLY WHILE IN PLAY, AND THAT LEFT THE MATCHUP SCREENS ON 20s ALL WEEKEND.
   * Idle, it stood down so the shell's game-day refresh would notice kickoff — but the shell's
   * `gameDayActive` is true whenever ANY game in ANY sport the user has a league in is on (an NHL or
   * MLB night counts), so `/core/matchup` re-rendered every 20s, across every claimed league, on a
   * Friday night with no NFL starter playing. This control knows more: `inPlay` says whether a
   * starter is live, and `nextKickoffAt` says when one will be, so it wakes for kickoff itself.
   *
   * The cost, stated: the rail's non-Sleeper margins (server snapshot only) now follow this
   * control's cadence on these two screens — 20s while a starter is live, 2 minutes otherwise.
   */
  useEffect(() => claimRouteRefresh(), [])

  useEffect(() => {
    setRefreshedAt(Date.now())
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  /*
   * Stamped when the refresh COMPLETES, not when it is requested. Stamping on
   * request would reset the age to zero on a refresh that then failed, which is
   * the one thing the age is there to prevent.
   */
  useEffect(() => {
    if (wasPending.current && !pending) setRefreshedAt(Date.now())
    wasPending.current = pending
  }, [pending])

  /*
   * Marked as started HERE, not on the next render. Coming back to a tab fires `visibilitychange` and any timer that
   * fell due while it was hidden, together. Both wait on the same deploy check, so both arrive before React has
   * rendered `pending`, and each built the whole page (AdminLiveRefresh had the same bug).
   */
  const refresh = useCallback(() => {
    pendingRef.current = true
    startTransition(() => router.refresh())
  }, [router])

  /* Timer- and visibility-driven refreshes only: after a deploy one would reload the page. */
  const backgroundRefresh = useCallback(() => {
    void refreshInBackground(() => {
      if (!pendingRef.current) refresh()
    })
  }, [refresh])

  useEffect(() => {
    void primeDeployBaseline()
  }, [])

  useEffect(() => {
    const period = inPlay ? LIVE_POLL_MS : IDLE_POLL_MS

    const tick = () => {
      /*
       * ⚠ A HIDDEN TAB DOES NOT POLL. This re-runs a read across every claimed
       * team in the portfolio; doing that every twenty seconds for a tab nobody
       * is looking at is the expensive half of this feature and buys nothing.
       * The listener below catches up on return.
       *
       * ⚠ AND THE AGE LABEL DOES NOT KEEP CLIMBING WHILE HIDDEN — this comment
       * used to claim it did. Browsers throttle `setInterval` in a background
       * tab, so the one-second clock below stops resolving and the label
       * advances in coarse jumps instead. Measured: it read "3s ago" across
       * three samples eight seconds apart while hidden, then jumped straight to
       * "1m ago". It self-corrects within a second of the tab becoming visible,
       * which is the only moment anybody is reading it — but "it keeps climbing"
       * was not true and is not what the label is doing.
       */
      if (document.visibilityState !== 'visible') return
      if (pendingRef.current) return
      backgroundRefresh()
    }

    const id = window.setInterval(tick, period)

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      // Only if the data is already older than one period, so flicking between
      // tabs does not fire a portfolio read every time.
      if (pendingRef.current) return
      if (refreshedAt != null && Date.now() - refreshedAt < period) return
      backgroundRefresh()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [inPlay, backgroundRefresh, refreshedAt])

  /*
   * Kickoff. While idle, one refresh just after the next starter's game begins, so the board turns
   * live within a minute of the whistle instead of within the two-minute idle period. A hidden tab
   * skips it; the visibility listener above catches up on return. Re-armed after every refresh,
   * because each render brings the next kickoff.
   */
  useEffect(() => {
    if (inPlay || !nextKickoffAt) return
    const at = Date.parse(nextKickoffAt)
    if (!Number.isFinite(at)) return
    const wait = at + KICKOFF_GRACE_MS - Date.now()
    if (wait <= 0 || wait > KICKOFF_TIMER_MAX_MS) return
    const id = window.setTimeout(() => {
      if (document.visibilityState !== 'visible') return
      if (pendingRef.current) return
      refresh()
    }, wait)
    return () => window.clearTimeout(id)
  }, [inPlay, nextKickoffAt, refresh, refreshedAt])

  /*
   * Server render and first paint show nothing rather than "0s ago", which
   * would be a claim about freshness made before the clock has been read.
   */
  const age =
    now != null && refreshedAt != null ? Math.max(0, Math.round((now - refreshedAt) / 1000)) : null

  return (
    <span className="af-mp-live" data-inplay={inPlay} data-pending={pending || undefined}>
      <span className="af-mp-live-dot" aria-hidden />
      <span className="af-mp-live-text af-num">
        {pending
          ? m.updating
          : age == null
            ? inPlay
              ? m.live
              : m.notStarted
            : age < 60
              ? m.secondsAgo(age)
              : m.minutesAgo(Math.floor(age / 60))}
      </span>
      {/*
        The manual control is not decoration. The automatic cadence is two
        minutes before kickoff, and somebody watching a Thursday game start
        should not have to reload the page to see the board notice.
      */}
      <button
        type="button"
        className="af-mp-live-btn"
        onClick={refresh}
        disabled={pending}
        aria-label={buttonLabel}
      >
        ↻
      </button>
    </span>
  )
}

