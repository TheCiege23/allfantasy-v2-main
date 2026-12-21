/**
 * The Chop page tells the truth in the weeks the live chop line cannot (guillotine audit, 2026-12-02):
 *   - a no-chop week, and a double-chop week before kickoff, use the week's SCHEDULED chop count — it fell
 *     straight to 1, so a no-chop week read "the lowest score gets chopped" with a team on the block;
 *   - the page refreshes itself while open — it fetched once and froze all Sunday;
 *   - a best ball league offers no "Set lineup";
 *   - a past week of a roto league is labelled as roto, and the rules show the whole chop schedule.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock('@/components/guillotine/GuillotineAIPanel', () => ({ GuillotineAIPanel: () => <div /> }))
vi.mock('@/components/guillotine/GuillotineChopAnimation', () => ({ GuillotineChopAnimation: () => null }))
vi.mock('@/components/scenario-explainer/WhatDoINeed', () => ({ ChopExplainerBlock: () => null }))
vi.mock('@/lib/guillotine/chopPreviewLoad', () => ({ loadChopPreview: vi.fn() }))

import { GuillotineHome, GUILLOTINE_HOME_REFRESH_MS } from '@/components/guillotine/GuillotineHome'
import { boardFromHistoryWeek, boardFromNativeSummary } from '@/lib/guillotine/survivalBoardModel'
import { guillotineRuleRows } from '@/components/guillotine/guillotineHomeModel'
import { clearChopWatchCache, loadChopPlan } from '@/lib/guillotine/chopWatchLoad'
import type { ChopPreview } from '@/lib/guillotine/chopPreview'

const field = [{ rosterId: 'a', displayName: 'Alpha' }, { rosterId: 'me', displayName: 'Mine' }, { rosterId: 'b', displayName: 'Bravo' }, { rosterId: 'z', displayName: 'Zulu' }]
const config = (over: Record<string, unknown> = {}) => ({
  eliminationStartWeek: 1, eliminationEndWeek: 24, teamsPerChop: 1, tiebreakerOrder: ['bench_points'], dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run', ...over,
})
const summary = (over: Record<string, unknown> = {}) => ({
  leagueId: 'L', weekOrPeriod: 7, choppedThisWeek: [], survivalStandings: [], dangerTiers: [], recentChopEvents: [],
  assets: { leagueImage: '', introVideo: '' }, myRosterId: 'me', field, chopWatch: null, outlook: null,
  home: { season: 2026, scores: {}, teamCount: 4, aliveCount: 4, chopped: [], nextChopAt: null, chopLabel: null, history: { weeks: [], teams: [] } },
  config: config(), ...over,
})

describe('the chop count when there is no live line yet', () => {
  it('🛑 a no-chop week: nobody on the block, and the page says no one is chopped', () => {
    const board = boardFromNativeSummary(summary({ chopPlan: { week: 7, chopCount: 0 } }) as never)
    expect(board.chopCount).toBe(0)
    expect(board.rows.filter((r) => r.tier === 'chop_zone')).toEqual([])
    expect(board.headline).toBe('No chop this week')
    expect(board.choppingBlock).toEqual([])
  })

  it('🛑 a double-chop week before kickoff says two teams go', () => {
    const board = boardFromNativeSummary(summary({ chopPlan: { week: 7, chopCount: 2 } }) as never)
    expect(board.chopCount).toBe(2)
    expect(board.detail).toMatch(/2 teams get chopped this week/)
  })

  it('with no plan at all it falls back to the league rule, not to 1', () => {
    expect(boardFromNativeSummary(summary({ config: config({ teamsPerChop: 3 }) }) as never).chopCount).toBe(3)
  })

  it('the live line still wins when there is one', () => {
    const board = boardFromNativeSummary(summary({ chopPlan: { week: 7, chopCount: 2 }, chopWatch: { week: 7, chopCount: 1, chopLine: 50 } }) as never)
    expect(board.chopCount).toBe(1)
  })
})

describe('loadChopPlan reads the chop preview', () => {
  const preview = (over: Partial<ChopPreview>): ChopPreview => ({
    week: 7, weekState: 'live', outcome: 'chop', headline: '', chopCount: 2, rows: [], chopLine: null, tiebreak: null,
    faab: null, release: null, announcement: null, notes: [], blockers: [], ...over,
  } as ChopPreview)
  beforeEach(() => clearChopWatchCache())

  it('a chop week: its scheduled count, before anyone scores', async () => {
    expect(await loadChopPlan('L1', 7, { loadPreview: async () => preview({}) })).toEqual({ week: 7, chopCount: 2 })
  })
  it('a no-chop week: 0', async () => {
    expect(await loadChopPlan('L2', 7, { loadPreview: async () => preview({ outcome: 'no_chop_week' as never, chopCount: 0 }) })).toEqual({ week: 7, chopCount: 0 })
  })
  it('a week before the first chop: 0', async () => {
    expect(await loadChopPlan('L3', 3, { loadPreview: async () => preview({ week: 7, outcome: 'before_first_chop' as never }) })).toEqual({ week: 3, chopCount: 0 })
  })
  it('the first week of a two-week period is answered by that period', async () => {
    expect(await loadChopPlan('L4', 6, { loadPreview: async () => preview({ week: 7, periodWeeks: 2 }) })).toEqual({ week: 7, chopCount: 2 })
  })
  it('no preview: null, never a guess', async () => {
    expect(await loadChopPlan('L5', 7, { loadPreview: async () => ({ error: 'no season' }) })).toBeNull()
  })
})

describe('roto and the schedule, in words', () => {
  const history = {
    weeks: [{ week: 3, chopLine: 4 }],
    teams: [
      { rosterId: 'a', name: 'Alpha', choppedWeek: null, path: [{ week: 3, points: 9, chopped: false, margin: 5 }] },
      { rosterId: 'z', name: 'Zulu', choppedWeek: 3, path: [{ week: 3, points: 4, chopped: true, margin: 0 }] },
    ],
  }
  it('🛑 a past roto week is roto totals, not points', () => {
    expect(boardFromHistoryWeek(history as never, 3, { roto: true })!.roto).toBe(true)
    expect(boardFromHistoryWeek(history as never, 3, {})!.roto).toBe(false)
  })

  it('🛑 the rules show a double chop in week 10, not "1 team each week"', () => {
    const rows = guillotineRuleRows({ ...config(), scheduleLines: ['From week 1: 1 team a week.', 'Week 10: 2 teams chopped.', 'After each chop, every surviving team gets $10 more FAAB.'] })
    expect(rows.find((r) => r.label === 'Chopped each week')!.value).toEqual(['From week 1: 1 team a week.', 'Week 10: 2 teams chopped.'])
    expect(guillotineRuleRows({ ...config(), scheduleLines: ['From week 1: 1 team a week.'] }).find((r) => r.label === 'Chopped each week')!.value).toBe('1 team')
  })

  it('a roto league\'s danger margin is roto points', () => {
    expect(guillotineRuleRows({ ...config(), chopScoring: 'roto' }).find((r) => r.label === 'Danger tier')!.value).toBe('Within 10 roto points of the chop line')
  })
})

describe('the Chop page itself', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const mount = (body: unknown) => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => body }))
    vi.stubGlobal('fetch', fetchMock)
    render(<GuillotineHome leagueId="L" sport="NBA" leagueName="NBA guilly" />)
    return fetchMock
  }

  it('🛑 best ball: no "Set lineup" (the lineup sets itself); waivers lead', async () => {
    mount(summary({ config: config({ bestBall: true }) }))
    await screen.findByTestId('guilly-survival-board')
    expect(screen.queryByText('Set lineup')).toBeNull()
    expect(screen.getByText('Waivers')).toBeTruthy()
  })

  it('a league that sets lineups still offers "Set lineup"', async () => {
    mount(summary())
    await screen.findByTestId('guilly-survival-board')
    expect(screen.getByText('Set lineup')).toBeTruthy()
  })

  it('🛑 the page re-reads the chop line every minute while it is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const fetchMock = mount(summary())
    await screen.findByTestId('guilly-survival-board')
    const before = fetchMock.mock.calls.length
    await act(async () => { vi.advanceTimersByTime(GUILLOTINE_HOME_REFRESH_MS) })
    expect(fetchMock.mock.calls.length).toBe(before + 1)
  })
})
