import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The home and My Team must name the same player for a spot, with the same points.
 *
 * Seen live on 2027-01-01. Home read the provider's own projection, and its generic points when the league's rules could
 * not score it, while My Team reads AllFantasy's weekly line under the league's own rules. So home said +7.5 for a
 * linebacker My Team had at 2.4, and named a different receiver in another league. It also looked at one spot at a time,
 * so it could not say "move your FLEX to WR". Both now ask the same function (`optimizeLineup`) with the same points.
 */
const sleeper = vi.hoisted(() => vi.fn())
const H = vi.hoisted(() => ({
  players: [] as Array<[id: string, name: string, position: string, team: string]>,
  out: [] as string[],
  settings: {} as Record<string, unknown>,
  roster: null as null | Record<string, unknown>,
  games: [] as Array<Record<string, unknown>>,
  provider: {} as Record<string, number>,
  lines: new Map<string, Record<string, unknown>>(),
}))
vi.mock('@/lib/trade-intel/sleeperTradeSync', () => ({ sleeperGet: sleeper }))
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/injuries/injurySyncState', () => ({ readInjurySyncFreshness: async () => null }))
vi.mock('@/lib/core-app/afIntelligenceViewer', () => ({ viewerHasAfIntelligence: async () => false }))
vi.mock('@/lib/af-projections/nflLeagueWeek', () => ({ loadAfNflWeek: async () => H.lines }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findMany: async () => [{ id: 'lg', settings: H.settings }] },
  guillotineRosterState: { findMany: async () => [] },
  guillotineElimination: { findMany: async () => [] },
  leagueTeam: { findMany: async () => [{ leagueId: 'lg', platformUserId: 'owner', externalId: '3', teamName: 'Mine' }] },
  roster: { findMany: async () => (H.roster ? [{ id: 'r', leagueId: 'lg', playerData: H.roster }] : []) },
  sportsGame: { findMany: async () => H.games },
  sportsPlayer: { findMany: async () => H.players.map(([sleeperId, name, position, team]) => ({ sleeperId, name, position, team, sport: 'NFL', imageUrl: null })) },
  sportsInjury: { findMany: async () => H.players.filter(([id]) => H.out.includes(id)).map(([, playerName, position, team]) => ({ playerName, position, team, status: 'Out', description: 'Knee', date: new Date('2026-12-31T12:00:00Z') })) },
  playerValueSnapshot: { findMany: async () => [] },
  // ESPN numbers its players itself. A team defense has no match here, as in production.
  playerIdentityMap: { findMany: async () => H.players.filter(([, , position]) => position !== 'DEF').map(([id]) => ({ espnId: `e-${id}`, sleeperId: id })) },
  fantasyProjection: {
    findFirst: async () => ({ season: '2026', week: 17 }),
    findMany: async () => Object.entries(H.provider).map(([playerId, projectedPoints]) => ({ playerId, projectedPoints, stats: {}, source: 'sleeper' })),
  },
} }))
import { getDash34Data } from '@/lib/core-app/dash34'
import { forgetSleeperWeeksForTests } from '@/lib/core-app/currentSleeperRoster'

const NOW = new Date('2027-01-02T07:00:00Z')
const SATURDAY = new Date('2027-01-02T21:30:00Z')
const SUNDAY = new Date('2027-01-03T18:00:00Z')
const game = (homeTeam: string, awayTeam: string, startTime: Date, week = 17) => ({ homeTeam, awayTeam, startTime, week })
const line = (id: string, componentStats: Record<string, number>) => [id, { key: id, playerId: id, name: id, position: null, team: null, weekGames: 1, componentStats, projectedPoints: 0, source: 'allfantasy' }] as const
/** `points` under a league that pays 0.1 a yard. */
const yards = (points: Record<string, number>) => new Map(Object.entries(points).map(([id, n]) => line(id, { rec_yd: n * 10 })))
const SCORING = { rec_yd: 0.1, idp_tkl_solo: 0.8 }

async function fixes(platform: string, starters: string[], bench: string[], slots: string[] | null, slotById?: Record<string, string>) {
  H.settings = { scoring_settings: SCORING, ...(slots ? { roster_positions: [...slots, 'BN', 'BN', 'BN'] } : {}) }
  const lineup = { players: [...starters.filter((id) => id !== '0'), ...bench], reserve: [], taxi: [], starters }
  H.roster = { ...lineup, ...(slotById ? { starter_slot_by_id: slotById } : {}) }
  sleeper.mockImplementation(async (path: string) =>
    path.endsWith('/rosters') ? [{ roster_id: 3, owner_id: 'owner', ...lineup }]
      : path.endsWith('/matchups/17') ? [{ roster_id: 3, matchup_id: 1, starters }]
        : { status: 'post_season', settings: { leg: 17 }, roster_positions: [...(slots ?? []), 'BN', 'BN', 'BN'] })
  const league = [{ id: 'lg', name: 'Title game', platform, platformLeagueId: 'src', sport: 'NFL', status: 'post_season', season: 2026 }]
  const data = await getDash34Data('user', league as never, NOW)
  return data.allLeagues![0]!.fixes ?? []
}
const say = (list: Awaited<ReturnType<typeof fixes>>) => list.map((f) => `${f.slot}: ${f.start?.name ?? 'nobody'} ${f.start?.points ?? '-'} for ${f.sit?.name ?? 'nobody'}${[f.slide, ...(f.then ?? [])].flatMap((m) => (m ? [`, ${m.name} to ${m.toSlot}`] : [])).join('')}`)

