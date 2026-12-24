/** @vitest-environment jsdom */
/**
 * 🛑 A PIRATE LEAGUE'S PLAYOFFS FINISHED AND ITS OWN SCREENS CROWNED NOBODY (2026-12-23 audit).
 *
 * The bracket, its rounds and the champion were all saved by the season engine. But the Standings screen read
 * the playoff runtime only for a "redraft identity", and a Pirate League (type `pirate`, or `keeper` / `best_ball`
 * with the `pirate` variant) is not one: its Playoffs view stayed on the PROJECTED bracket forever and no row
 * read "Champion". The Pirate home card named only a PAST season's champion, read from the renewal record.
 */
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { UserLeague } from '@/app/dashboard/types'

vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))
vi.mock('@/hooks/useVisibleRefresh', () => ({ useVisibleRefresh: () => undefined }))
vi.mock('@/components/ui/AppModal', () => ({
  AppModal: ({ open, title, children }: { open: boolean; title?: string; children: ReactNode }) =>
    open ? <div role="dialog" aria-label={title}>{children}</div> : null,
}))
vi.mock('@/components/pirate/PirateHome', () => ({ PirateHome: () => <p>deck</p> }))
vi.mock('@/components/pirate/PirateDeckPreview', () => ({ PirateDeckPreview: () => null }))

import { NativeStandingsScreen } from '@/components/league/native/screens/NativeStandingsScreen'
import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const base = { id: 'lg1', name: 'Black Flag', sport: 'NFL', season: 2026, currentWeek: 16, teamCount: 4, platform: 'manual', settings: { playoff_team_count: 2 } }
const leagueOf = (over: Record<string, unknown>) => ({ ...base, ...over }) as unknown as UserLeague

// The league page's ids (g-*) on the rows; the season's ids (s-*) beside them and in the runtime.
const row = (n: number, teamName: string, w: number) => ({ rosterId: `g-${n}`, seasonRosterId: `s-${n}`, teamName, wins: w, losses: 14 - w, ties: 0, pointsFor: 1000 + w, pointsAgainst: 900, rank: n })
const standings = { season: 2026, scoredWeeks: 14, viewerRosterId: 'g-2', standings: [row(1, 'One', 12), row(2, 'Two', 10), row(3, 'Three', 5), row(4, 'Four', 1)] }
const runtime = {
  playoffs: {
    seeds: [{ seed: 1, rosterId: 's-1', displayName: 'One' }, { seed: 2, rosterId: 's-2', displayName: 'Two' }],
    eliminatedRosterIds: ['s-3', 's-4'],
    bracket: {
      generated: true,
      championRosterId: 's-2',
      rounds: [{ roundId: 'f', roundNumber: 1, roundName: 'Championship', status: 'complete', matchups: [{ matchupId: 'm', homeRosterId: 's-1', awayRosterId: 's-2', homeSeed: 1, awaySeed: 2, homeScore: 99, awayScore: 101.5, winnerRosterId: 's-2', status: 'final' }] }],
    },
  },
}

