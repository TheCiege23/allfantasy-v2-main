import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findMany: vi.fn() }, leagueTeam: { findMany: vi.fn() }, roster: { findMany: vi.fn() },
  playerIdentityMap: { findMany: vi.fn() }, sportsPlayer: { findMany: vi.fn() },
  aFProjectionSnapshot: { findFirst: vi.fn(), findMany: vi.fn() },
}))
const outlook = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/projections/dailySportOutlook', () => ({ loadDailySportOutlook: outlook }))
vi.mock('@/lib/redraft/sportConfig', () => ({ getRedraftSportConfig: () => ({ flexPositions: {} }) }))
// The lineup lock has its own suite (player-finder-native-lineup.test.ts): nothing is locked here.
vi.mock('@/lib/roster-lineup-engine/lineupLockService', () => ({
  loadLeagueWeekContext: async () => ({ season: 2026, week: 2 }),
  resolveFullLineupLockContext: async () => ({ locked: false, lockedPlayerIds: [] }),
}))

import { getFinderDailyImpact } from '@/lib/core-app/playerFinderDailyImpact'

const subject = { sport: 'NBA', source: 'rolling_insights', externalId: '340', sleeperId: null,
  name: 'Jordan Smith', position: 'PG', team: 'Boston Celtics' }
const slot = { leagueId: 'L', leagueName: 'NBA Points', platform: 'manual', format: null,
  platformLeagueId: null, season: 2026, teamExternalId: '1', slot: 'STARTER', isYours: true,
  owner: null, bestBall: false }
const identities = ['340', '341', '342', '343'].map((id) => ({ id: `identity-${id}`,
  canonicalName: id === '340' ? 'Jordan Smith' : `Player ${id}`, position: 'PG',
  rollingInsightsId: id, sleeperNbaId: null, fantraxId: null }))
const players = ['340', '341', '342', '343'].map((id) => ({ name: id === '340' ? 'Jordan Smith' : `Player ${id}`,
  position: 'PG', team: 'Boston Celtics', status: null, source: 'rolling_insights', externalId: id, sleeperId: null }))

beforeEach(() => {
  vi.clearAllMocks()
  db.league.findMany.mockResolvedValue([{ id: 'L', sport: 'NBA', platform: 'manual', platformLeagueId: null,
    season: 2026, settings: { roster_positions: ['PG', 'SG', 'BN'] } }])
  db.leagueTeam.findMany.mockResolvedValue([{ leagueId: 'L', platformUserId: 'me', externalId: '1' }])
  db.roster.findMany.mockResolvedValue([
    { leagueId: 'L', platformUserId: 'me', playerData: { players: ['340', '341', '343'], starters: ['340', '341'] } },
    { leagueId: 'L', platformUserId: 'other', playerData: { players: ['999'] } },
  ])
  db.playerIdentityMap.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) =>
    where.id ? identities.filter((row) => where.id!.in.includes(row.id)) : identities.filter((row) => row.rollingInsightsId !== '342'))
  db.sportsPlayer.findMany.mockImplementation(async ({ where }: { where: { source?: string } }) =>
    where.source ? players.filter((row) => row.externalId === '342') : players.filter((row) => row.externalId !== '342'))
  db.aFProjectionSnapshot.findFirst.mockResolvedValue({ season: 2026 })
  db.aFProjectionSnapshot.findMany.mockResolvedValue([{ playerId: 'identity-342' }])
  outlook.mockResolvedValue({ byKey: new Map([
    ['roster:340', { projectedPoints: 10 }], ['roster:341', { projectedPoints: 8 }],
    ['roster:343', { projectedPoints: 12 }], ['pool:342', { projectedPoints: 18 }],
  ]), period: { kind: 'day', season: 2026, week: 2, day: '2026-11-03' } })
})

describe('Player Finder daily-sport advice', () => {
  it('uses league-scored period points for a bench swap and a verified unrostered pickup', async () => {
    const result = await getFinderDailyImpact(subject, [slot], 'u1', true)
    expect(result.impact).toHaveLength(1)
    expect(result.impact[0].afPoints).toMatchObject({ available: true, data: { points: 10 } })
    expect(result.impact[0].replacements).toMatchObject({ available: true,
      data: [expect.objectContaining({ playerId: '343', delta: 2 })] })
    expect(result.moves).toMatchObject([{ scoringBasis: 'league', periodLabel: 'today',
      freeAgents: [expect.objectContaining({ playerId: '342', delta: 8 })] }])
    expect(outlook).toHaveBeenCalledWith(db, expect.objectContaining({
      league: expect.objectContaining({ sport: 'NBA' }),
      players: expect.arrayContaining([expect.objectContaining({ key: 'roster:340', lookupId: 'identity-340' })]),
    }))
  })

  it('ranks pickups by the season calculated last, never by the highest season number', async () => {
    await getFinderDailyImpact(subject, [slot], 'u1', true)
    expect(db.aFProjectionSnapshot.findFirst.mock.calls[0]![0].orderBy).toEqual([{ computedAt: 'desc' }, { season: 'desc' }])
  })

  it('does not claim an RI player is available when a native roster uses unmapped TSDB ids', async () => {
    db.roster.findMany.mockResolvedValue([
      { leagueId: 'L', platformUserId: 'me', playerData: { players: ['340', 'tsdb_77'], starters: ['340'] } },
    ])
    const result = await getFinderDailyImpact(subject, [slot], 'u1', true)
    expect(result.moves).toEqual([])
    expect(db.aFProjectionSnapshot.findMany).not.toHaveBeenCalled()
  })

  it('passes an unavailable subject to the outlook and never recommends starting them', async () => {
    db.roster.findMany.mockResolvedValue([
      { leagueId: 'L', platformUserId: 'me', playerData: { players: ['340', '341', '343'], starters: ['341', '343'] } },
    ])
    const result = await getFinderDailyImpact({ ...subject, status: 'Out' }, [slot], 'u1', false)
    expect(outlook).toHaveBeenCalledWith(db, expect.objectContaining({
      players: expect.arrayContaining([expect.objectContaining({ key: 'roster:340', injuryStatus: 'Out' })]),
    }))
    expect(result.impact[0].startOver).toBeNull()
  })

  it('hands the outlook the league’s platform and type, so its host’s own rules price it', async () => {
    db.league.findMany.mockResolvedValue([{ id: 'L', sport: 'NBA', platform: 'manual', platformLeagueId: null,
      season: 2026, settings: { roster_positions: ['PG', 'SG', 'BN'] }, leagueType: 'dynasty', leagueVariant: null }])
    await getFinderDailyImpact(subject, [slot], 'u1', false)
    expect(outlook).toHaveBeenCalledWith(db, expect.objectContaining({
      league: expect.objectContaining({ platform: 'manual', leagueType: 'dynasty', leagueVariant: null }),
    }))
  })
})

