/**
 * The Matchup tab opens on the league's own week and draws the league's own games.
 *
 * It used to start on `league.currentWeek ?? 1`, read once on mount before the week had loaded, so it
 * sat on week 1 all season; and it paired a one-row-per-team list, which cannot draw a team that plays
 * twice in a week.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'

vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))

import { NativeMatchupScreen, startersWhoCannotPlay } from '@/components/league/native/screens/NativeMatchupScreen'
import { routeRefreshClaimed } from '@/components/core-app/routeRefreshClaim'

// The week has NOT loaded on the league object: exactly the state the page mounts the tab in.
const league = { id: 'lg1', name: 'Big League', sport: 'NBA', season: 2026, teamCount: 36, platform: 'manual', format: 'dynasty', settings: {} } as unknown as UserLeague

function stubFetch(routes: Record<string, (url: string) => unknown>) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url)
      const key = Object.keys(routes).find((k) => url.includes(k))
      const body = key ? routes[key](url) : null
      if (body && typeof body === 'object' && 'httpError' in body) return new Response(JSON.stringify({ error: (body as { httpError: string }).httpError }), { status: 404 })
      return new Response(JSON.stringify(body ?? {}), { status: key ? 200 : 404 })
    }),
  )
  return calls
}
afterEach(() => vi.unstubAllGlobals())

const slot = (name: string, pts: number) => ({
  playerId: name, name, position: 'PG', team: 'BOS', opponent: null, headshotUrl: null, currentPoints: pts, projectedPoints: 10, hasRealProjection: false,
  injuryStatus: null, newsBlurb: null, weatherSummary: null, gameStatus: 'final', gameLabel: 'Final', aiInsight: null,
})
const side = (rosterId: string, teamName: string, total: number, starters: unknown[]) => ({
  projectedTotalIncludesFallback: true, rosterId, teamName, avatarUrl: null, record: { wins: 1, losses: 0, ties: 0 }, winPct: 1,
  totalPoints: total, projectedTotal: 0, starters, remainingStarters: 0,
})
const insights = { matchupEdge: '', startSit: '', weather: '', injuryNews: '', swingPlayers: [], riskLevel: 'low', floorVsCeiling: '' }
const payload = (week: number, native: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  payload: {
    leagueId: 'lg1', season: 2026, week, sport: 'NBA', matchupStatus: 'final', conceptOverlay: null,
    left: side('rA', 'Aces', 681, [slot('Starter One', 400)]),
    right: side('rB', 'Bears', 718, [slot('Starter Two', 718)]),
    winProbabilityLeft: null, insights, partialData: false, refreshIntervalMs: 0,
    native: { scoreUnit: 'points', playerPointsAvailable: true, gameLabel: null, bye: false, otherGames: [], gameNumber: 1, gameCount: 1, ...native },
    ...over,
  },
})
const boardGame = (id: string, home: string, hp: number | null, away: string | null, ap: number | null, extra: Record<string, unknown> = {}) => ({
  id, kind: 'regular', label: null, status: hp == null ? 'upcoming' : 'final', mine: false,
  home: { rosterId: `${id}-h`, teamName: home, totalPoints: hp },
  away: away ? { rosterId: `${id}-a`, teamName: away, totalPoints: ap } : null,
  ...extra,
})

/** The current week reads "This week", and the eyebrow above it names the week (league page step 2, 2026-12-05). */
async function showsThisWeek(week: number) {
  await screen.findByRole('heading', { name: 'This week' })
  await waitFor(() => expect(document.querySelector('.nls-eyebrow')?.textContent ?? '').toMatch(new RegExp(`^Week ${week}(\\b|$)`)))
  return true
}

