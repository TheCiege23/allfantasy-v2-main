import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/leagues/[leagueId]/playoff-outlook-v1/handler'
import { leagueOutlook } from '@/lib/core/forecast/leagueOutlook'
import { buildHistory } from '@/lib/core/forecast/history'
import { sweepOutlooks } from '@/lib/core/forecast/sweep'

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), league: vi.fn(), season: vi.fn(), players: vi.fn(), view: vi.fn(),
  lookup: vi.fn(), save: vi.fn(), count: vi.fn(), batch: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/api/require-league-access', () => ({ requireLeagueApiAccess: mocks.auth }))
vi.mock('@/lib/league/viewerTeams', () => ({ resolveViewingRoster: mocks.view }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findUnique: mocks.league },
  redraftSeason: { findUnique: mocks.season, count: mocks.count, findMany: mocks.batch },
  redraftRosterPlayer: { findMany: mocks.players },
  simulationRun: { findUnique: mocks.lookup, upsert: mocks.save },
} }))

function fixture() {
  return {
    id: 's', currentWeek: 14, totalWeeks: 17, playoffStartWeek: 16, medianGame: false,
    status: 'active', sport: 'NFL', playoffSeeds: [], playoffMatchups: [],
    rosters: ['a', 'b', 'c', 'd'].map(id => ({ id, ownerId: 'private-' + id })),
    schedule: [11, 12, 13, 14, 15].flatMap(week => [['a', 'b'], ['c', 'd']].map(([homeRosterId, awayRosterId]) => ({
      week, homeRosterId, awayRosterId, homeScore: week < 14 ? week * 10 : 0,
      awayScore: week < 14 ? 150 - week * 3 : 0, status: week < 14 ? 'final' : 'scheduled',
    }))),
  }
}
const rules = { playoffTeams: 3, roundLength: 1, reseed: false }
const league = { platform: 'manual', sport: 'NFL', leagueType: 'redraft', season: 2026, playoffTeams: 3,
  playoffStartWeek: 16, playoffWeeksPerRound: 1, playoffSeedingRule: 'record_then_points_for',
  _count: { divisions: 0 }, medianGame: false }
const request = () => GET(new Request('https://example.org/?seed=0'), { params: Promise.resolve({ leagueId: 'external' }) })
const now = new Date('2026-12-14T16:00:00Z')

beforeEach(() => {
  vi.resetAllMocks()
  mocks.auth.mockResolvedValue({ ok: true, userId: 'private-a', leagueId: 'canonical' })
  mocks.view.mockResolvedValue({ redraftRosterId: 'a', heldCount: 1 })
  mocks.league.mockResolvedValue(league)
  mocks.season.mockResolvedValue(fixture())
  mocks.players.mockResolvedValue([])
  const cache = new Map()
  mocks.lookup.mockImplementation(({ where }) => cache.get(where.id))
  mocks.save.mockImplementation(({ create }) => {
    cache.set(create.id, create)
    return create
  })
})

describe('verified history', () => {
  it('uses final games and sample spread, including median games and all-play luck', () => {
    const m = buildHistory({ ...fixture(), medianGame: true }, rules)!
    expect(m.played).toBe(3)
    expect(m.season.teams[0]).toMatchObject({ wins: 4, losses: 2, pointsFor: 360 })
    expect(m.season.teams[0].weekly[0]).toEqual({ mean: 120, sd: 10 })
    expect(m.season.teams[0].allPlayWins).toBeCloseTo(11 / 3)
  })
  it('withholds partial schedules, non-final games, insufficient samples and bad brackets', () => {
    const s = fixture()
    expect(buildHistory({ ...s, schedule: s.schedule.slice(1) }, rules)).toBeNull()
    expect(buildHistory({ ...s, schedule: s.schedule.slice(2) }, rules)).toBeNull()
    expect(buildHistory(s, { ...rules, roundLength: 2 })).toBeNull()
    s.schedule[0].status = 'active'
    expect(buildHistory(s, rules)).toBeNull()
  })
  it('never uses partial scores or presents a new pregame win prediction once active', async () => {
    const s = fixture()
    s.schedule[6].status = 'active'
    mocks.season.mockResolvedValue(s)
    const first = await leagueOutlook('l', 'private-a')
    expect(first).toMatchObject({ inProgress: true, winOdds: null, mean: 120 })
    s.schedule[6].homeScore = 199
    expect(await leagueOutlook('l', 'private-a')).toEqual(first)
    s.schedule[6].status = 'final'
    expect(await leagueOutlook('l', 'private-a')).toBeNull()
  })
})

