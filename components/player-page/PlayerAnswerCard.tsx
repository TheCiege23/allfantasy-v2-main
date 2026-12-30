'use client'

import { useEffect, useState } from 'react'

import { buildPlayerAnswer, type PlayerPageFacts } from '@/lib/player-page/answer'
import { EASTERN } from '@/lib/player-page/when'

/**
 * The answer: yes, no, or not certain, and why.
 *
 * The server writes it in US Eastern time, because it cannot know where the visitor is. Once the page is in
 * their browser the same facts are written again in their own time zone. The first browser render must match
 * the server's, so the switch waits for the effect.
 */
export function PlayerAnswerCard({ facts, lang, nowIso }: { facts: PlayerPageFacts; lang: 'en' | 'es'; nowIso: string }) {
  const [here, setHere] = useState<{ timeZone: string; now: Date } | null>(null)
  useEffect(() => {
    try {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
      if (timeZone) setHere({ timeZone, now: new Date() })
    } catch {
      // A browser that will not say where it is keeps the Eastern times, which the card labels as Eastern.
    }
  }, [])

  const answer = buildPlayerAnswer(facts, {
    lang,
    timeZone: here?.timeZone ?? EASTERN,
    now: here?.now ?? new Date(nowIso),
    zoneIsTheirs: here !== null,
  })

  return (
    <section className="af-pp-answer" data-tone={answer.tone} data-testid="player-answer">
      <p className="af-pp-verdict">
        <strong>{answer.verdict}</strong>
        {answer.label ? <span className="af-pp-pill">{answer.label}</span> : null}
      </p>
      {answer.lines.map((line) => (
        <p key={line} className="af-pp-say">
          {line}
        </p>
      ))}
      {answer.projection ? (
        <p className="af-pp-proj">
          {answer.projection.lead}
          <strong>{answer.projection.points}</strong>
          {answer.projection.end}
        </p>
      ) : null}
      <p className="af-pp-checked">{answer.checked}</p>
    </section>
  )
}
