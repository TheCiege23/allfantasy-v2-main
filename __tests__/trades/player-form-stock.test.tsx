// @vitest-environment jsdom
/**
 * Player stock outside the NFL, owner's decision 2026-11-30: RECENT FORM. Before: the arrow existed only for NFL
 * players in Sleeper leagues (30-day market value); every NBA, NHL and MLB player had none. Now those sports get an
 * arrow from his recent games against his EARLIER games this season, scored under the league's own rules, read from
 * the stored nightly form blob — and it is labelled "Form", never "value".
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const m = vi.hoisted(() => ({
  blob: null as unknown,
  scoringMode: 'points',
  scorer: (stats: { pts: number }) => stats.pts,
  scored: [] as unknown[],
  bridgeRoster: vi.fn(),
  bridgeImported: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/projections/dailySportFormStore', () => ({ readDailySportForm: vi.fn(async () => m.blob) }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ buildLeagueStatScorer: (league: unknown) => { m.scored.push(league); return m.scorer } }))
vi.mock('@/lib/category-scoring/leagueScoringType', () => ({ readScoringType: () => ({ mode: m.scoringMode }) }))
vi.mock('@/lib/redraft/rosterGameLogIdBridge', () => ({ bridgeRosterIdsToGameLogIds: m.bridgeRoster }))
vi.mock('@/lib/redraft/importedGameLogIdBridge', () => ({ bridgeImportedGameLogIds: m.bridgeImported }))

import { formDirection } from '@/lib/trade-intel/playerFormDirection'
import { resolvePlayerForm } from '@/lib/trade-intel/playerForm'
import { StockMark, stockFormLabel } from '@/components/core-app/screens/TradeAssetPicker'

const bridge = (pairs: Array<[string, string]>) => ({ gameLogIds: pairs.map(([g]) => g), rosterIdFor: (g: string) => new Map(pairs).get(g), ambiguous: [] })

beforeEach(() => {
  m.scoringMode = 'points'
  // Hot: last 10 games 30 pts each (300), earlier 10 games 20 each (200). Cold: 10 recent at 15, earlier 10 at 25.
  m.blob = { sport: 'NBA', season: 2026, players: {
    'g-hot': { pos: 'SF', ss: { pts: 500 }, sg: 20, rs: { pts: 300 }, rg: 10 },
    'g-cold': { pos: 'PG', ss: { pts: 400 }, sg: 20, rs: { pts: 150 }, rg: 10 },
    'g-new': { pos: 'C', ss: { pts: 120 }, sg: 6, rs: { pts: 100 }, rg: 5 },
  } }
  m.bridgeRoster.mockReset().mockResolvedValue(bridge([['g-hot', '114'], ['g-cold', '1262'], ['g-new', '1695']]))
  m.bridgeImported.mockReset().mockResolvedValue(bridge([['g-hot', 'sl-1']]))
})
afterEach(cleanup)

describe('the direction rule', () => {
  it('compares recent games with the EARLIER games, not the season average that contains them', () => {
    expect(formDirection({ recentPoints: 300, recentGames: 10, seasonPoints: 500, seasonGames: 20 }))
      .toEqual({ direction: 'up', recentPerGame: 30, earlierPerGame: 20, recentGames: 10 })
  })
  it('a small move is steady; too few earlier games is no reading at all', () => {
    expect(formDirection({ recentPoints: 210, recentGames: 10, seasonPoints: 410, seasonGames: 20 })?.direction).toBe('flat')
    expect(formDirection({ recentPoints: 100, recentGames: 5, seasonPoints: 120, seasonGames: 6 })).toBeNull()
  })
})

describe('the loader', () => {
  it('reads the stored form under the league’s scoring, keyed back to the roster ids', async () => {
    const out = await resolvePlayerForm({ sport: 'NBA', platform: 'manual', settings: {}, rosterIds: ['114', '1262', '1695'] })
    expect(out.get('114')?.direction).toBe('up')
    expect(out.get('1262')?.direction).toBe('down')
    expect(out.has('1695')).toBe(false)
  })
  it('a Sleeper league goes through the imported-id bridge', async () => {
    const out = await resolvePlayerForm({ sport: 'NBA', platform: 'sleeper', settings: {}, rosterIds: ['sl-1'] })
    expect(m.bridgeImported).toHaveBeenCalledWith({ provider: 'sleeper', sport: 'NBA', rosterIds: ['sl-1'] })
    expect(out.get('sl-1')?.direction).toBe('up')
  })
  it('an imported league is scored by its host’s rules, and has no arrow where the host scores categories', async () => {
    const yahoo = (scoring_type: string) => ({ sport: 'NBA', platform: 'yahoo', settings: { yahoo_settings: { scoring_type } }, rosterIds: ['114'] })
    m.scored.length = 0
    expect((await resolvePlayerForm(yahoo('headpoint'))).get('114')?.direction).toBe('up')
    expect(m.scored).toEqual([expect.objectContaining({ sport: 'NBA', platform: 'yahoo', settings: { yahoo_settings: { scoring_type: 'headpoint' } } })])
    expect((await resolvePlayerForm(yahoo('head'))).size).toBe(0)
  })
  it('no arrow in a categories league, or in a sport with no stored form (NFL keeps its market arrow)', async () => {
    m.scoringMode = 'categories'
    expect((await resolvePlayerForm({ sport: 'NBA', platform: 'manual', settings: {}, rosterIds: ['114'] })).size).toBe(0)
    m.scoringMode = 'points'
    expect((await resolvePlayerForm({ sport: 'NFL', platform: 'manual', settings: {}, rosterIds: ['114'] })).size).toBe(0)
  })
})

describe('the trade rosters route uses it outside the NFL', () => {
  it('fills stock from form, marked as form, only when there is no market reading', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('app/api/leagues/[leagueId]/trades/rosters/route.ts', 'utf8')
    expect(src).toMatch(/league\?\.sport !== 'NFL' && rosterIds\.length\s*\?\s*resolvePlayerForm\(/)
    expect(src).toMatch(/player\.stockBasis = 'form'/)
  })
})

describe('the arrow says form, never value', () => {
  it('names the rates and the games', () => {
    expect(stockFormLabel('up', { recentPerGame: 30, earlierPerGame: 20, games: 10 }, 'en-US'))
      .toBe('Form up: 30 pts/game over the last 10 games, 20 before')
    const view = render(<StockMark stock="down" basis="form" form={{ recentPerGame: 15, earlierPerGame: 25, games: 10 }} />)
    const mark = view.container.querySelector('.af-tc-stock')!
    expect(mark.getAttribute('aria-label')).toMatch(/^Form down: 15 pts\/game/)
    expect(mark.getAttribute('aria-label')).not.toMatch(/30-day value/)
  })
  it('CONTROL: a market arrow still reads as 30-day value', () => {
    const view = render(<StockMark stock="up" delta={900} />)
    expect(view.container.querySelector('.af-tc-stock')!.getAttribute('aria-label')).toMatch(/^30-day value up/)
  })
})
