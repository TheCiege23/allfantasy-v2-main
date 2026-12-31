'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import type { LeagueHomeData } from '@/lib/core-app/leagueHome'
import type { LeagueSectionId } from '@/lib/league/leagueSections'
import type { DemoReplay } from '@/lib/demo-league/types'
import {
  clampPosition,
  noteAt,
  noteText,
  replayClock,
  replaySeconds,
  replayStepMs,
  scoreboardAt,
  windowAt,
  windowStart,
} from '@/lib/demo-league/replayPlayback'

/** Room under the control for about three games and the phone's tab bar. With less, most scores would move out of sight. */
const SCORES_ROOM_PX = 420

/**
 * The demo home, with its frozen week replayable.
 *
 * It is the app's own league Home (the same component /demo renders without a replay) fed a
 * scoreboard that moves: a visitor presses play and watches the week's real scores arrive, on the
 * panel their own league would have.
 *
 * NOTHING MOVES UNTIL THEY ASK. Before the first press this renders exactly the frozen week, and the
 * control is one button and one line. Owner's decision (2026-12-22): a button, not autoplay.
 *
 * The replay arrives already anonymized (service.ts `getDemoReplayForView`): seat numbers, scores,
 * times and public player names. The team names in the key moments are read off the scoreboard this
 * page already shows.
 */
export function DemoReplayHome({
  data,
  replay,
  hiddenSections,
}: {
  data: LeagueHomeData
  replay: DemoReplay
  hiddenSections: LeagueSectionId[]
}) {
  const end = replay.steps.length
  /** null until the first press: the page is the frozen week, untouched. */
  const [pos, setPos] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [fast, setFast] = useState(false)

  useEffect(() => {
    if (!playing) return
    const id = window.setInterval(() => setPos((p) => clampPosition(replay, (p ?? 0) + 1)), replayStepMs(replay) / (fast ? 2 : 1))
    return () => window.clearInterval(id)
  }, [playing, fast, replay])

  // The end stops the clock. The scoreboard is the frozen week's own again (replayPlayback.ts).
  useEffect(() => {
    if (pos != null && pos >= end) setPlaying(false)
  }, [pos, end])

  const shown = useMemo<LeagueHomeData>(() => {
    if (pos == null || !data.scoreboard.available) return data
    return { ...data, scoreboard: { available: true, data: scoreboardAt(data.scoreboard.data, replay, pos) } }
  }, [data, replay, pos])

  const teamNames = useMemo(() => {
    const names = new Map<number, string>()
    if (!data.scoreboard.available) return names
    const board = data.scoreboard.data
    for (const t of [...board.games.flatMap((g) => g.teams), ...board.unpaired]) {
      const seat = Number(t.rosterId.replace('demo-', ''))
      if (Number.isInteger(seat) && t.teamName) names.set(seat, t.teamName)
    }
    return names
  }, [data])

  const started = pos != null
  const at = pos ?? 0
  const finished = started && at >= end
  const clock = !started ? null : finished ? 'Final' : replayClock(replay, at) ?? 'Before kickoff'
  const note = started && !finished ? noteAt(replay, at) : null
  const currentWindow = started ? windowAt(replay, at) : -1

  /*
   * The first press opens the control, which on a phone pushes the scoreboard below the screen: the
   * visitor would be watching a clock. So bring the control to the top, under the pinned banner, once,
   * and only when the scores do not already have room. After that the page is theirs to scroll.
   */
  const control = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = control.current
    if (!started || !el || window.innerHeight - el.getBoundingClientRect().bottom >= SCORES_ROOM_PX) return
    const banner = document.querySelector<HTMLElement>('[data-testid="demo-league-banner"]')
    el.style.scrollMarginTop = `${(banner?.offsetHeight ?? 0) + 8}px`
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView?.({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }, [started])

  // On a phone the sets of games are one row that scrolls sideways: keep the one being played in view.
  // `scrollTo` on the row, never `scrollIntoView`, which would move the page as well.
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = row.current
    const chip = el?.children[currentWindow] as HTMLElement | undefined
    if (el && chip) el.scrollTo?.({ left: chip.offsetLeft - (el.clientWidth - chip.offsetWidth) / 2 })
  }, [currentWindow])

  const press = () => {
    if (playing) return setPlaying(false)
    if (!started || finished) setPos(0)
    setPlaying(true)
  }
  const jump = (to: number) => setPos(clampPosition(replay, to))

  const lead = (
    <section ref={control} className="af-demo-replay" data-testid="demo-replay" aria-label={`Replay of week ${replay.week}`}>
      <div className="af-demo-replay-row">
        <button type="button" className="af-btn" onClick={press} data-testid="demo-replay-play">
          {playing ? 'Pause' : !started ? 'Watch the week play out' : finished ? 'Watch again' : 'Keep watching'}
        </button>
        {started ? (
          <>
            <button
              type="button"
              className="af-btn af-btn--ghost"
              aria-pressed={fast}
              aria-label="Play at double speed"
              onClick={() => setFast((f) => !f)}
              data-testid="demo-replay-speed"
            >
              {fast ? 'Speed 2x' : 'Speed 1x'}
            </button>
            {/* At the end the clock already reads "Final"; a second "Final" beside it said nothing new. */}
            {finished ? null : <span className="af-demo-replay-tag">Replay</span>}
            <p className="af-demo-replay-clock" data-testid="demo-replay-clock">{clock}</p>
          </>
        ) : (
          <p className="af-demo-replay-hint">
            About {replaySeconds(replay)} seconds. Real scores from week {replay.week}, as they came in.
          </p>
        )}
      </div>
      {started ? (
        <>
          <div ref={row} className="af-demo-replay-windows" role="group" aria-label="Jump to a set of games">
            {replay.windows.map((w, i) => (
              <button
                key={`${w.label}-${w.from}`}
                type="button"
                className="af-demo-replay-window"
                aria-pressed={currentWindow === i}
                onClick={() => jump(windowStart(replay, i))}
              >
                {w.label}
              </button>
            ))}
          </div>
          <input
            className="af-demo-replay-range"
            type="range"
            min={0}
            max={end}
            step={1}
            value={at}
            aria-label="Position in the week"
            aria-valuetext={clock ?? undefined}
            onChange={(e) => {
              setPlaying(false)
              jump(Number(e.target.value))
            }}
            data-testid="demo-replay-range"
          />
          {/* Polite: a key moment is read once when it changes; the scores themselves are not announced. */}
          <p className="af-demo-replay-note" aria-live="polite" data-testid="demo-replay-note">
            {finished
              ? 'Final scores. This is how the week ended.'
              : note
                ? noteText(note, teamNames.get(note.slot) ?? `Team ${note.slot}`)
                : 'Key moments show up here as the games are played.'}
          </p>
        </>
      ) : null}
    </section>
  )

  return <LeagueHome data={shown} hiddenSections={hiddenSections} otherLeagueIssueCount={0} identityInShell scoreboardLead={lead} />
}