function stubFetch(routes: Record<string, unknown>) {
  const fetchMock = vi.fn(async (url: string) => {
    const key = Object.keys(routes).find((k) => String(url).includes(k))
    return new Response(JSON.stringify(key ? routes[key] : { error: 'nope' }), { status: key ? 200 : 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const routes = { '/scoring/standings': standings, '/playoff-runtime': runtime, '/scoring/playoff-seeds': { seeds: [] } }
const askedForBracket = (fetchMock: ReturnType<typeof stubFetch>) => fetchMock.mock.calls.some(([url]) => String(url).includes('/playoff-runtime'))

const PIRATE_LEAGUES: Array<[string, Record<string, unknown>]> = [
  ['Pirate Redraft', { leagueType: 'pirate', leagueVariant: 'pirate', format: 'pirate' }],
  ['Pirate Keeper', { leagueType: 'keeper', leagueVariant: 'pirate', format: 'keeper' }],
  ['Pirate Best Ball', { leagueType: 'best_ball', leagueVariant: 'pirate', format: 'best_ball', bestBallMode: true }],
]

describe('Standings: a Pirate League’s playoffs', () => {
  it.each(PIRATE_LEAGUES)('%s: the title winner reads Champion, playoff teams Clinched, the rest Eliminated', async (_name, shape) => {
    stubFetch(routes)
    render(<NativeStandingsScreen league={leagueOf(shape)} isCommissioner={false} onSelectTab={() => {}} />)
    expect((await screen.findByTestId('native-standings-race-g-2')).textContent).toBe('Champion')
    expect(screen.getByTestId('native-standings-race-g-1').textContent).toBe('Clinched')
    expect(screen.getByTestId('native-standings-race-g-3').textContent).toBe('Eliminated')
    expect(screen.getByTestId('native-standings-race-g-4').textContent).toBe('Eliminated')
  })

  it.each(PIRATE_LEAGUES)('%s: the Playoffs view is the bracket that was played, not the projected one', async (_name, shape) => {
    stubFetch(routes)
    render(<NativeStandingsScreen league={leagueOf(shape)} isCommissioner={false} onSelectTab={() => {}} />)
    await screen.findByTestId('native-standings-race-g-2')
    fireEvent.click(screen.getByRole('button', { name: 'Playoffs' }))
    const bracket = await screen.findByTestId('redraft-playoff-bracket-view')
    expect(bracket.textContent).toContain('One')
    expect(bracket.textContent).toContain('101.5')
    expect(screen.getByText(/Bracket as generated for this league/)).toBeTruthy()
    expect(screen.queryByTestId('native-standings-projected-note')).toBeNull()
  })

  it.each(PIRATE_LEAGUES)('%s: the bracket crowns the champion once, in the final, and nobody else', async (_name, shape) => {
    // The champion also won a semifinal: that win is not the title.
    const semi = { roundId: 'sf', roundNumber: 1, roundName: 'Semifinals', status: 'complete', matchups: [
      { matchupId: 'sf1', homeRosterId: 's-1', awayRosterId: 's-4', homeSeed: 1, awaySeed: 4, homeScore: 90, awayScore: 80, winnerRosterId: 's-1', status: 'final' },
      { matchupId: 'sf2', homeRosterId: 's-2', awayRosterId: 's-3', homeSeed: 2, awaySeed: 3, homeScore: 88, awayScore: 70, winnerRosterId: 's-2', status: 'final' },
    ] }
    const final = { ...runtime.playoffs.bracket.rounds[0], roundNumber: 2 }
    stubFetch({ ...routes, '/playoff-runtime': { playoffs: { ...runtime.playoffs, bracket: { ...runtime.playoffs.bracket, rounds: [semi, final] } } } })
    render(<NativeStandingsScreen league={leagueOf(shape)} isCommissioner={false} onSelectTab={() => {}} />)
    await screen.findByTestId('native-standings-race-g-2')
    fireEvent.click(screen.getByRole('button', { name: 'Playoffs' }))
    await screen.findByTestId('redraft-playoff-bracket-view')
    const crowns = screen.getAllByRole('img', { name: 'Champion' })
    expect(crowns).toHaveLength(1)
    expect(crowns[0].closest('[data-champion]')?.textContent).toContain('Two')
    expect(crowns[0].closest('section')?.getAttribute('aria-label')).toBe('Championship')
  })

  it('[control] a final still being played crowns nobody', async () => {
    const round = runtime.playoffs.bracket.rounds[0]
    const live = { ...round, status: 'active', matchups: [{ ...round.matchups[0], winnerRosterId: null, status: 'live' }] }
    stubFetch({ ...routes, '/playoff-runtime': { playoffs: { ...runtime.playoffs, bracket: { generated: true, championRosterId: null, rounds: [live] } } } })
    render(<NativeStandingsScreen league={leagueOf(PIRATE_LEAGUES[0][1])} isCommissioner={false} onSelectTab={() => {}} />)
    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: 'Playoffs' }))
    await screen.findByTestId('redraft-playoff-bracket-view')
    expect(screen.queryByRole('img', { name: 'Champion' })).toBeNull()
  })

  it('[control] before the bracket exists the Playoffs view is still the projected one', async () => {
    stubFetch({ ...routes, '/playoff-runtime': { playoffs: { seeds: [], bracket: { generated: false, rounds: [] } } } })
    render(<NativeStandingsScreen league={leagueOf(PIRATE_LEAGUES[0][1])} isCommissioner={false} onSelectTab={() => {}} />)
    await screen.findByRole('table')
    expect(screen.queryByTestId('native-standings-race-g-2')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Playoffs' }))
    expect(await screen.findByTestId('native-standings-projected-note')).toBeTruthy()
  })

  it('[control] a keeper league that is not a Pirate League is unchanged: it does not ask for the bracket', async () => {
    const fetchMock = stubFetch(routes)
    render(<NativeStandingsScreen league={leagueOf({ leagueType: 'keeper', leagueVariant: 'keeper', format: 'keeper' })} isCommissioner={false} onSelectTab={() => {}} />)
    await screen.findByRole('table')
    expect(askedForBracket(fetchMock)).toBe(false)
    expect(screen.queryByTestId('native-standings-race-g-2')).toBeNull()
  })

  it('[control] an imported league carrying the pirate label has no AllFantasy bracket to ask for', async () => {
    const fetchMock = stubFetch(routes)
    render(<NativeStandingsScreen league={leagueOf({ platform: 'sleeper', leagueType: 'keeper', leagueVariant: 'pirate', format: 'keeper' })} isCommissioner={false} onSelectTab={() => {}} />)
    await screen.findByRole('table')
    expect(askedForBracket(fetchMock)).toBe(false)
  })
})

describe('Pirate home card: this season’s champion', () => {
  const mount = async (week: Record<string, unknown>, onSelectTab = vi.fn()) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ action: null, ...week }) })))
    window.localStorage.clear()
    render(<PirateActionLauncher leagueId="lg" primary="steal" live home onSelectTab={onSelectTab} />)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    return onSelectTab
  }

  it('names the champion as soon as the season has one, and opens the bracket', async () => {
    const onSelectTab = await mount({ champion: { season: 2026, championName: 'Black Pearl' }, previousChampion: { season: 2025, championName: 'Old Salt' } })
    const crown = screen.getByTestId('pirate-champion')
    expect(crown.textContent).toContain('2026 Pirate champion · Black Pearl')
    // One headline: last season's champion is in League history, not beside this one.
    expect(screen.queryByTestId('previous-pirate-champion')).toBeNull()
    fireEvent.click(crown)
    expect(onSelectTab).toHaveBeenCalledWith('standings')
  })

  it('[control] during the season it still names last season’s champion', async () => {
    const onSelectTab = await mount({ champion: null, previousChampion: { season: 2025, championName: 'Old Salt' } })
    expect(screen.queryByTestId('pirate-champion')).toBeNull()
    const previous = screen.getByTestId('previous-pirate-champion')
    expect(previous.textContent).toContain('2025 Pirate champion · Old Salt')
    fireEvent.click(previous)
    expect(onSelectTab).toHaveBeenCalledWith('legacy')
  })

  it('[control] a first season with no champion yet shows neither line', async () => {
    await mount({ champion: null, previousChampion: null })
    expect(screen.queryByTestId('pirate-champion')).toBeNull()
    expect(screen.queryByTestId('previous-pirate-champion')).toBeNull()
  })
})
