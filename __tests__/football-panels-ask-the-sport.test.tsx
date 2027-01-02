/**
 * The league page's Sleeper panels (waiver bids, matchup center, trade finder, live roster, draft report, preseason
 * rankings) and the live draft's "best available" read football boards, by Sleeper number. None of them asked the league's sport, so on 2027-01-01 a 32-team NBA league said
 * "Top add: Jahmyr Gibbs · bid $6000", put its week 11 in football's week 17, called Bijan Robinson the best available
 * player in its draft, listed a punter on a manager's live roster, and graded JaVale McGee's pick on football points.
 *
 * Each case runs beside a football control, so a route that answered "not supported" to everyone fails here.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  league: { id: 'L1', platform: 'sleeper', platformLeagueId: '999' } as Record<string, unknown>,
  select: null as Record<string, unknown> | null,
  waiver: vi.fn(async () => ({ version: 1 })),
  matchup: vi.fn(async () => ({ version: 1, week: 17 })),
  finder: vi.fn(async () => ({ version: 1, proposals: [] })),
  report: vi.fn(async () => ({ version: 1, seasons: [] })),
  standings: vi.fn(async () => ({ version: 1, rows: [] })),
  context: vi.fn(async () => ({ season: '2026', roster: { starters: {} }, variant: {}, houseRules: {}, scoring: { idp: {} }, adpKeyLabel: 'ADP' })),
  board: vi.fn(async () => ({ players: { g: { playerId: 'g', name: 'Jahmyr Gibbs', position: 'RB', team: 'DET' } } })),
  values: vi.fn(async () => ({ mode: 'dynasty', faab: {} })),
}))

vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: vi.fn(async ({ select }: { select: Record<string, unknown> }) => { h.select = select; return h.league }) },
    userProfile: { findUnique: vi.fn(async () => ({ sleeperUserId: 'me' })) },
  },
}))
vi.mock('@/lib/league/leagueMemberWhere', () => ({ leagueMemberWhere: () => [] }))
vi.mock('@/lib/waiver-intel/waiverIntelService', () => ({ getWaiverIntel: h.waiver }))
vi.mock('@/lib/matchup-intel/matchupCenterService', () => ({ getMatchupCenter: h.matchup }))
vi.mock('@/lib/trade-intel/tradeFinderService', () => ({ getTradeFinder: h.finder }))
vi.mock('@/lib/decision-os/trade/leagueTradeGrader', () => ({ createLeagueTradeGrader: async () => null, gradeDeal: () => null }))
vi.mock('@/lib/league/chimmyHelperSwitches', () => ({ chimmyHelperOffResponse: async () => null }))
vi.mock('@/lib/core-app/corePaywall', () => ({ resolveCoreDepth: async () => ({ unlocked: true }) }))
vi.mock('@/lib/trade-finder/finderTaste', () => ({ finderTaste: (items: unknown[]) => ({ items, lock: null }) }))
vi.mock('@/lib/draft-intel/draftReportService', () => ({ getDraftReport: h.report }))
vi.mock('@/lib/projections/projectedStandingsService', () => ({ getProjectedStandings: h.standings }))
vi.mock('@/lib/sleeper/liveLeagueFeed', () => ({
  liveLeagueRosters: async () => [{ owner_id: 'me', players: ['g'] }],
  liveLeagueDrafts: async () => [],
  liveDraftPicks: async () => [],
}))
vi.mock('@/lib/league-context/leagueContextService', () => ({ getLeagueContext: h.context }))
vi.mock('@/lib/sports-data/sleeperMarketService', () => ({ getSeasonBoard: h.board, adpFor: () => 1.4, isIdp: () => false, isRookie: () => false }))
vi.mock('@/lib/trade-intel/marketValueService', () => ({ getMarketValues: h.values, playerValue: () => 12105 }))

const ROUTES = [
  ['waiver bids', () => import('@/app/api/league/waiver-intel/route'), h.waiver],
  ['matchup center', () => import('@/app/api/league/matchup-center/route'), h.matchup],
  ['trade finder', () => import('@/app/api/league/trade-finder/route'), h.finder],
  ['live roster', () => import('@/app/api/league/live-roster/route'), h.board],
  ['draft report', () => import('@/app/api/league/draft-report/route'), h.report],
  ['preseason rankings', () => import('@/app/api/league/projected-standings/route'), h.standings],
] as const

beforeEach(() => { vi.clearAllMocks(); h.select = null })

describe.each(ROUTES)('%s', (_name, load, service) => {
  const ask = async (sport: string | null) => {
    h.league = { id: 'L1', platform: 'sleeper', platformLeagueId: '999', sport }
    const { GET } = await load()
    return (await GET(new NextRequest('https://af.test/x?leagueId=L1'))).json()
  }

  it.each(['NBA', 'NHL', 'MLB', 'NCAAB'])('an imported %s league is not supported, and football is never read', async (sport) => {
    expect(await ask(sport)).toEqual({ supported: false, platform: 'sleeper' })
    expect(service).not.toHaveBeenCalled()
    // The sport has to be asked for: an unselected column reads as football.
    expect(h.select).toMatchObject({ sport: true })
  })

  it.each(['NFL', null])('[control] a football league (%s) still gets it', async (sport) => {
    expect(await ask(sport)).toMatchObject({ supported: true })
    expect(service).toHaveBeenCalledTimes(1)
  })
})

describe('the live draft’s best available', () => {
  const intel = async (sport?: string) => {
    const draft = { draft_id: 'd', league_id: 'L', status: 'drafting', type: 'snake', season: '2026', start_time: null, settings: { teams: 2, rounds: 2 }, ...(sport ? { sport } : {}) }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => (/\/(picks|traded_picks|users)$/.test(url) ? [] : draft) })))
    const { getDraftIntel } = await import('@/lib/draft-intel/sleeperDraftIntelService')
    const out = await getDraftIntel('d', null)
    vi.unstubAllGlobals()
    return out!
  }

  it('names no football player in an NBA draft, and does not report his missing board as a fault', async () => {
    const out = await intel('nba')
    expect(out.bestAvailable).toBeNull()
    expect(out.missing).not.toContain('market ADP board')
    expect(h.board).not.toHaveBeenCalled()
    expect(h.values).not.toHaveBeenCalled()
  })

  it.each(['nfl', undefined])('[control] a football draft (%s) still ranks them', async (sport) => {
    expect((await intel(sport)).bestAvailable?.players.map((p) => p.name)).toEqual(['Jahmyr Gibbs'])
  })
})