describe('NativeMatchupScreen on the league’s own season', () => {
  it('shows the photo, team crest and recorded points for a bench player in the lineup disclosure', async () => {
    const bench = { playerId: 'bench-1', name: 'Bench One', position: 'PG', team: 'BOS', points: 12, headshotUrl: 'https://example.test/bench.jpg', teamLogoUrl: 'https://example.test/crest.png' }
    stubFetch({
      '/matchup-center': () => payload(7, {}, { left: { ...side('rA', 'Aces', 681, [slot('Starter One', 400)]), bench: { players: [bench], total: 12 } } }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    await screen.findByTestId('matchup-bench')
    const button = document.querySelector('[aria-label="Open Bench One player card"]')
    expect(button).toBeTruthy()
    const row = button!.closest('li')!
    expect(row.querySelector('img:not(.nls-pavatar-crest)')?.getAttribute('src')).toBe(bench.headshotUrl)
    expect(row.querySelector('[data-testid="nls-pavatar-crest"]')?.getAttribute('src')).toBe(bench.teamLogoUrl)
    expect(row.querySelector('[data-testid="bench-points-bench-1"]')?.textContent).toBe('12.0')
  })

  it('jumps straight to any week from the week list', async () => {
    const calls = stubFetch({
      '/matchup-center': (u) => payload(Number(new URL(u, 'http://x').searchParams.get('week') ?? 7), {}),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    await showsThisWeek(7)
    const select = screen.getByTestId('matchup-week-select') as HTMLSelectElement
    expect(select.value).toBe('7')
    fireEvent.change(select, { target: { value: '2' } })
    expect(await screen.findByRole('heading', { name: 'Week 2' })).toBeTruthy()
    expect(calls.some((u) => u.includes('/matchup-center') && u.includes('week=2'))).toBe(true)
  })

  it('🛑 asks for no week on open, and shows the week the league is on', async () => {
    const calls = stubFetch({
      '/matchup-center': () => payload(7, {}),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [boardGame('g1', 'Aces', 681, 'Bears', 718, { mine: true }), boardGame('g2', 'Cubs', null, 'Ducks', null)] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    expect(await showsThisWeek(7)).toBe(true)
    // The two week reads (the screen also asks who manages each team, which has no week in it).
    const weekReads = calls.filter((u) => u.includes('/matchup-center') || u.includes('/scoring/matchups'))
    expect(weekReads.length).toBe(2)
    expect(calls.every((u) => !u.includes('week='))).toBe(true)

    // Sleeper pass 3 kept the league's games off this screen. League page step 2 (2026-12-05) puts them back only
    // behind a closed "Every matchup this week" door, so the screen still opens on your matchup alone.
    const board = screen.getByTestId('native-scoreboard')
    expect((board.closest('details') as HTMLDetailsElement | null)?.open).toBe(false)

    // Stepping back asks for the week before the one shown, not for week 0 or week 1.
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    await waitFor(() => expect(calls.some((u) => u.includes('week=6'))).toBe(true))
  })

  it('a team that plays twice in a week can open its second game', async () => {
    const calls = stubFetch({
      '/matchup-center': (url) =>
        url.includes('game=2')
          ? payload(3, { gameNumber: 2, gameCount: 2, otherGames: [boardGame('g1', 'Aces', 681, 'Bears', 718, { mine: true })] }, { right: side('rD', 'Ducks', 600, []) })
          : payload(3, { gameNumber: 1, gameCount: 2, otherGames: [boardGame('g5', 'Aces', 681, 'Ducks', 600, { mine: true })] }),
      '/scoring/matchups': () => ({ season: 2026, week: 3, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    const picker = await screen.findByTestId('native-matchup-games')
    expect(screen.getByText('Your games this week · 1 of 2')).toBeTruthy()
    expect(picker.querySelectorAll('button').length).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Game 2' }))
    await waitFor(() => expect(calls.some((u) => u.includes('game=2'))).toBe(true))
    expect(await screen.findByText('Your games this week · 2 of 2')).toBeTruthy()
  })

  it('a bye draws no score card for a game nobody plays', async () => {
    stubFetch({
      '/matchup-center': () => payload(4, { bye: true, gameCount: 0, gameNumber: 0 }, { matchupStatus: 'upcoming', right: side('bye', 'No opponent', 0, []) }),
      '/scoring/matchups': () => ({ season: 2026, week: 4, matchups: [], games: [boardGame('bye', 'Aces', null, null, null, { mine: true })] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    expect((await screen.findByTestId('native-matchup-no-game')).textContent).toBe('Your team has a bye in week 4.')
    expect(screen.queryByText('No opponent')).toBeNull()
    expect(document.querySelector('.nls-score')).toBeNull()
  })

  it('a category league draws categories won as whole numbers and no points beside a player', async () => {
    stubFetch({
      '/matchup-center': () => payload(2, { scoreUnit: 'categories', playerPointsAvailable: false }, { left: side('rA', 'Aces', 5, [slot('Starter One', 0)]), right: side('rB', 'Bears', 4, [slot('Starter Two', 0)]) }),
      '/scoring/matchups': () => ({ season: 2026, week: 2, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    const nums = await waitFor(() => {
      const el = document.querySelector('.nls-score-nums')
      if (!el) throw new Error('no score yet')
      return el
    })
    expect([...nums.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['5', '4'])
    expect([...document.querySelectorAll('.nls-pts')].map((e) => e.textContent)).toEqual(['—', '—'])
  })

  it.each([[28, 'easy'], [16, 'mid'], [5, 'tough']] as const)(
    'a starter with opponent rank %s shows the matchup tone, kickoff, forecast and projection', async (rank, tone) => {
    const wx = { indoors: false, symbol: '☔', conditionLabel: 'Rain', temperatureF: 46.6, windSpeedMph: 11, precipChancePct: 70 }
    const upcoming = { ...slot('Starter One', 0), gameStatus: 'upcoming', gameLabel: 'Scheduled', opponent: 'NYG', afProjectedPoints: 20.02, headshotUrl: 'https://example.test/h.jpg',
      outlook: { homeAway: 'away', kickoffTimeIso: '2026-11-22T18:00:00.000Z', opponentRank: { rank, of: 32, position: 'PG', allowedPerGame: 20.1, games: 10 }, teamLogoUrl: null, byeWeek: 7, weather: wx } }
    stubFetch({
      '/matchup-center': () => payload(7, {}, { matchupStatus: 'upcoming', left: side('rA', 'Aces', 0, [upcoming]), right: side('rB', 'Bears', 0, [slot('Starter Two', 12)]) }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    const chip = await screen.findByText('DEF #' + rank + ' vs PG')
    expect(chip.getAttribute('data-tone')).toBe(tone)
    expect(chip.getAttribute('title')).toContain('20.1 points allowed per game')
    const row = chip.closest('[role="row"]')!
    expect(row.textContent).toContain('☔ 47°F · 11 mph')
    expect(row.querySelector('.af-mu-game-opponent')?.textContent).toContain('@ NYG')
    await waitFor(() => expect(row.querySelector('.af-mu-half-game')?.textContent).toMatch(/\d+:\d{2}/))
    expect(row.querySelector('.af-mu-half-pts')?.textContent).toBe('20.0')
    expect(row.querySelectorAll('.af-mu-defense')).toHaveLength(1)
    expect(row.querySelectorAll('.af-mu-half-proj')).toHaveLength(0)
  })

  it('a team defense shows Sleeper’s projection, named, where the AF engine has none', async () => {
    const o = { homeAway: 'home', kickoffTimeIso: null, opponentRank: null, teamLogoUrl: null, byeWeek: null, weather: null }
    const def = { ...slot('Cardinals', 0), position: 'DEF', gameStatus: 'upcoming', afProjectedPoints: null, outlook: { ...o, providerProjection: { points: 6.4, source: 'sleeper' } } }
    const qb = { ...slot('Passer', 0), gameStatus: 'upcoming', afProjectedPoints: 20.02, outlook: { ...o, providerProjection: null } }
    stubFetch({
      '/matchup-center': () => payload(7, {}, { matchupStatus: 'upcoming', left: side('rA', 'Aces', 0, [def]), right: side('rB', 'Bears', 0, [qb]) }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    const label = await screen.findByText('Sleeper')
    const points = label.closest('.af-mu-half-pts')!
    expect(points.textContent).toContain('6.4')
    expect(points.closest('[role="row"]')?.querySelector('[data-align="right"] .af-mu-half-pts')?.textContent).toBe('20.0')
  })

  it('a commissioner with no team still sees the week’s games', async () => {
    stubFetch({
      '/matchup-center': () => ({ httpError: 'You have not claimed a team in this league yet, so there is no matchup to show.' }),
      '/scoring/matchups': () => ({ season: 2026, week: 9, matchups: [], games: [boardGame('g1', 'Aces', 101.5, 'Bears', 99)] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(await showsThisWeek(9)).toBe(true)
    expect(screen.getByTestId('native-scoreboard').textContent).toContain('101.5')
  })
})

/*
 * 🛑 During a live game this screen polls its own scores every 30s, and the league page re-rendered the
 * whole page on the server on the same beat (measured 2026-11-23, MNF). While the screen polls it claims
 * the route, and LeagueShell's timer stands down; it releases the claim the moment it stops.
 */
describe('NativeMatchupScreen owns the refresh while it polls', () => {
  it('claims the route while its own score polling runs, and releases it on unmount', async () => {
    stubFetch({
      '/matchup-center': () => payload(7, {}, { matchupStatus: 'live', refreshIntervalMs: 30_000 }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    expect(routeRefreshClaimed()).toBe(false)
    const view = render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    await showsThisWeek(7)
    await waitFor(() => expect(routeRefreshClaimed()).toBe(true))
    view.unmount()
    expect(routeRefreshClaimed()).toBe(false)
  })

  it('[control] a screen that is not polling (a final week, interval 0) does not claim it', async () => {
    stubFetch({
      '/matchup-center': () => payload(7, {}),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    const view = render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    await showsThisWeek(7)
    expect(routeRefreshClaimed()).toBe(false)
    view.unmount()
  })

  it('the league page timer checks the claim before re-rendering', () => {
    const shell = readFileSync(join(process.cwd(), 'app/league/[leagueId]/LeagueShell.tsx'), 'utf8')
    const timer = shell.slice(shell.indexOf('const interval = setInterval(() => {'), shell.indexOf('}, 30000)'))
    expect(timer).toMatch(/^\s*if \(routeRefreshClaimed\(\)\) return$/m)
    expect(timer.indexOf('routeRefreshClaimed()')).toBeLessThan(timer.indexOf('refresh()', timer.indexOf('routeRefreshClaimed()') + 25))
  })
})

/*
 * League page step 2, "This week" (simplify plan, owner 2026-12-05): one score, a "Set lineup" alert only when a
 * starter cannot play, and the starters and the week's games behind doors that stay open once opened.
 */
describe('This week', () => {
  afterEach(() => window.localStorage.clear())
  const upcoming = (name: string, extra: Record<string, unknown> = {}) => ({ ...slot(name, 0), gameStatus: 'upcoming', gameLabel: 'Sun 1:00 PM', opponent: 'NYG', ...extra })

  it('names the starters who cannot play, and only while their game has not started', () => {
    expect(
      startersWhoCannotPlay([
        upcoming('Hurt Guy', { injuryStatus: 'Out' }),
        upcoming('Bye Guy', { opponent: 'BYE' }),
        upcoming('Iffy Guy', { injuryStatus: 'Questionable' }),
        upcoming('Fine Guy'),
        { ...slot('Played Out', 0), injuryStatus: 'Out' },
        null,
      ] as never),
    ).toEqual(['Hurt Guy (OUT)', 'Bye Guy (bye)'])
  })

  it('asks for a lineup change only when a starter cannot play, and the button opens the lineup', async () => {
    stubFetch({
      '/matchup-center': () => payload(7, {}, { matchupStatus: 'upcoming', left: side('rA', 'Aces', 0, [upcoming('Hurt Guy', { injuryStatus: 'IR' }), upcoming('Fine Guy')]) }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    const onSelectTab = vi.fn()
    render(<NativeMatchupScreen league={league} onSelectTab={onSelectTab} />)
    const alert = await screen.findByTestId('matchup-cant-play')
    expect(alert.textContent).toContain('One of your starters can’t play this week.')
    expect(alert.textContent).toContain('Hurt Guy (IR)')
    fireEvent.click(screen.getByTestId('matchup-set-lineup'))
    expect(onSelectTab).toHaveBeenCalledWith('roster')
  })

  it('a quiet week shows just the score: no alert and no main button', async () => {
    stubFetch({
      '/matchup-center': () => payload(7, {}, { matchupStatus: 'upcoming', left: side('rA', 'Aces', 0, [upcoming('Fine Guy')]) }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    await showsThisWeek(7)
    expect(screen.queryByTestId('matchup-cant-play')).toBeNull()
    expect(screen.queryByTestId('matchup-set-lineup')).toBeNull()
  })

  it('another week is not "This week", and its alert does not show', async () => {
    stubFetch({
      '/matchup-center': (u) => payload(Number(new URL(u, 'http://x').searchParams.get('week') ?? 7), {}, { matchupStatus: 'upcoming', left: side('rA', 'Aces', 0, [upcoming('Hurt Guy', { injuryStatus: 'Out' })]) }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    await screen.findByTestId('matchup-cant-play')
    fireEvent.change(screen.getByTestId('matchup-week-select'), { target: { value: '9' } })
    expect(await screen.findByRole('heading', { name: 'Week 9' })).toBeTruthy()
    expect(screen.queryByTestId('matchup-cant-play')).toBeNull()
  })

  it('shows dynasty starters immediately even when the old disclosure was closed', async () => {
    window.localStorage.setItem('af-week-doors:lg1', '[]')
    stubFetch({
      '/matchup-center': () => payload(7, {}, {
        left: side('rA', 'Aces', 681, [{ ...slot('Starter One', 400), slotLabel: 'FLEX' }]),
        reserves: { irSlots: 1, taxiSlots: null, you: { ir: [{ id: 'r1', name: 'Reserved' }], taxi: [] }, opponent: { ir: [], taxi: [] } },
        headToHead: { wins: 1, losses: 0, ties: 0, meetings: [{ season: 2025, week: 2, you: 99, them: 90 }] },
      }),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [] }),
    })
    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    const row = (await screen.findByText('Starter One')).closest('.af-mu-board-row')!
    expect(row.closest('details')).toBeNull()
    expect(row.querySelector('.af-mu-slot')?.textContent).toBe('FLEX')
    expect(document.querySelectorAll('.af-mu-h2h .af-mu-team')).toHaveLength(2)
    expect(screen.getByText('Reserved')).toBeTruthy()
    expect(screen.getByText('Your history with them · Bears')).toBeTruthy()
    expect(screen.getByText('99.00 – 90.00')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit my lineup' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Waivers' })).toBeTruthy()
  })

  it('remembers lineup and game doors for non-dynasty leagues', async () => {
    const league = { id: 'lg1', name: 'Big League', sport: 'NBA', season: 2026, teamCount: 36, platform: 'manual', format: 'redraft', settings: {} } as unknown as UserLeague
    stubFetch({
      '/matchup-center': () => payload(7, {}),
      '/scoring/matchups': () => ({ season: 2026, week: 7, matchups: [], games: [boardGame('g1', 'Aces', 681, 'Bears', 718, { mine: true })] }),
    })
    const first = render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    const lineup = (await screen.findByTestId('matchup-door-lineup')) as HTMLDetailsElement
    const games = screen.getByTestId('matchup-door-games') as HTMLDetailsElement
    expect(lineup.querySelector('summary')?.textContent).toBe('Starters and bench')
    expect(games.querySelector('summary')?.textContent).toBe('Every matchup this week')
    expect(lineup.open).toBe(false)
    expect(games.open).toBe(false)
    expect(games.textContent).toContain('718.0')

    lineup.open = true
    fireEvent(lineup, new Event('toggle'))
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem('af-week-doors:lg1') ?? '[]')).toEqual(['lineup']))
    first.unmount()

    render(<NativeMatchupScreen league={league} onSelectTab={() => {}} />)
    await waitFor(() => expect((screen.getByTestId('matchup-door-lineup') as HTMLDetailsElement).open).toBe(true))
    expect((screen.getByTestId('matchup-door-games') as HTMLDetailsElement).open).toBe(false)
  })
})
