// @vitest-environment jsdom
/**
 * The Season Hub's schedule panel (2026-12-25).
 *
 * The hub asked for the schedule as an editor would. A Zombie league or a league played on another platform is refused
 * that way, and the hub threw the reason away and said "Complete the draft or ask the commissioner to generate the
 * schedule", which is wrong for both. It only shows the schedule, so it asks to read it, as the Schedule tab does.
 */
import React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nothing = vi.hoisted(() => () => null)
vi.mock('@/lib/hooks/useRedraftStream', () => ({ useRedraftStream: () => undefined }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/MatchupView', () => ({ MatchupView: nothing }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/RosterManager', () => ({ RosterManager: nothing }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/StandingsView', () => ({ StandingsView: nothing }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/TradeCenter', () => ({ TradeCenter: nothing }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/WaiverCenter', () => ({ WaiverCenter: nothing }))
vi.mock('@/components/idp/IDPWaiverSection', () => ({ IDPWaiverSection: nothing }))
vi.mock('@/components/league/PlayoffSeriesStrip', () => ({ PlayoffSeriesStrip: nothing }))
vi.mock('@/components/redraft-premium', () => ({
  LeagueDashboardPremiumShells: nothing,
  MatchupPremiumShells: nothing,
  TeamPagePremiumShells: nothing,
  TradePremiumShells: nothing,
  WaiverPremiumShells: nothing,
}))

import { RedraftTab } from '@/app/league/[leagueId]/tabs/RedraftTab'

const season = { id: 'season-1', leagueId: 'lg', season: 2026, sport: 'NBA', status: 'active', currentWeek: 2, rosters: [{ id: 'a', teamName: 'Home' }, { id: 'b', teamName: 'Away' }] }
const schedule = {
  leagueId: 'lg', season: 2026, currentWeek: 2, status: 'active', generated: true, locked: true, readOnly: true, teams: [],
  regularSeasonWeeks: 2, playoffStartWeek: null, validationIssues: [], standings: [],
  playoffQualificationSnapshot: { playoffTeamCount: 0, seeds: [], bubbleRosterIds: [], tiebreakers: [] },
  weeks: [1, 2].map((week) => ({
    week, status: 'open', locked: false, isCurrent: week === 2, byeRosterIds: [],
    matchups: [{ id: `m${week}`, week, slot: 1, type: 'regular', homeRosterId: 'a', awayRosterId: 'b', homeName: `Home ${week}`, awayName: `Away ${week}`, homeDivisionName: null, awayDivisionName: null, divisionGame: false, bye: false, status: 'scheduled', homeScore: null, awayScore: null }],
  })),
}

let scheduleAnswer: { status: number; body: unknown }
const asked: string[] = []
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  asked.length = 0
  scheduleAnswer = { status: 200, body: { schedule } }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    if (url.startsWith('/api/redraft/schedule')) return json(scheduleAnswer.body, scheduleAnswer.status)
    if (url.startsWith('/api/redraft/season')) return json({ season })
    return json({}, 404)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Season Hub schedule', () => {
  it('🛑 asks to read the schedule, so weeks a format sets itself are shown', async () => {
    render(<RedraftTab leagueId="lg" />)
    expect(await screen.findByText('Home 2')).toBeTruthy()
    const url = asked.find((u) => u.startsWith('/api/redraft/schedule'))!
    expect(new URL(url, 'http://x').searchParams.get('readOnly')).toBe('1')
    // An unplayed game has no score yet.
    expect(screen.getByTestId('redraft-schedule-matchup').textContent).toContain('vs')
  })

  it('🛑 a refusal is explained in the server’s words', async () => {
    scheduleAnswer = { status: 409, body: { error: "We do not have this league's schedule. You can see it on Sleeper.", code: 'schedule_on_platform' } }
    render(<RedraftTab leagueId="lg" />)
    await waitFor(() => expect(screen.getByTestId('redraft-schedule-empty').textContent).toBe("We do not have this league's schedule. You can see it on Sleeper."))
  })

  it('[control] a failed request keeps the general message, never the raw error', async () => {
    scheduleAnswer = { status: 500, body: { error: 'connection refused at 10.0.0.1' } }
    render(<RedraftTab leagueId="lg" />)
    await waitFor(() => expect(asked.some((u) => u.startsWith('/api/redraft/schedule'))).toBe(true))
    const panel = await screen.findByTestId('redraft-schedule-empty')
    expect(panel.textContent).toContain('Schedule runtime is not available yet')
    expect(panel.textContent).not.toContain('10.0.0.1')
  })
})
