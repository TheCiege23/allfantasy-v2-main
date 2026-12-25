'use client'

import { useMessages } from '@/components/i18n/useMessages'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { myLeaguesGuideMessages } from '@/lib/core-app/messages/myLeaguesGuide'
import type { LeagueHealthChip } from '@/lib/core-app/attachLeagueHealth'
import { HEALTH_RING_RADIUS, healthRingDash } from '@/lib/league-media/redraftDeck'
import './af-league-health-badge.css'

/**
 * How a league you run is doing, at a glance (2026-12-25): a ring filled to the score, the score, and how far it moved
 * since the last one. Colour is never the only signal: a wide screen shows the word beside it, a phone has no room for
 * it next to this week's game, and a screen reader hears the whole sentence either way.
 */
export function LeagueHealthBadge({ health }: { health: LeagueHealthChip }) {
  const { language } = useOptionalLanguage()
  const g = useMessages(myLeaguesGuideMessages)
  const word = health.tone === 'good' ? g.healthGood : health.tone === 'warn' ? g.healthWarn : g.healthBad
  const change = health.change ?? 0
  const label = coreUiCopy('League health', language)
  const spoken = [`${label} ${health.score} ${g.healthOutOf}`, word, change > 0 ? g.healthUp(change) : change < 0 ? g.healthDown(-change) : null]
    .filter(Boolean)
    .join(', ')
  return (
    <span className="af-lhb" data-tone={health.tone} data-testid="ml-league-health" title={spoken}>
      <span className="af-lhb-spoken">{spoken}</span>
      <span className="af-lhb-seen" aria-hidden="true">
        <svg className="af-lhb-ring" viewBox="0 0 150 150" width="16" height="16">
          <circle className="af-lhb-track" cx="75" cy="75" r={HEALTH_RING_RADIUS} fill="none" strokeWidth="24" />
          <circle
            className="af-lhb-fill" cx="75" cy="75" r={HEALTH_RING_RADIUS} fill="none" strokeWidth="24"
            strokeDasharray={healthRingDash(health.score)} transform="rotate(-90 75 75)"
          />
        </svg>
        <span>{label} <span className="af-lhb-num">{health.score}</span></span>
        {change ? <span className="af-lhb-change">{change > 0 ? `↑${change}` : `↓${-change}`}</span> : null}
        <span className="af-lhb-word">{word}</span>
      </span>
    </span>
  )
}
