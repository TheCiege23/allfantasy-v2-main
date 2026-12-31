import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

vi.mock('@/components/core-app/highlights/PlayerRecentClips', () => ({ default: () => null }))
vi.mock('@/components/core-app/player-card/PlayerHighlights', () => ({ default: () => null }))
vi.mock('@/components/core-app/player-card/PlayerValueHistoryChart', () => ({ PlayerValueHistoryChart: () => null }))

import PlayerCardSheet from '@/components/core-app/player-card/PlayerCardSheet'
import type { PlayerCardData } from '@/lib/core-app/playerCard'

/*
 * The trade stock panel on the player card (owner, 2026-12-30): in the header, on every sport, drawn only when there is
 * something to say. Its button opens trades this reader may already see, never anyone else's.
 */

const NO = (reason: string) => ({ available: false as const, reason })
const STOCK = { move: 'up' as const, trades: 52, sport: 'NFL', book: 'DYNASTY:SUPERFLEX' }
const TRADE = { transactionId: 't1', platform: 'sleeper', leagueName: 'My League', tradeDate: null, acquired: ['Sample Back'], sent: ['Other Back'], picks: [] }

function card(over: Record<string, unknown> = {}): PlayerCardData {
  return {
    context: 'universal',
    player: { externalId: 'sleeper:9', sleeperId: '9', sport: 'NFL', name: 'Sample Back', position: 'RB', team: 'MIA', number: 28, imageUrl: null },
    bio: { age: 25, height: null, weight: null, yearsExp: 3, college: null },
    market: NO('none'), ownership: NO('none'), schedule: NO('none'), byeWeek: null, trades: NO('none'), comps: NO('none'), news: NO('none'),
    injury: NO('none'), injuryFeed: NO('none'), insight: null, league: null,
    ...over,
  } as unknown as PlayerCardData
}
const show = (data: PlayerCardData) =>
  render(<PlayerCardSheet subject={{ sport: 'NFL', sleeperId: '9', name: 'Sample Back' }} data={data} status="ready" onClose={() => {}} onOpen={() => {}} />)

describe('trade stock on the player card', () => {
  it('sits in the header with the direction in words, not colour alone', () => {
    show(card({ tradeStock: STOCK }))
    const panel = screen.getByRole('region', { name: 'Trade stock' })
    expect(screen.getByTestId('player-card-hero').contains(panel)).toBe(true)
    expect(panel.textContent).toContain('Rising')
    expect(panel.textContent).toContain('Managers pay more than they did two months ago.')
    expect(panel.textContent).toContain('52 trades in the last 12 weeks, in dynasty superflex leagues.')
  })

  it('no trades on file: no panel, and nothing explains why', () => {
    show(card())
    expect(screen.queryByTestId('player-card-trade-stock')).toBeNull()
    expect(screen.queryByText(/trade stock/i)).toBeNull()
  })

  it('no button when this reader has no trades of theirs to open', () => {
    show(card({ tradeStock: STOCK }))
    expect(screen.queryByTestId('player-card-trade-stock-see')).toBeNull()
  })

  it('the button opens the History tab, which lists their own leagues', () => {
    show(card({ tradeStock: STOCK, trades: { available: true, data: [TRADE] }, market: { available: true, data: { value: 1, overallRank: 1, positionRank: 1, delta: null, basis: '' } } }))
    fireEvent.click(screen.getByRole('button', { name: "See your leagues' trades" }))
    expect(screen.getByTestId('player-card-tab-history').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(screen.getByTestId('player-card-tab-history'))
    expect(screen.getByText(/My League/)).toBeTruthy()
  })

  it('AF Pro locked: the direction stays, and there is no button to a locked list', () => {
    show(card({ tradeStock: STOCK, trades: NO('Trade history is part of AF Pro.'), depth: { unlocked: false, planName: 'AF Pro' } }))
    expect(screen.getByText('Rising')).toBeTruthy()
    expect(screen.queryByTestId('player-card-trade-stock-see')).toBeNull()
  })

  it('basketball: a plain count, no direction', () => {
    show(card({ tradeStock: { move: null, trades: 6, sport: 'NBA', book: 'ALL' } }))
    const panel = screen.getByTestId('player-card-trade-stock')
    expect(panel.textContent).toContain('6 trades')
    expect(panel.textContent).not.toMatch(/rising|falling|big move/i)
    expect(panel.querySelector('svg')).toBeNull()
  })
})
