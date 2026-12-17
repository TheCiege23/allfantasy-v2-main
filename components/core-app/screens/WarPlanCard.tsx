'use client'

import Link from 'next/link'
import { useMessages } from '@/components/i18n/useMessages'
import { playoffBracketMessages } from '@/lib/core-app/messages/playoffBracket'
import { warPlanMessages } from '@/lib/core-app/messages/warPlan'
import type { WarPlanView, WarStep } from '@/lib/core-app/warPlanModel'
import '@/components/matchup-shared/matchup-pieces.css'
import '@/components/core-app/af-war-plan-card.css'

/** Your situation in one word, what to concentrate on, and at most three steps in order (warPlanModel.ts). */
function stepCopy(m: typeof warPlanMessages.en, s: WarStep): { title: string; detail: string; cta: string } {
  // Each kind's copy takes that kind's step; the pair is matched by the key.
  const c = m[s.kind] as { title: (s: WarStep) => string; detail: (s: WarStep) => string; cta: string }
  return { title: c.title(s), detail: c.detail(s), cta: c.cta }
}

export function WarPlanCard({ plan }: { plan: WarPlanView }) {
  const m = useMessages(warPlanMessages)
  const b = useMessages(playoffBracketMessages)
  return (
    <section className="af-wp" data-situation={plan.situation} aria-labelledby="af-wp-h" data-testid="war-plan">
      <header className="af-wp-head">
        <h2 id="af-wp-h">{m.heading}</h2>
        <span className="af-wp-chip">{m.situation[plan.situation]}</span>
      </header>
      <p className="af-wp-focus">{m.focus(plan.situation, plan.horizon)}</p>
      {plan.odds ? <p className="af-wp-odds">{m.odds(plan.odds.playoff, plan.odds.title)}</p> : null}
      {plan.track.length > 1 ? (
        <ol className="af-wp-track" aria-label={m.trackAria}>
          {plan.track.map((t) => (
            <li key={t.weeks[0]} data-state={t.state}>
              <span className="af-wp-dot" aria-hidden />
              <b>{b.weeks(t.weeks)}</b>
              <span>{m.track[t.state]}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <ol className="af-wp-steps">
        {plan.steps.map((s, i) => {
          const c = stepCopy(m, s)
          return (
            <li key={s.kind} className="mp-rise">
              <span className="af-wp-n" aria-hidden>{i + 1}</span>
              <div>
                <h3>{c.title}</h3>
                <p>{c.detail}</p>
              </div>
              <Link href={s.href} className="af-wp-cta" data-primary={i === 0 || undefined}>
                {c.cta}
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
