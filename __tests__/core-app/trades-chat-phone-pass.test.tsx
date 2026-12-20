/**
 * Phone pass, 2026-11-06 (#5 and #6). Live at 375px: completed trades were 2,500px, half the Trades
 * screen; the chat bubble sat over the roster value on My team and the win probability on Matchup.
 */
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import Trades, { HISTORY_PREVIEW } from '@/components/core-app/screens/Trades'
import type { TradeRecord, TradesData } from '@/lib/core-app/trades'

const trade = (i: number): TradeRecord => ({
  transactionId: `sleeper:tx-${i}`,
  season: 2026,
  week: 7,
  rosterIds: ['1', '4'],
  yourSide: 'in',
  playersIn: 1,
  playersOut: 1,
  picks: 0,
  partnerTeamName: `Partner ${i}`,
  at: new Date('2026-10-20T12:00:00Z'),
  players: [
    { manager: 'You FC', isYou: true, received: [{ sleeperId: String(9000 + i), name: `Got ${i}`, position: 'WR', team: 'ATL' }] },
    { manager: `Partner ${i}`, isYou: false, received: [{ sleeperId: String(8000 + i), name: `Gave ${i}`, position: 'RB', team: 'SEA' }] },
  ],
})

const data = (n: number): TradesData => ({
  league: { id: 'l1', name: 'Last League Left', platform: 'sleeper', sourceLink: null },
  gradingContext: { available: true, data: { leagueName: 'Last League Left', format: 'Dynasty · PPR', teamCount: 12 } },
  canonicalHistory: true,
  history: { available: true, data: Array.from({ length: n }, (_, i) => trade(i + 1)) },
  inbox: { available: false, reason: 'not ingested' },
  sent: { available: false, reason: 'not ingested' },
  grades: { available: false, reason: 'nothing priced' },
  deadline: { available: true, data: { week: 11, regularSeasonLength: 14, none: false } },
}) as TradesData

const cards = (c: HTMLElement) => c.querySelectorAll('#af-tr-history-list > li').length

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('completed trades show the newest few first', () => {
  it('shows the preview, then every trade behind one button, and back', () => {
    const { container } = render(<Trades data={data(12)} hidePending />)
    expect(cards(container)).toBe(HISTORY_PREVIEW)
    const more = screen.getByRole('button', { name: 'Show all 12 trades' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(more.getAttribute('aria-controls')).toBe('af-tr-history-list')
    fireEvent.click(more)
    expect(cards(container)).toBe(12)
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer trades' }))
    expect(cards(container)).toBe(HISTORY_PREVIEW)
  })

  it('adds no button when the history already fits', () => {
    const { container } = render(<Trades data={data(HISTORY_PREVIEW)} hidePending />)
    expect(cards(container)).toBe(HISTORY_PREVIEW)
    expect(container.querySelector('.af-tr-history-more')).toBeNull()
  })

  it('opens the full list when a ?trade= link points past the preview, so the link still lands', () => {
    window.history.replaceState(null, '', '/core/trades?league=l1&trade=tx-9')
    const { container } = render(<Trades data={data(12)} hidePending />)
    expect(cards(container)).toBe(12)
    expect(container.querySelector('[data-trade-id="tx-9"]')).not.toBeNull()
  })

  it('keeps the preview for a link to a trade already in it', () => {
    window.history.replaceState(null, '', '/core/trades?league=l1&trade=tx-2')
    const { container } = render(<Trades data={data(12)} hidePending />)
    expect(cards(container)).toBe(HISTORY_PREVIEW)
  })
})

describe('the chat bubble stays on screen while scrolling', () => {
  // Owner, 2026-12-20: "remove the hide-on-scroll for the chat bubble on phones". It slid away on a scroll
  // down from 2026-11-06; and a 2026-12-17 clearance hook nudged it above whatever passed under it.
  const dock = () => readFileSync(resolve(process.cwd(), 'components/core-app/comms/CommsDock.tsx'), 'utf8')
  const css = () => readFileSync(resolve(process.cwd(), 'components/core-app/af-comms.css'), 'utf8')

  it('the dock neither hides nor moves the bubble on scroll', () => {
    const src = dock()
    expect(src).not.toMatch(/^\s*data-scroll-hidden=/m)
    expect(src).not.toMatch(/^\s*(export )?function useHideOnScrollDown\(/m)
    expect(src).not.toMatch(/^\s*const \w+ = useHideOnScrollDown\(/m)
    expect(src).not.toMatch(/^\s*useLauncherClearance\(/m)
    expect(src).not.toMatch(/addEventListener\('scroll'/)
    const drag = readFileSync(resolve(process.cwd(), 'components/core-app/comms/useDraggableLauncher.ts'), 'utf8')
    expect(drag).not.toMatch(/addEventListener\('scroll'/)
  })

  it('no stylesheet slides the bubble away', () => {
    expect(css()).not.toMatch(/\.af-cm-launch\[data-scroll-hidden/)
  })
})
