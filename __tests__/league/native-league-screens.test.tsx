/** Native league screens (handoff 2026-10-11 §3, part B): render against mocked DB-route responses. */
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'

vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))
vi.mock('@/hooks/useVisibleRefresh', () => ({ useVisibleRefresh: () => undefined }))
vi.mock('@/app/league/[leagueId]/tabs/ProposeTradeModal', () => ({ ProposeTradeModal: ({ open, counterTradeId }: { open: boolean; counterTradeId?: string | null }) => (open ? <div data-testid="builder">{counterTradeId ?? "new"}</div> : null) }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }))

import { NativeStandingsScreen } from '@/components/league/native/screens/NativeStandingsScreen'
import { NativeMatchupScreen } from '@/components/league/native/screens/NativeMatchupScreen'
import { HISTORY_FILTER_MIN, NativeTradesScreen } from '@/components/league/native/screens/NativeTradesScreen'

const league = {
  id: 'lg1',
  name: 'Blah',
  sport: 'NFL',
  season: 2026,
  currentWeek: 5,
  teamCount: 4,
  platform: 'allfantasy',
  format: 'redraft',
  settings: { playoff_team_count: 2, first_round_byes: 1, toilet_bowl_enabled: true },
  playoffStartWeek: 15,
} as unknown as UserLeague

type Routes = Record<string, unknown>
function stubFetch(routes: Routes) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const key = Object.keys(routes).find((k) => url.includes(k))
      if (!key) return new Response(JSON.stringify({ error: 'nope' }), { status: 404 })
      return new Response(JSON.stringify(routes[key]), { status: 200 })
    }),
  )
  return calls
}

beforeEach(() => vi.useRealTimers())
afterEach(() => vi.unstubAllGlobals())

const standings = {
  season: 2026,
  scoredWeeks: 4,
  viewerRosterId: 'r2',
  standings: [
    { rosterId: 'r1', teamName: 'Open Team 9', wins: 4, losses: 0, ties: 0, pointsFor: 512.3, pointsAgainst: 401.7, rank: 1, streak: 'W4', allPlay: '14-2' },
    { rosterId: 'r2', teamName: "TheCiege26's Team", wins: 3, losses: 1, ties: 0, pointsFor: 478.6, pointsAgainst: 420.2, rank: 2, streak: 'W2', allPlay: '10-6' },
    { rosterId: 'r3', teamName: 'Open Team 5', wins: 1, losses: 3, ties: 0, pointsFor: 600, pointsAgainst: 433.9, rank: 3, streak: 'L1', allPlay: '15-1' },
    { rosterId: 'r4', teamName: 'Open Team 4', wins: 0, losses: 4, ties: 0, pointsFor: 377, pointsAgainst: 497.3, rank: 4, streak: 'L4', allPlay: '1-15' },
  ],
}

describe('NativeStandingsScreen', () => {
  it('server order, playoff cut, viewer row, bye chip and stored odds', async () => {
    const calls = stubFetch({
      '/scoring/standings': standings,
      '/season-forecast': { teamForecasts: [{ teamId: 'r2', playoffProbability: 81, byeProbability: 44 }] },
      '/scoring/playoff-seeds': { seeds: [] },
    })
    render(<NativeStandingsScreen league={league} isCommissioner onSelectTab={() => {}} />)
    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.querySelector('strong')?.textContent)).toEqual(['Open Team 9', "TheCiege26's Team", 'Open Team 5', 'Open Team 4'])
    expect(rows[1].getAttribute('data-viewer')).toBe('true')
    expect(rows[2].getAttribute('data-cut')).toBe('true')
    expect(within(rows[0]).getByText('BYE')).toBeTruthy()
    expect(within(rows[1]).getByText('81%')).toBeTruthy()
    // Sleeper pass 4: no "Your path" card (the odds column says it); the playoff format sits with the Playoffs view.
    expect(screen.queryByText(/44% for a bye/)).toBeNull()
    expect(screen.queryByText('Toilet bowl')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Playoffs' }))
    expect(screen.getByText('2 · 1 byes')).toBeTruthy()
    expect(screen.getByText('15 – 15')).toBeTruthy()
    expect(screen.getByText('Toilet bowl')).toBeTruthy()
    // GET only: the screen never triggers a forecast run.
    expect(calls.every((c) => !c.init?.method || c.init.method === 'GET')).toBe(true)
  })

  it('two views only, Standings and Playoffs; Power rankings is gone (Sleeper pass 4)', async () => {
    stubFetch({ '/scoring/standings': standings, '/season-forecast': { teamForecasts: null }, '/scoring/playoff-seeds': { seeds: [] } })
    render(<NativeStandingsScreen league={league} isCommissioner={false} onSelectTab={() => {}} />)
    await screen.findByRole('table')
    const views = within(screen.getByRole('group', { name: 'Standings view' })).getAllByRole('button').map((b) => b.textContent)
    expect(views).toEqual(['Standings', 'Playoffs'])
  })
})

