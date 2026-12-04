// @vitest-environment jsdom
/**
 * Best ball audit item A (2026-12-03): a native Classic Best Ball league cannot trade (owner's decision
 * 2026-11-07), yet the league page still showed "Trades" and "Trade ideas", the left rail a Trades button and a
 * trade-deadline row, and the This Week strip a deadline countdown. All four now follow the read model's
 * `transactions.trades === false` — and nothing else loses a tab.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ league: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findFirst: async () => h.league } } }))
vi.mock('@/lib/core-app/myTeamPulse', () => ({ getMyTeamPulse: async () => ({ needs: [], set: [] }) }))
vi.mock('@/lib/core-app/waivers', () => ({ resolveWaiverRules: async () => ({ processTime: { available: false } }) }))
vi.mock('@/components/decide/useProjectedStandings', () => ({ isPreseason: () => false, useProjectedStandings: () => null }))

import { bestBallTradesClosed, withoutClosedTradeTabs, TRADE_TAB_IDS } from '@/lib/bestball/bestBallTradeTabs'
import { LeagueInfoRail } from '@/components/decide/LeagueInfoRail'
import { GET as thisWeek } from '@/app/api/league/this-week/route'

/** What `POST /api/leagues` saves for Classic Best Ball (same fixture as best-ball-league-state.test.ts). */
const CLASSIC = {
  platform: 'manual', sport: 'NFL', leagueType: 'best_ball', leagueVariant: null, bestBallMode: true, guillotineMode: false,
  bestBallVariant: 'standard', bbMatchupFormat: 'h2h', bbWaiversEnabled: true, bbFaEnabled: true, bbTradesEnabled: false,
  settings: { best_ball_settings: { contestStructure: 'season_long', matchupFormat: 'h2h' }, trade_deadline: 11 },
}
const IMPORTED = { ...CLASSIC, platform: 'sleeper' }
const GUILLY = { ...CLASSIC, leagueType: 'guillotine', bestBallMode: false, guillotineMode: true, settings: { best_ball: true, trade_deadline: 11 } }
const REDRAFT = { ...CLASSIC, leagueType: 'redraft', bestBallMode: false, settings: { trade_deadline: 11 } }

const TABS = [{ id: 'decide' }, { id: 'trade_ideas' }, { id: 'roster' }, { id: 'waivers' }, { id: 'trades' }, { id: 'standings' }]

afterEach(cleanup)

describe('bestBallTradesClosed — only where best ball forbids trades', () => {
  it.each([
    ['native Classic Best Ball', CLASSIC, true],
    // The engine refuses these even when the column says on (tradeSettingsResolver), so the tabs follow the engine.
    ['native Classic Best Ball, trades column saved on', { ...CLASSIC, bbTradesEnabled: true }, true],
    ['imported best ball (its platform decides)', IMPORTED, false],
    ['Guilly + Best Ball (the Guilly trade rule decides)', GUILLY, false],
    ['redraft', REDRAFT, false],
  ])('%s → %s', (_label, league, closed) => {
    expect(bestBallTradesClosed(league)).toBe(closed)
  })
  it('a missing league is not closed', () => {
    expect(bestBallTradesClosed(null)).toBe(false)
  })
})

describe('withoutClosedTradeTabs', () => {
  it('drops Trades and Trade ideas, keeps everything else in order', () => {
    expect(withoutClosedTradeTabs(TABS, true).map((t) => t.id)).toEqual(['decide', 'roster', 'waivers', 'standings'])
    expect(TRADE_TAB_IDS).toEqual(['trades', 'trade_ideas'])
  })
  it('returns the same array untouched when trades are open', () => {
    expect(withoutClosedTradeTabs(TABS, false)).toBe(TABS)
  })
})

describe('LeagueInfoRail — shortcuts only to tabs the page has', () => {
  const league = { id: 'L1', name: 'BB', sport: 'NFL', scoring: 'PPR', tradeDeadlineWeek: 11, playoffStartWeek: 15, season: 2026 } as never
  const buttons = (c: HTMLElement) => [...c.querySelectorAll('.bdx-rail-nav button')].map((b) => b.textContent)

  it('no tabIds → every shortcut, as before', () => {
    const r = render(<LeagueInfoRail league={league} teams={[]} onOpenTab={() => {}} />)
    expect(buttons(r.container)).toEqual(['Decide', 'Trades', 'Waivers'])
    expect(r.container.textContent).toContain('Trade deadline')
  })
  it('a page without a Trades tab → no Trades button and no trade-deadline row', () => {
    const ids = new Set(withoutClosedTradeTabs(TABS, true).map((t) => t.id))
    const r = render(<LeagueInfoRail league={league} teams={[]} onOpenTab={() => {}} tabIds={ids} />)
    expect(buttons(r.container)).toEqual(['Decide', 'Waivers'])
    expect(r.container.textContent).not.toContain('Trade deadline')
  })
  it('a page without a Waivers tab → no Waivers button', () => {
    const r = render(<LeagueInfoRail league={league} teams={[]} onOpenTab={() => {}} tabIds={new Set(['decide', 'trades'])} />)
    expect(buttons(r.container)).toEqual(['Decide', 'Trades'])
  })
})

describe('/api/league/this-week — no deadline countdown where trades are forbidden', () => {
  const read = async (league: unknown) => {
    h.league = league
    const res = await thisWeek(new NextRequest('http://x/api/league/this-week?leagueId=L1'))
    return (await res.json()) as { tradeDeadline: unknown }
  }
  it('native Classic Best Ball with a stored trade_deadline → null', async () => {
    expect((await read(CLASSIC)).tradeDeadline).toBeNull()
  })
  it('redraft with the same stored trade_deadline → week 11', async () => {
    expect((await read(REDRAFT)).tradeDeadline).toEqual({ at: null, week: 11 })
  })
  it('imported best ball keeps its deadline', async () => {
    expect((await read(IMPORTED)).tradeDeadline).toEqual({ at: null, week: 11 })
  })
})
