'use client'

import { useEffect, useState } from 'react'
import type { ExampleAlert } from '@/lib/i18n/landing-copy'

/**
 * The hero's ONE picture: an example alert playing out. QUESTIONABLE flips to OUT, then each league
 * shows who to start, cycling sports (NBA → NHL → NFL). Every player is made up and the card says
 * "example" — it is the shape of the alert, never someone's data.
 *
 * ⚠ THE SERVER RENDERS THE SETTLED CARD (OUT, every league shown). Hydration then starts the loop, so
 * a crawler, a no-JS reader and a reduced-motion reader all get the complete first example, and the
 * first paint never flashes a half-built card.
 */
const CYCLE_MS = 5200
const FLIP_MS = 900
const ROW_START_MS = 1300
const ROW_STEP_MS = 250

export function LandingAlertCard({
  examples,
  exampleLabel,
  justNow,
  statusOut,
  statusQuestionable,
}: {
  examples: ExampleAlert[]
  exampleLabel: string
  justNow: string
  statusOut: string
  statusQuestionable: string
}) {
  const [index, setIndex] = useState(0)
  /** 'settled' = OUT with every row; 'flip' = QUESTIONABLE, rows hidden; then rows appear one by one. */
  const [phase, setPhase] = useState<'settled' | 'flip' | 'out'>('settled')
  const [rowsShown, setRowsShown] = useState(Number.POSITIVE_INFINITY)

  useEffect(() => {
    if (examples.length === 0) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const timers: number[] = []
    const play = (i: number) => {
      setIndex(i)
      setPhase('flip')
      setRowsShown(0)
      timers.push(window.setTimeout(() => setPhase('out'), FLIP_MS))
      const n = examples[i]?.leagues.length ?? 0
      for (let r = 1; r <= n; r += 1) {
        timers.push(window.setTimeout(() => setRowsShown(r), ROW_START_MS + (r - 1) * ROW_STEP_MS))
      }
    }
    let current = 0
    const loop = window.setInterval(() => {
      // A hidden tab does not need the animation; resume from wherever it is when it is seen again.
      if (document.visibilityState === 'hidden') return
      current = (current + 1) % examples.length
      play(current)
    }, CYCLE_MS)
    return () => {
      window.clearInterval(loop)
      timers.forEach((t) => window.clearTimeout(t))
    }
  }, [examples])

  const ex = examples[index]
  if (!ex) return null
  const questionable = phase === 'flip'

  return (
    <aside className="af-lp-alert" aria-label={`${ex.sport} · ${exampleLabel}: ${ex.name}, ${statusOut}`} data-testid="landing-alert-card">
      <div className="af-lp-alert-top">
        <span className="af-lp-alert-ping">{justNow}</span>
        <span>
          {ex.sport} · {exampleLabel}
        </span>
      </div>
      <div className="af-lp-alert-player">
        <span className="af-lp-alert-avatar" aria-hidden>
          {ex.initials}
        </span>
        <span className="af-lp-alert-name">
          <strong>{ex.name}</strong>
          <span>{ex.position}</span>
        </span>
        <span className="af-lp-card-tag" data-tone={questionable ? 'warn' : 'bad'} aria-live="off">
          {questionable ? statusQuestionable : statusOut}
        </span>
      </div>
      <div className="af-lp-alert-lock">
        <span>{ex.when}</span>
        <span>
          <strong>{ex.lockValue}</strong> {ex.lockLabel}
        </span>
      </div>
      <ul className="af-lp-alert-leagues">
        {ex.leagues.map((l, i) => (
          <li key={l.name} className="af-lp-alert-league" data-shown={i < rowsShown ? 'true' : 'false'}>
            <span className="af-lp-alert-league-name">
              <strong>{l.name}</strong>
              <span>{l.meta}</span>
            </span>
            <span className="af-lp-alert-action">
              {l.button ? (
                <span className="af-lp-alert-btn">{l.action}</span>
              ) : l.ok ? (
                <span className="af-lp-alert-ok">{l.action}</span>
              ) : (
                <>
                  <strong>{l.action}</strong>
                  {l.note ? <span>{l.note}</span> : null}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  )
}