const slot = (name: string, position: string, pts: number, status: 'final' | 'live' | 'upcoming', label: string) => ({
  playerId: name, name, position, team: 'PHI', opponent: null, headshotUrl: null, currentPoints: pts, projectedPoints: pts, hasRealProjection: true,
  injuryStatus: null, newsBlurb: null, weatherSummary: null, gameStatus: status, gameLabel: label, aiInsight: null,
})
const side = (rosterId: string, teamName: string, total: number, starters: unknown[]) => ({
  projectedTotalIncludesFallback: false, rosterId, teamName, avatarUrl: null, record: { wins: 3, losses: 1, ties: 0 }, winPct: 0.75,
  totalPoints: total, projectedTotal: total + 10, starters, remainingStarters: 3,
})

describe('NativeMatchupScreen', () => {
  const payload = {
    leagueId: 'lg1', season: 2026, week: 5, sport: 'NFL', matchupStatus: 'live', conceptOverlay: null,
    left: side('r2', "TheCiege26's Team", 112.4, [slot('Jalen Hurts', 'QB', 24.6, 'final', 'Final'), slot('Kyren Williams', 'RB', 0, 'upcoming', 'Sun 8:20 PM')]),
    right: side('r9', 'Sunday Scaries', 98.7, [slot('Josh Allen', 'QB', 21.3, 'final', 'Final'), { ...slot('Derrick Henry', 'RB', 11.6, 'live', 'Q3 9:14'), opponent: 'KC' }]),
    winProbabilityLeft: 0.71,
    insights: { matchupEdge: 'edge', startSit: 'Start Rashid Shaheed if Nacua sits.', weather: '', injuryNews: '', swingPlayers: [], riskLevel: 'low', floorVsCeiling: '' },
    partialData: false, refreshIntervalMs: 0,
  }
  it('score header, AF win prob and slot rows; no Chimmy card or league scoreboard (Sleeper pass 3)', async () => {
    const calls = stubFetch({
      '/matchup-center': { payload },
      '/scoring/matchups': { matchups: [
        { rosterId: 'r1', teamName: 'Open Team 2', totalPoints: 104.1, opponentRosterId: 'r3' },
        { rosterId: 'r3', teamName: 'Open Team 9', totalPoints: 97.6, opponentRosterId: 'r1' },
        { rosterId: 'r2', teamName: "TheCiege26's Team", totalPoints: 112.4, opponentRosterId: 'r9' },
        { rosterId: 'r9', teamName: 'Sunday Scaries', totalPoints: 98.7, opponentRosterId: 'r2' },
      ] },
    })
    const onSelectTab = vi.fn()
    render(<NativeMatchupScreen league={league} onSelectTab={onSelectTab} />)
    // The header only: the league scoreboard is the League tab's now.
    expect((await screen.findAllByText('112.4')).length).toBe(1)
    expect(screen.getByText('71%')).toBeTruthy()
    expect(screen.getByText(/proj 122.4 – 108.7/)).toBeTruthy()
    expect(screen.queryByText('Start Rashid Shaheed if Nacua sits.')).toBeNull()
    // Kyren yet to play vs Henry 11.6: Henry leads (good); Kyren shows "—", not "0.0", and is not "bad".
    expect(screen.getByText('11.6').getAttribute('data-pts')).toBe('good')
    expect(screen.queryByText('0.0')).toBeNull()
    expect(document.querySelector('.nls-board')).toBeNull()
    expect(screen.queryByRole('button', { name: 'League scoreboard' })).toBeNull()
    // The clock and the opponent are separate pieces, so a phone can show the clock alone (2026-12-02).
    const henryLine = screen.getByText('Q3 9:14').parentElement!
    expect(screen.getByText('Q3 9:14').hasAttribute('data-clock')).toBe(true)
    expect(henryLine.querySelector('[data-vs]')?.textContent).toBe(' · vs KC')
    fireEvent.click(screen.getByRole('button', { name: 'Edit my lineup' }))
    expect(onSelectTab).toHaveBeenCalledWith('roster')
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    await waitFor(() => expect(calls.some((c) => c.url.includes('week=4'))).toBe(true))
  })
})

