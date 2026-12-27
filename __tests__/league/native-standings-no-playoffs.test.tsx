/**
 * The Standings screen of a league hosted here whose season has no playoffs (2026-12-26). A season-total best ball
 * league read "Standings & playoffs", with a Playoffs view that held an empty bracket and "Teams 0", and an empty
 * "Playoff odds" column. It now says "Standings" and shows only the table. The league below still carries an old
 * playoff size and a bye in its settings, so the playoff line and the BYE chip are proven gone too.
 */
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'

vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))

import { NativeStandingsScreen } from '@/components/league/native/screens/NativeStandingsScreen'
import { buildNativeLeagueNavigation } from '@/lib/league/nativeLeagueNavigation'

const leagueOf = (over: Record<string, unknown> = {}) =>
  ({
    id: 'lg-bb', name: 'Season Total', sport: 'NFL', season: 2026, currentWeek: 5, teamCount: 4, platform: 'allfantasy',
    format: 'best_ball', leagueType: 'best_ball', bestBallMode: true, playoffStartWeek: null,
    settings: {
      playoff_team_count: 2,
      first_round_byes: 1,
      best_ball_settings: { matchupFormat: 'cumulative', playoffFormat: 'none', playoffTeams: 0 },
    },
    ...over,
  }) as unknown as UserLeague

const row = (id: string, name: string, pointsFor: number, rank: number) => ({
  rosterId: id, teamName: name, wins: 0, losses: 0, ties: 0, pointsFor, pointsAgainst: 0, rank, streak: null, allPlay: null,
})
const standings = (noPlayoffs?: boolean) => ({
  season: 2026,
  scoredWeeks: 4,
  viewerRosterId: 'r2',
  ...(noPlayoffs === undefined ? {} : { noPlayoffs }),
  standings: [row('r1', 'Alpha', 700, 1), row('r2', 'Bravo', 600, 2), row('r3', 'Charlie', 500, 3), row('r4', 'Delta', 400, 4)],
})

function stubFetch(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const key = Object.keys(routes).find((k) => url.includes(k))
      if (!key) return new Response(JSON.stringify({ error: 'nope' }), { status: 404 })
      const value = routes[key]
      return value instanceof Promise ? value : new Response(JSON.stringify(value), { status: 200 })
    }),
  )
}
afterEach(() => vi.unstubAllGlobals())

const show = (league: UserLeague) => render(<NativeStandingsScreen league={league} isCommissioner onSelectTab={() => {}} />)
const headers = async () => within(await screen.findByRole('table')).getAllByRole('columnheader').map((h) => h.textContent)

describe('a league with no playoffs', () => {
  it('🛑 is titled "Standings", with no Playoffs view, line, bye or odds', async () => {
    stubFetch({ '/scoring/standings': standings(true), '/season-forecast': { teamForecasts: null }, '/scoring/playoff-seeds': { seeds: [] } })
    const { container } = show(leagueOf())
    expect(await headers()).toEqual(['#', 'Team', 'W–L', 'PF', 'PA', 'Strk'])
    expect(screen.getByRole('heading', { name: 'Standings' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Standings view' })).toBeNull()
    expect(screen.queryByText('BYE')).toBeNull()
    expect(container.querySelector('[data-cut]')).toBeNull()
    expect(container.textContent).not.toMatch(/playoff odds|playoff cut|Standings & playoffs/i)
    expect(screen.getByText(/There are no playoffs: the points leader wins the league\./)).toBeTruthy()
  })

  it('never flashes the old title while the standings load', () => {
    stubFetch({ '/scoring/standings': new Promise(() => {}) })
    show(leagueOf())
    expect(screen.getByRole('heading', { name: 'Standings' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Playoffs' })).toBeNull()
  })

  it('a head-to-head one says who wins: the best record', async () => {
    stubFetch({ '/scoring/standings': standings(true) })
    show(leagueOf({ settings: { best_ball_settings: { matchupFormat: 'h2h', playoffFormat: 'none', playoffTeams: 0 } } }))
    expect(await screen.findByText(/There are no playoffs: the best record wins the league\./)).toBeTruthy()
  })

  it('keeps its Playoffs view when the season already has a bracket (the server says so)', async () => {
    stubFetch({ '/scoring/standings': standings(false) })
    show(leagueOf())
    expect(await headers()).toContain('Playoff odds')
    expect(screen.getByRole('heading', { name: 'Standings & playoffs' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Playoffs' }))
    expect(screen.getByText('Playoff format')).toBeTruthy()
  })
})

describe('[control] a league that has playoffs', () => {
  it.each([[false], [undefined]])('keeps the title, the Playoffs view, the bye and the odds column (server answer: %s)', async (flag) => {
    stubFetch({ '/scoring/standings': standings(flag), '/season-forecast': { teamForecasts: null }, '/scoring/playoff-seeds': { seeds: [] } })
    show(leagueOf({ format: 'redraft', leagueType: 'redraft', bestBallMode: false, settings: { playoff_team_count: 2, first_round_byes: 1 } }))
    expect(await headers()).toContain('Playoff odds')
    expect(screen.getByRole('heading', { name: 'Standings & playoffs' })).toBeTruthy()
    expect(screen.getByText('BYE')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Playoffs' }))
    expect(screen.getByText('Playoff format')).toBeTruthy()
  })
})

describe('the League tab names the page the same way', () => {
  const tabs = ['matchup', 'roster', 'standings', 'best_ball'].map((id) => ({ id, label: id }))
  const labels = (noPlayoffs?: boolean) =>
    buildNativeLeagueNavigation(tabs, true, false, undefined, { draftDone: true, noPlayoffs }).flatMap((g) =>
      g.items.flatMap((t) => t.children.map((c) => c.label)),
    )
  it('🛑 "Standings" with no playoffs', () => {
    expect(labels(true)).toContain('Standings')
    expect(labels(true)).not.toContain('Standings & playoffs')
  })
  it('[control] "Standings & playoffs" otherwise', () => {
    expect(labels()).toContain('Standings & playoffs')
  })
})