beforeEach(() => {
  sleeper.mockReset()
  forgetSleeperWeeksForTests()
  H.roster = null
  H.out = []
  H.provider = {}
  H.games = [game('Buffalo Bills', 'New York Jets', SUNDAY), game('Houston Texans', 'Tennessee Titans', SATURDAY)]
})

describe('home gives My Team’s answer', () => {
  it('prices a defender by the league’s own rules, not the provider’s generic points', async () => {
    H.players = [['safety', 'Hurt Safety', 'S', 'BUF'], ['backer', 'Bench Backer', 'LB', 'NYJ']]
    H.out = ['safety']
    H.provider = { backer: 7.5 }
    H.lines = new Map([line('backer', { idp_tkl_solo: 3 })])
    expect(say(await fixes('sleeper', ['safety'], ['backer'], ['IDP_FLEX']))).toEqual(['IDP_FLEX: Bench Backer 2.4 for Hurt Safety'])
  })

  it('names the receiver My Team projects highest, not the one the provider does', async () => {
    H.players = [['wr', 'Hurt Receiver', 'WR', 'BUF'], ['a', 'Provider Pick', 'WR', 'NYJ'], ['b', 'League Pick', 'WR', 'NYJ']]
    H.out = ['wr']
    H.provider = { a: 12, b: 9 }
    H.lines = yards({ a: 8.1, b: 9.2 })
    expect(say(await fixes('sleeper', ['wr'], ['a', 'b'], ['WR']))).toEqual(['WR: League Pick 9.2 for Hurt Receiver'])
  })

  it('fills two spots at ESPN, which sends no list of spots, with a defense that has no projection beside them', async () => {
    H.players = [['qb', 'Quarterback', 'QB', 'BUF'], ['rb', 'Hurt Back', 'RB', 'BUF'], ['flex', 'Hurt Flex', 'WR', 'NYJ'], ['def', 'Some Defense', 'DEF', 'BUF'], ['allgeier', 'Second Back', 'RB', 'NYJ'], ['allen', 'First Back', 'RB', 'NYJ']]
    H.out = ['rb', 'flex']
    H.lines = yards({ qb: 20, rb: 9, flex: 12, allgeier: 10.8, allen: 11.8 })
    const list = await fixes('espn', ['e-qb', 'e-rb', 'e-flex', 'e-def'], ['e-allgeier', 'e-allen'], null, { 'e-qb': 'QB', 'e-rb': 'RB', 'e-flex': 'FLEX', 'e-def': 'D/ST' })
    expect(list.map((f) => [f.sit?.name, f.start?.name, f.start?.points])).toEqual([['Hurt Back', 'First Back', 11.8], ['Hurt Flex', 'Second Back', 10.8]])
  })

  it('moves the flex starter, offers the kicker with no projection, and locks at the first game among them', async () => {
    H.players = [['rb', 'Running Back', 'RB', 'BUF'], ['wr', 'Hurt Receiver', 'WR', 'BUF'], ['flex', 'Flex Receiver', 'WR', 'HOU'], ['def', 'Some Defense', 'DEF', 'BUF'], ['bench', 'Bench Back', 'RB', 'NYJ'], ['low', 'Low Receiver', 'WR', 'NYJ'], ['k', 'Bench Kicker', 'K', 'NYJ']]
    H.out = ['wr']
    H.lines = yards({ rb: 15, wr: 12, flex: 13.5, bench: 12.4, low: 8.1 })
    const list = await fixes('sleeper', ['rb', 'wr', 'flex', '0', 'def'], ['low', 'bench', 'k'], ['RB', 'WR', 'FLEX', 'K', 'DEF'])
    expect(say(list).sort()).toEqual(['K: Bench Kicker - for nobody', 'WR: Bench Back 12.4 for Hurt Receiver, Flex Receiver to WR'])
    expect(list.find((f) => f.slot === 'WR')?.lockAt).toBe(SATURDAY.toISOString())
    expect(list.find((f) => f.slot === 'K')).toMatchObject({ benchEmpty: false, lockAt: SUNDAY.toISOString() })
  })

  it('never offers a bench player whose game is over', async () => {
    H.players = [['wr', 'Hurt Receiver', 'WR', 'BUF'], ['thu', 'Thursday Receiver', 'WR', 'BAL'], ['sun', 'Sunday Receiver', 'WR', 'NYJ']]
    H.out = ['wr']
    H.lines = yards({ thu: 20, sun: 6 })
    H.games.push(game('Baltimore Ravens', 'Pittsburgh Steelers', new Date('2027-01-10T18:00:00Z'), 18))
    expect(say(await fixes('sleeper', ['wr'], ['thu', 'sun'], ['WR']))).toEqual(['WR: Sunday Receiver 6 for Hurt Receiver'])
  })

  it('asks for a free agent only when nobody on the bench fits', async () => {
    H.players = [['wr', 'Hurt Receiver', 'WR', 'BUF'], ['te', 'Bench End', 'TE', 'NYJ'], ['wr2', 'Bench Receiver', 'WR', 'NYJ']]
    H.out = ['wr']
    H.lines = yards({ te: 9 })
    expect((await fixes('sleeper', ['wr'], ['te'], ['WR']))[0]).toMatchObject({ start: null, benchEmpty: true })
    // A receiver with no projection is not picked for you, but the home does not say that nobody fits.
    forgetSleeperWeeksForTests()
    expect((await fixes('sleeper', ['wr'], ['te', 'wr2'], ['WR']))[0]).toMatchObject({ start: null, benchEmpty: false })
  })
})