describe('NativeMatchupScreen before the draft', () => {
  it('offers Draft HQ instead of presenting an empty score', () => {
    const onSelectTab = vi.fn()
    render(<NativeMatchupScreen league={{ ...league, lifecycleState: 'setup' }} onSelectTab={onSelectTab} />)
    expect(screen.getByText('Your season starts with the draft')).toBeTruthy()
    expect(screen.queryByLabelText('Score')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Draft HQ' }))
    expect(onSelectTab).toHaveBeenCalledWith('draft')
  })
})

describe('NativeTradesScreen', () => {
  it('incoming offer shows THE grade and accepts through the existing route', async () => {
    const offer = {
      id: 't1', direction: 'incoming', partnerName: 'Open Team 5', timestamp: new Date().toISOString(), status: 'pending', viewerIsReceiver: true,
      sent: [{ id: 'a', label: 'Jahmyr Gibbs', sublabel: 'RB · DET', headshotUrl: null, accent: 'teal' }],
      received: [{ id: 'b', label: 'Drake London', sublabel: 'WR · ATL', headshotUrl: null, accent: 'teal' }],
      leagueGrade: { graded: true, letter: 'C', partnerLetter: 'B', percentDiff: -4, label: 'Even', sideAdvantage: 'even', action: 'counter', recommendation: 'Close; ask for a bench piece.', giveValue: 14, getValue: 13 },
      dealGrades: { teams: [
        { rosterId: 'you', grade: { graded: true, letter: 'C', partnerLetter: 'B', label: 'Even', giveValue: 14, getValue: 13 } },
        { rosterId: 'them', grade: { graded: true, letter: 'B', partnerLetter: 'C', label: 'Even', giveValue: 13, getValue: 14 } },
      ] },
    }
    const calls = stubFetch({ '/api/league/trades-panel': { activeTrades: [offer], historyTrades: [], tradeBlock: [{ id: 'x', playerId: 'p', name: 'Trey McBride', position: 'TE', team: 'ARI', ownerName: 'Open Team 9' }] }, '/trades/t1/accept': { ok: true } })
    render(<NativeTradesScreen league={league} teams={[]} />)
    // The deal in one sentence, then a letter for each team (2026-12-23).
    expect((await screen.findByTestId('trade-sentence')).textContent).toBe('Open Team 5 offers Drake London for your Jahmyr Gibbs.')
    const letters = within(screen.getByTestId('team-letters')).getAllByRole('listitem').map((li) => li.textContent)
    expect(letters[0]).toMatch(/^For you.*C/)
    expect(letters[1]).toMatch(/^For them.*B/)
    // The block is tiles: position and team, a short name, and whose block it is.
    const tile = screen.getByRole('button', { name: /Trey McBride, TE ARI, listed by Open Team 9/ })
    expect(tile.textContent).toContain('T. McBride')
    expect(tile.textContent).toContain('Open Team 9')
    // One row: Accept and Decline; Counter and Ask Chimmy behind More (polish pass, 2026-12-01).
    const more = screen.getByTestId('trade-offer-more')
    expect(within(more).getByRole('button', { name: 'Counter' })).toBeTruthy()
    expect(within(more).getByRole('button', { name: 'Ask Chimmy' })).toBeTruthy()
    expect(within(more).queryByRole('button', { name: 'Accept' })).toBeNull()
    fireEvent.click(within(more).getByRole('button', { name: 'Counter' }))
    expect(screen.getByTestId('builder').textContent).toBe('t1')
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/trades/t1/accept') && c.init?.method === 'POST')).toBe(true))
  })

  it('open offers and history show player media and one stat with extra assets expandable', async () => {
    const ts = new Date(Date.now() - 3 * 86_400_000).toISOString()
    const player = (id: string, label: string) => ({
      id, label, playerId: id, headshotUrl: '/headshot.png', team: 'DET', teamLogoUrl: '/crest.png',
      seasonStatsSummary: ['RUSH YDS/G 92.3', 'REC/G 3.1'],
    })
    const mine = { id: 'o1', direction: 'outgoing', partnerName: 'Open Team 5', timestamp: ts, status: 'pending', viewerIsProposer: true, sent: [player('p1', 'Jahmyr Gibbs')], received: [player('p2', 'Drake London'), player('p3', 'Puka Nacua'), player('p4', 'Sam LaPorta'), player('p5', 'Jake Ferguson')] }
    const done = { id: 'h1', direction: 'complete', partnerName: 'Open Team 9', proposerName: 'Open Team 9', receiverName: 'Open Team 4', timestamp: ts, status: 'rejected', sent: [player('p6', 'Bijan Robinson')], received: [player('p7', 'Ja\'Marr Chase')] }
    stubFetch({ '/api/league/trades-panel': { activeTrades: [mine], historyTrades: [done], tradeBlock: [] } })
    render(<NativeTradesScreen league={league} teams={[]} />)
    const offer = await screen.findByRole('listitem', { name: /^To Open Team 5:/ })
    expect(within(offer).getByText('You give')).toBeTruthy()
    const asset = within(offer).getByText('J. Gibbs').closest('li')!
    expect(within(asset).getByText('RUSH YDS/G 92.3')).toBeTruthy()
    expect(asset.querySelector('img[src="/headshot.png"]')).toBeTruthy()
    expect(asset.querySelector('img[src="/crest.png"]')).toBeTruthy()
    expect(within(asset).queryByText('REC/G 3.1')).toBeNull()
    const more = within(offer).getByText('+1 more')
    const extra = more.closest('details')!
    expect(extra.open).toBe(false)
    fireEvent.click(more)
    expect(extra.open).toBe(true)
    expect(within(extra).getByText('Jake Ferguson')).toBeTruthy()
    const row = screen.getByTestId('trade-history-row')
    expect(within(row).getByText('Open Team 9 gets')).toBeTruthy()
    expect(within(row).getByText('B. Robinson')).toBeTruthy()
    expect(within(row).getAllByText('RUSH YDS/G 92.3')).toHaveLength(2)
    expect(within(row).getByText('Declined')).toBeTruthy()
    // One finished trade: nothing to sort.
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull()
  })

  it('shows the history filter once there are enough finished trades to sort', async () => {
    const ts = new Date().toISOString()
    const rows = Array.from({ length: HISTORY_FILTER_MIN }, (_, i) => ({ id: `h${i}`, direction: 'complete', partnerName: 'X', timestamp: ts, status: i % 2 ? 'rejected' : 'processed', sent: [], received: [] }))
    stubFetch({ '/api/league/trades-panel': { activeTrades: [], historyTrades: rows, tradeBlock: [] } })
    render(<NativeTradesScreen league={league} teams={[]} />)
    expect(await screen.findByRole('group', { name: 'Show' })).toBeTruthy()
  })

  it('opens the builder from one place: "Propose a trade", with no "Build a trade" card repeating it (2026-11-24)', async () => {
    stubFetch({ '/api/league/trades-panel': { activeTrades: [], historyTrades: [], tradeBlock: [] } })
    render(<NativeTradesScreen league={league} teams={[]} />)
    // No trades: the left column says so and offers the builder; the header button is the other way in.
    expect(await screen.findByText('No active trades yet.')).toBeTruthy()
    expect(screen.queryByText('Build a trade')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open trade builder' })).toBeNull()
    const proposes = screen.getAllByRole('button', { name: 'Propose a trade' })
    expect(proposes).toHaveLength(2)
    fireEvent.click(proposes[1]!)
    expect(screen.getByTestId('builder').textContent).toBe('new')
    expect(screen.getByText('Nobody has listed a player yet.')).toBeTruthy()
  })
})