describe('Player Finder advice in a connected Yahoo league', () => {
  const ours = (...numbers: string[]) => numbers.map((n) => `rolling_insights:${n}`)
  const yahooSlot = { ...slot, platform: 'yahoo' }
  /** Slot counts have no order, so each starter's seat comes from the one Yahoo stored beside him. */
  const settings = { roster_positions: ['PG:1', 'SG:1', 'BN:2'] }
  const mine = (over: Record<string, unknown> = {}) => ({
    source_provider: 'yahoo',
    players: ours('340', '341', '343'), starters: ours('340', '341'),
    starter_slot_by_id: { 'rolling_insights:340': 'SG', 'rolling_insights:341': 'PG' },
    player_metadata: {
      'rolling_insights:340': { name: 'Jordan Smith', position: 'PG', team: 'BOS', eligiblePositions: ['PG', 'SG', 'G', 'Util'] },
      'rolling_insights:341': { name: 'Player 341', position: 'PG', team: 'BOS', eligiblePositions: ['PG', 'G', 'Util'] },
      'rolling_insights:343': { name: 'Player 343', position: 'PG', team: 'BOS', eligiblePositions: ['PG', 'SG', 'G', 'Util'] },
    },
    ...over,
  })
  const rosters = (playerData: unknown, theirs: unknown = { players: ours('999') }) => db.roster.findMany.mockResolvedValue([
    { leagueId: 'L', platformUserId: 'me', playerData }, { leagueId: 'L', platformUserId: 'other', playerData: theirs },
  ])

  beforeEach(() => {
    db.league.findMany.mockResolvedValue([{ id: 'L', sport: 'NBA', platform: 'yahoo', platformLeagueId: '466.l.1',
      season: 2026, settings, leagueType: null, leagueVariant: null }])
    db.playerIdentityMap.findMany.mockImplementation(async ({ where }: { where: any }) => {
      if (where.id) return identities.filter((row) => where.id.in.includes(row.id))
      const asked: string[] = where.OR.flatMap((clause: any) => clause.rollingInsightsId?.in ?? [])
      return identities.filter((row) => asked.includes(row.rollingInsightsId))
    })
    outlook.mockResolvedValue({ byKey: new Map([
      ['roster:rolling_insights:340', { projectedPoints: 10 }], ['roster:rolling_insights:341', { projectedPoints: 8 }],
      ['roster:rolling_insights:343', { projectedPoints: 12 }], ['pool:rolling_insights:342', { projectedPoints: 18 }],
    ]), period: { kind: 'day', season: 2026, week: 2, day: '2026-11-03' } })
    rosters(mine())
  })

  it('compares him with the bench man Yahoo lets play his seat, and with a free agent', async () => {
    const result = await getFinderDailyImpact(subject, [yahooSlot], 'u1', true)
    expect(result.impact[0].afPoints).toMatchObject({ available: true, data: { points: 10 } })
    // 343 is listed at PG, and Yahoo also lets him play SG, which is the seat being asked about.
    expect(result.impact[0].replacements).toMatchObject({ available: true, data: [expect.objectContaining({ playerId: 'rolling_insights:343', delta: 2 })] })
    expect(outlook).toHaveBeenCalledWith(db, expect.objectContaining({ league: expect.objectContaining({ platform: 'yahoo' }) }))
  })

  it('does not suggest a bench man for a seat Yahoo does not list for him', async () => {
    const data = mine()
    data.player_metadata['rolling_insights:343'].eligiblePositions = ['PG', 'G', 'Util']
    rosters(data)
    const result = await getFinderDailyImpact(subject, [yahooSlot], 'u1', false)
    expect(JSON.stringify(result.impact[0].replacements)).not.toContain('rolling_insights:343')
  })

  it('offers a free agent for a seat he can play, and never one a rival rosters under Yahoo’s own key', async () => {
    const guards = mine({ starter_slot_by_id: { 'rolling_insights:340': 'PG', 'rolling_insights:341': 'SG' } })
    rosters(guards)
    const free = await getFinderDailyImpact(subject, [yahooSlot], 'u1', true)
    expect(free.moves).toMatchObject([{ freeAgents: [expect.objectContaining({ playerId: 'rolling_insights:342', delta: 8 })] }])

    rosters(guards, { players: ['466.p.77'], player_metadata: { '466.p.77': { name: 'Player 342', position: 'PG', team: 'BOS' } } })
    const held = await getFinderDailyImpact(subject, [yahooSlot], 'u1', true)
    expect(JSON.stringify(held.moves)).not.toContain('rolling_insights:342')
  })
})