describe('outlook API and logging', () => {
  it('checks membership first and uses the canonical league and held team', async () => {
    mocks.auth.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) })
    expect((await request()).status).toBe(403)
    expect(mocks.league).not.toHaveBeenCalled()
    const response = await request()
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const body = await response.json()
    expect(body.outlook).toMatchObject({ confidence: 'limited', through: 13, remaining: 2 })
    expect(body.outlook.id).toBeUndefined()
    expect(mocks.view).toHaveBeenCalledWith('canonical', 'private-a')
    expect(mocks.save.mock.calls.map(c => c[0].create.simulationType)).toEqual(['outlook_results_v1', 'outlook_forecast_v1'])
    const row = mocks.save.mock.calls[1][0].create
    expect(row.results).toHaveLength(4)
    expect(JSON.stringify(row)).not.toContain('private-')
  })
  it('refuses to publish if the forecast cannot be logged', async () => {
    mocks.save.mockImplementationOnce(({ create }) => create).mockRejectedValueOnce(new Error('private database error'))
    const response = await request()
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('database')
  })
  it('reuses a daily snapshot and invalidates on roster, settings, correction and date changes', async () => {
    const run = (date = now) => leagueOutlook('l', 'private-a', date)
    await run()
    await run()
    mocks.players.mockResolvedValue([{ playerId: 'move' }])
    await run()
    mocks.league.mockResolvedValue({ ...league, settings: { scoring: 'PPR' } })
    await run()
    const s = fixture()
    s.schedule[0].homeScore += 1
    mocks.season.mockResolvedValue(s)
    await run()
    await run(new Date('2026-12-15'))
    const writes = mocks.save.mock.calls.map(c => c[0].create).filter(r => r.iterations > 0)
    expect(new Set(writes.map(r => r.id)).size).toBe(5)
    expect(writes).toHaveLength(5)
    expect(new Set(writes.map(r => r.scenario.seed)).size).toBe(1)
  })
  it('skips unsupported formats and unverified ownership', async () => {
    mocks.league.mockResolvedValueOnce({ ...league, platform: 'espn' }).mockResolvedValueOnce({ ...league, leagueVariant: 'zombie' })
    expect(await leagueOutlook('l', 'u')).toBeNull()
    expect(await leagueOutlook('l', 'u')).toBeNull()
    expect(mocks.season).not.toHaveBeenCalled()
    mocks.view.mockResolvedValue(null)
    expect(await leagueOutlook('l', 'u')).toBeNull()
  })
  it('logs without a page view, respects budget and isolates failed leagues', async () => {
    await sweepOutlooks(now, () => 100)
    expect(mocks.count).not.toHaveBeenCalled()
    mocks.count.mockResolvedValue(2)
    mocks.batch.mockResolvedValue(['l', 'n'].map(leagueId => ({ leagueId, season: 2026, league })))
    mocks.league.mockRejectedValueOnce(new Error('read failed'))
    expect(await sweepOutlooks(now, () => 20000)).toEqual({ considered: 2, failed: 1 })
    expect(mocks.save).toHaveBeenCalledTimes(2)
    expect(mocks.view).not.toHaveBeenCalled()
  })
})
