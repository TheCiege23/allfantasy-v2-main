import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({
  session: vi.fn(), league: vi.fn(), chart: vi.fn(), market: vi.fn(), search: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/trade-value-console/league-loader', () => ({ loadLeagueForTrade: mocks.league }))
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({ loadLeaguePlayerMetrics: mocks.chart }))
vi.mock('@/lib/fantasycalc-db', () => ({ getFantasyCalcValuesDbFirst: mocks.market }))
vi.mock('@/lib/data/players', () => ({ searchPlayers: mocks.search }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ success: true }), getClientIp: () => 'test' }))
vi.mock('@/lib/draft-sports-models/player-asset-resolver', () => ({ resolveHeadshotUrl: () => null }))

import { GET } from '@/app/api/trade-value/player-search/route'

const request = (query: string) => new NextRequest(`http://localhost/api/trade-value/player-search?${query}`)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.session.mockResolvedValue({ user: { id: 'viewer' } })
  mocks.league.mockResolvedValue({ id: 'l1', leagueSize: 16, sport: 'NFL', platform: 'sleeper' })
  mocks.chart.mockResolvedValue({ fcPlayers: [], nflCtx: { leagueValueBySleeperId: new Map() } })
  mocks.search.mockResolvedValue([])
  mocks.market.mockResolvedValue([])
})

describe('search prices use the analyzer basis', () => {
  it('uses the selected league chart and carries verified player identity', async () => {
    mocks.chart.mockResolvedValue({ sport: 'NFL', rows: [{ playerName: 'Test Receiver', position: 'WR', rosterPlayerId: 'p1', tradeValue: 9876 }] })
    const response = await GET(request('q=Test&sport=NFL&leagueId=l1'))
    expect(mocks.league).toHaveBeenCalledWith({ leagueId: 'l1', userId: 'viewer' })
    expect(mocks.chart).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'l1', searchName: 'Test' }))
    expect(mocks.market).not.toHaveBeenCalled()
    expect(await response.json()).toEqual([expect.objectContaining({
      value: 9876, playerId: 'p1', providerIdentity: { provider: 'sleeper', id: 'p1', position: 'WR' },
    })])
  })

  it('finds defenders on the league board without assigning them an offensive chart price', async () => {
    mocks.chart.mockResolvedValue({ sport: 'NFL', rows: [{ playerName: 'Test Defender', position: 'CB', tradeValue: 354, rosterPlayerId: 'd1' }] })
    const response = await GET(request('q=Defender&sport=NFL&leagueId=l1'))
    expect(await response.json()).toEqual([expect.objectContaining({ value: 354, source: 'allfantasy', playerId: 'd1' })])
  })

  it('🛑 shows the chart price for a player AllFantasy has too few recent trades for, as his grade will', async () => {
    mocks.league.mockResolvedValue({ id: 'l1', leagueSize: 10, sport: 'NFL', platform: 'sleeper', leagueType: 'redraft',
      settings: { scoring_settings: { rec: 0.5 }, roster_positions: ['QB', 'RB', 'WR', 'SUPER_FLEX'] } })
    mocks.chart.mockResolvedValue({ sport: 'NFL', rows: [
      { playerName: 'Test Receiver', position: 'WR', rosterPlayerId: '11', tradeValue: null },
      { playerName: 'Test Linebacker', position: 'LB', rosterPlayerId: '12', tradeValue: null },
    ] })
    mocks.market.mockResolvedValue([
      { player: { name: 'Test Receiver', position: 'WR', sleeperId: '11' }, value: 3000 },
      { player: { name: 'Wrong Position', position: 'WR', sleeperId: '12' }, value: 5000 },
    ])
    const rows = await (await GET(request('q=Test&sport=NFL&leagueId=l1'))).json()
    expect(rows[0]).toMatchObject({ value: 3000, valueUnit: 'market points', source: 'fantasycalc' })
    // An offensive chart row never prices a defender who shares its id.
    expect(rows[1]).toMatchObject({ value: null, source: 'allfantasy' })
    // The league's own chart: redraft, superflex, 10 teams, half PPR.
    expect(mocks.market).toHaveBeenCalledWith({ isDynasty: false, numQbs: 2, numTeams: 10, ppr: 0.5 }, expect.anything())
  })

  it('refuses league prices without authentication or membership instead of falling back to another chart', async () => {
    mocks.session.mockResolvedValue(null)
    expect((await GET(request('q=Test&sport=NFL&leagueId=l1'))).status).toBe(401)
    expect(mocks.chart).not.toHaveBeenCalled()
    mocks.session.mockResolvedValue({ user: { id: 'viewer' } })
    mocks.league.mockResolvedValue(null)
    expect((await GET(request('q=Test&sport=NFL&leagueId=l1'))).status).toBe(404)
  })

  it('agrees with grading: a non-NFL row carries no price, and says why', async () => {
    // Grading no longer converts `sports_players.dynasty_value` (a list position) into a price, so
    // search must not show one either — the picker and the verdict say the same thing.
    mocks.search.mockResolvedValue([
      { id: 'NCAAF:c1', name: 'Test Ranked', sport: 'NCAAF', position: 'QB', dynastyValue: 20 },
      { id: 'NCAAF:c2', name: 'Test Unranked', sport: 'NCAAF', position: 'RB', dynastyValue: 0 },
    ])
    const response = await GET(request('q=Test&sport=NCAAF'))
    expect(await response.json()).toEqual([
      expect.objectContaining({ value: null, unpricedReason: expect.objectContaining({ code: 'no_feed_for_sport' }) }),
      expect.objectContaining({ value: null, unpricedReason: expect.objectContaining({ code: 'no_feed_for_sport' }) }),
    ])
  })
})
