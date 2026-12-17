/*
 * Your week absorbs the Command Center's Survivor signals (2026-11-14). Pins the mapping
 * (order, cap, unknown-league drop, de-dupe, tone) and that the guide renders the card only when
 * there is something in it — an account with no Survivor league sees the page exactly as before.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import type { DecisionOsAttentionSignal } from '@/lib/decision-os/attentionSignals'
import { SEVERITY_RANK } from '@/lib/decision-os/attentionSignals'
import { WEEK_NEEDS_LIMIT, weekNeedsFromSignals } from '@/lib/core-app/weekNeeds'
import { WeekGuide } from '@/components/core-app/week/WeekGuide'
import type { WeekBoard } from '@/lib/core-app/weekBoard'

function signal(id: string, over: Partial<DecisionOsAttentionSignal> = {}): DecisionOsAttentionSignal {
  const severity = over.severity ?? 'medium'
  return {
    id,
    leagueId: 'L1',
    type: 'survivor_votes_due',
    severity,
    priorityScore: SEVERITY_RANK[severity],
    title: `Title ${id}`,
    explanation: `Explanation ${id}`,
    recommendedAction: null,
    timestamp: '2026-11-14T12:00:00.000Z',
    source: 'survivor',
    ...over,
  }
}

const LEAGUES = [
  { id: 'L1', name: 'Island One' },
  { id: 'L2', name: 'Island Two' },
]

describe('weekNeedsFromSignals', () => {
  it('orders by priority, labels the league and links into the shell', () => {
    const needs = weekNeedsFromSignals(
      [signal('a', { severity: 'low' }), signal('b', { severity: 'critical', leagueId: 'L2', recommendedAction: 'Cast your vote' })],
      LEAGUES,
    )
    expect(needs.map((n) => n.id)).toEqual(['b', 'a'])
    expect(needs[0]).toMatchObject({ leagueName: 'Island Two', detail: 'Cast your vote', tone: 'urgent', href: '/core?league=L2' })
    // With no recommended action the explanation is the detail, never an invented paraphrase.
    expect(needs[1]).toMatchObject({ detail: 'Explanation a', tone: 'info' })
  })

  it('drops a signal for a league the viewer does not have, and de-dupes by id', () => {
    const needs = weekNeedsFromSignals([signal('x', { leagueId: 'ELSEWHERE' }), signal('d'), signal('d')], LEAGUES)
    expect(needs.map((n) => n.id)).toEqual(['d'])
  })

  it('Guilly: a tied chop and an auction open their own screens, and the chop line stays on its own card', () => {
    const guilly = (type: DecisionOsAttentionSignal['type']) => signal(type, { type, source: 'guillotine' })
    const needs = weekNeedsFromSignals([guilly('guillotine_tiebreak_due'), guilly('guillotine_chop_auction'), guilly('guillotine_chop_zone')], LEAGUES)
    expect(needs.map((n) => [n.id, n.href])).toEqual([
      ['guillotine_tiebreak_due', '/league/L1/guillotine-tiebreak'],
      ['guillotine_chop_auction', '/league/L1/chop-auction'],
    ])
  })

  it('caps the list', () => {
    const many = Array.from({ length: WEEK_NEEDS_LIMIT + 4 }, (_, i) => signal(`s${i}`))
    expect(weekNeedsFromSignals(many, LEAGUES)).toHaveLength(WEEK_NEEDS_LIMIT)
  })
})

const BOARD = {
  week: 10,
  coinFlips: [],
  leaning: [],
  unprojected: [],
  eliminationWeeks: [],
} as unknown as WeekBoard

function renderGuide(needs: ReturnType<typeof weekNeedsFromSignals>): string {
  return renderToStaticMarkup(
    <WeekGuide board={BOARD} calendar={null} totalLeagues={2} allHref="/core/week?all=1" isCommissioner={false} needs={needs} />,
  )
}

describe('WeekGuide — Also needs you', () => {
  it('renders each signal with its league and an Open league link', () => {
    const html = renderGuide(weekNeedsFromSignals([signal('v', { recommendedAction: 'Vote before Tribal' })], LEAGUES))
    expect(html).toContain('data-testid="week-guide-needs"')
    expect(html).toContain('Also needs you')
    expect(html).toContain('Island One')
    expect(html).toContain('Vote before Tribal')
    expect(html).toContain('href="/core?league=L1"')
  })

  it('Guilly rows name the screen they open', () => {
    const html = renderGuide(weekNeedsFromSignals([
      signal('t', { type: 'guillotine_tiebreak_due', source: 'guillotine' }),
      signal('a', { type: 'guillotine_chop_auction', source: 'guillotine' }),
    ], LEAGUES))
    expect(html).toContain('>Pick who goes</a>')
    expect(html).toContain('>Open auction</a>')
    expect(html).not.toContain('>Open league</a>')
  })

  it('renders nothing extra when there are no signals', () => {
    expect(renderGuide([])).not.toContain('week-guide-needs')
  })
})

/* The simplify pass (2026-11-24): every "Why it matters" is a closed fold, and the headline has no intro line. */
describe('WeekGuide — plain', () => {
  it('teaches behind closed folds and drops the intro line', () => {
    const html = renderGuide(weekNeedsFromSignals([signal('v', { recommendedAction: 'Vote before Tribal' })], LEAGUES))
    expect(html).toContain('data-testid="home-why"')
    expect(html).not.toMatch(/<details[^>]*data-testid="home-why"[^>]*open/)
    expect(html).not.toContain('af-decision-why')
    expect(html).not.toContain('Close games first')
  })
})
