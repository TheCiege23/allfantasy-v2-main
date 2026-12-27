'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import {
  computeDraftCountdownSeconds,
  snapshotDraftCountdownSeconds,
} from '@/lib/draft/computeDraftCountdownSeconds'

type DraftCountdownPauseReason = 'commissioner' | 'overnight_window' | 'soft_pause' | null | undefined

type UseDraftCountdownOpts = {
  pauseReason?: DraftCountdownPauseReason
  overnightResumeAtIso?: string | null
}

/**
 * Client-side display tick for draft timers. **Never** decrement a stored second count.
 * Remaining is always recomputed as `max(0, ceil((timerEndAt - now) / 1000))` when `timerEndAtIso`
 * is set; `tick` only forces a re-render on an interval so `Date.now()` updates.
 *
 * When the server snapshot has no `timerEndAt` but exposes `remainingSeconds`, anchor a soft local
 * end time so the UI still ticks between polls (re-syncs whenever `serverRemainingSeconds` changes).
 *
 * Single interval per hook instance: cleans up on unmount and when timer inputs change.
 *
 * ⚠ HYDRATION: the server render and the browser's FIRST render must not read the clock — they run
 * seconds apart, so a `Date.now()`-derived value differs (server "0:55", client "0:52") and React
 * throws away the tree. Until mount both print the snapshot's own `serverRemainingSeconds` (see
 * `snapshotDraftCountdownSeconds`); the mount effect then switches to the live clock, immediately.
 * Same shape as `useLaunchClock`.
 */
export function useDraftCountdownSeconds(
  timerStatus: 'running' | 'paused' | 'expired' | 'none',
  timerEndAtIso: string | null | undefined,
  serverRemainingSeconds: number | null | undefined,
  opts?: UseDraftCountdownOpts,
): number | null {
  /** `null` until mounted: the server and hydration renders never read `Date.now()`. */
  const [tick, setTick] = useState<number | null>(null)
  const softDeadlineMs = useRef<number | null>(null)
  const pauseReason = opts?.pauseReason
  const overnightResumeAtIso = opts?.overnightResumeAtIso

  useEffect(() => {
    setTick((t) => t ?? 0)
  }, [])

  useEffect(() => {
    softDeadlineMs.current = null
  }, [timerStatus, timerEndAtIso, serverRemainingSeconds, pauseReason, overnightResumeAtIso])

  useEffect(() => {
    const runningWithEnd = timerStatus === 'running' && Boolean(timerEndAtIso)
    const runningSoft =
      timerStatus === 'running' &&
      !timerEndAtIso &&
      serverRemainingSeconds != null &&
      Number.isFinite(serverRemainingSeconds) &&
      serverRemainingSeconds > 0
    const overnightTick =
      timerStatus === 'paused' && pauseReason === 'overnight_window' && Boolean(overnightResumeAtIso)

    if (!runningWithEnd && !runningSoft && !overnightTick) {
      return
    }

    if (runningSoft) {
      const sec = serverRemainingSeconds!
      softDeadlineMs.current = Date.now() + Math.ceil(sec) * 1000
    }

    const id = window.setInterval(() => setTick((t) => (t ?? 0) + 1), 1000)
    return () => window.clearInterval(id)
  }, [timerStatus, timerEndAtIso, serverRemainingSeconds, pauseReason, overnightResumeAtIso])

  return useMemo(() => {
    if (tick === null) return snapshotDraftCountdownSeconds(timerStatus, serverRemainingSeconds)
    return computeDraftCountdownSeconds(
      timerStatus,
      timerEndAtIso,
      serverRemainingSeconds,
      Date.now(),
      softDeadlineMs.current,
    )
  }, [timerStatus, timerEndAtIso, serverRemainingSeconds, tick])
}
