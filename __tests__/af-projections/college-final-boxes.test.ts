// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  identities: vi.fn(), teams: vi.fn(), games: vi.fn(), upsert: vi.fn(), feed: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: {
  playerIdentityMap: { findMany: m.identities },
  sportsTeam: { findMany: m.teams },
  playerGameStat: { findMany: m.games, upsert: m.upsert },
} }))
vi.mock('@/lib/workers/providers/rollingInsightsRest', () => ({ riFetchRows: m.feed }))

import { collegeBoxDates, ingestCollegeFinalBoxes } from '@/lib/workers/providers/collegeFinalBoxes'
import { COLLEGE_FINAL_BOX_SOURCE, collegeFootballBoxSeason, pickCollegeFootballSeasonLines } from '@/lib/af-projections/collegeBoxSeasonLines'

const now = new Date('2026-11-22T02:00:00Z')
const roster = { rosterId: 'player', name: 'Travis Burgess', riId: '8', acceptedNames: ['Travis Burgess'], dates: ['2026-11-14'] }
const identity = { id: 'registry-id', canonicalName: 'Travis Burgess', currentTeam: 'North Carolina',
  position: 'QB', fantraxId: 'player', cfbdId: null, rollingInsightsId: '8' }

function providerGame(status: string, options: { team?: string; name?: string; attempts?: number; yards?: number } = {}) {
  return {
    game_ID: '20261121-2-1', game_status: status, season: 2026, week: 12,
    season_type: 'Regular Season', game_time: 'Nov 21, 2026 17:41:00 GMT',
    full_box: { away_team: { abbrv: 'UVA' }, home_team: { abbrv: options.team ?? 'UNC' } },
    player_box: { home_team: { '8': { player: options.name ?? 'Travis Burgess', position: 'QB',
      passing_attempts: options.attempts ?? 45, passing_yards: options.yards ?? 354 } } },
  }
}

describe('verified college box ingestion', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    m.identities.mockResolvedValue([identity])
    m.teams.mockResolvedValue([
      { name: 'North Carolina', shortName: 'UNC', externalId: '1', source: 'rolling_insights' },
      { name: 'Virginia', shortName: 'UVA', externalId: '2', source: 'rolling_insights' },
    ])
    m.games.mockResolvedValue([])
  })

  it('includes the current Eastern game day and dated appearances', () => {
    expect(collegeBoxDates([roster], now)).toEqual(['2026-11-21', '2026-11-20', '2026-11-19', '2026-11-14'])
  })

  it('saves genuine final stats and keeps the real provider and registry IDs', async () => {
    m.feed.mockImplementation(async (_, { date }) => ({ rows: date === '2026-11-21' ? [providerGame('Final')] : [] }))
    const result = await ingestCollegeFinalBoxes('NCAAF', 2026, [roster], now)
    expect(result.written).toBe(1)
    expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({
      playerId: identity.id, gameId: '20261121-2-1', providerPlayerId: '8',
      normalizedStatMap: expect.objectContaining({ gameFinal: true, stats: expect.objectContaining({ passing_yards: 354 }) }),
    }) }))
  })

  it('confirms a non-game date with the season schedule after a 304', async () => {
    const schedule = ['20260905', '20261120', '20261128'].map(day => ({
      game_ID: day + '-2-1', season_type: 'Regular Season',
    }))
    m.feed.mockImplementation(async (endpoint, { date }) => {
      if (endpoint === 'schedule_season') return { rows: schedule, error: null }
      return date === '2026-11-21' ? { rows: [], error: 'HTTP 304', notModified: true } : { rows: [] }
    })
    const result = await ingestCollegeFinalBoxes('NCAAF', 2026, [roster], now)
    expect(result.noGameDates).toEqual(['2026-11-21'])
    expect(result.warnings).toEqual([])
    expect(result.written).toBe(0)
  })

  it.each(['scheduled', 'incomplete', 'logged', 'network'])('reports real feed uncertainty on a %s date', async mode => {
    const schedule = (mode === 'incomplete' ? ['20261119', '20261128'] : ['20260905', '20261120', '20261128'])
      .concat(mode === 'scheduled' ? ['20261121'] : []).map(day => ({
        game_ID: day + '-2-1', season_type: 'Regular Season',
      }))
    m.feed.mockImplementation(async (endpoint, { date }) => {
      if (endpoint === 'schedule_season') return { rows: schedule, error: null }
      if (date !== '2026-11-21') return { rows: [] }
      return mode === 'network' ? { rows: [], error: 'timeout' } : { rows: [], error: 'HTTP 304', notModified: true }
    })
    const watched = mode === 'logged' ? { ...roster, dates: [...roster.dates, '2026-11-21'] } : roster
    const result = await ingestCollegeFinalBoxes('NCAAF', 2026, [watched], now)
    expect(result.noGameDates).toEqual([])
    expect(result.waitingForDates).toEqual([])
    expect(result.warnings).toEqual([`NCAAF final box feed unavailable for 2026-11-21 (${mode === 'network' ? 'timeout' : 'HTTP 304'})`])
    expect(result.written).toBe(0)
  })

  describe('an empty feed that the schedule explains', () => {
    const game = (day: string, time: string | null, type = 'Regular Season') => ({ game_ID: day + '-2-1', season_type: type, game_time: time })
    const run = (at: string, games: unknown[], error = 'HTTP 404 live/NCAAFB') => {
      m.feed.mockImplementation(async (endpoint, { date }) => endpoint === 'schedule_season' ? { rows: games, error: null }
        : date === at.slice(0, 10) ? { rows: [], error } : { rows: [] })
      return ingestCollegeFinalBoxes('NCAAF', 2026, [roster], new Date(at))
    }
    const season = [game('20260905', 'Sat, 05 Sep 2026 16:00:00 GMT'), game('20261212', 'Sat, 12 Dec 2026 20:00:00 GMT')]
    const today = 'NCAAF final box feed unavailable for 2026-12-12 (HTTP 404 live/NCAAFB)'

    it('waits for a game day until its first game starts, then reports a missing feed', async () => {
      const early = [...season, game('20261212', 'Sat, 12 Dec 2026 17:00:00 GMT')]
      const before = await run('2026-12-12T16:59:00Z', early)
      expect(before).toMatchObject({ warnings: [], waitingForDates: ['2026-12-12'], noGameDates: [] })
      const after = await run('2026-12-12T17:01:00Z', early)
      expect(after).toMatchObject({ warnings: [today], waitingForDates: [] })
    })

    it('does not assume a game with no readable time has not started', async () => {
      expect((await run('2026-12-12T16:00:00Z', [...season, game('20261212', null)])).warnings).toEqual([today])
    })

    it('expects nothing after the regular season, including on a bowl day', async () => {
      const bowls = [...season, game('20261219', 'Sat, 19 Dec 2026 17:00:00 GMT', 'Postseason')]
      for (const day of ['2026-12-17', '2026-12-19']) {
        expect(await run(day + 'T20:00:00Z', bowls)).toMatchObject({ warnings: [], noGameDates: [day], waitingForDates: [] })
      }
    })
  })

  describe('the first hour of an Eastern day, when the provider still calls that day the future', () => {
    // Production, 05:45 UTC (00:45 Eastern) on 2026-12-29: HTTP 400 for that day, and an ordinary answer an hour later.
    const game = (day: string, time: string) => ({ game_ID: day + '-2-1', season_type: 'Regular Season', game_time: time })
    const season = [game('20260905', 'Sat, 05 Sep 2026 16:00:00 GMT'), game('20261212', 'Sat, 12 Dec 2026 17:00:00 GMT')]
    const run = (at: string, refusedDate: string) => {
      m.feed.mockImplementation(async (endpoint, { date }) => endpoint === 'schedule_season' ? { rows: season, error: null }
        : date === refusedDate ? { rows: [], error: 'HTTP 400 live/NCAAFB' } : { rows: [] })
      return ingestCollegeFinalBoxes('NCAAF', 2026, [roster], new Date(at))
    }
    const refused = (date: string) => ['NCAAF final box feed unavailable for ' + date + ' (HTTP 400 live/NCAAFB)']

    it('waits when that day has a game later on', async () => {
      expect(await run('2026-12-12T05:45:00Z', '2026-12-12')).toMatchObject({ warnings: [], waitingForDates: ['2026-12-12'], noGameDates: [] })
    })

    it('expects nothing when that day has no game', async () => {
      expect(await run('2026-12-11T05:45:00Z', '2026-12-11')).toMatchObject({ warnings: [], waitingForDates: [], noGameDates: ['2026-12-11'] })
    })

    it('still reports a refusal once the first game has started', async () => {
      expect((await run('2026-12-12T17:01:00Z', '2026-12-12')).warnings).toEqual(refused('2026-12-12'))
    })

    it('still reports a refusal of an earlier day', async () => {
      expect((await run('2026-12-12T05:45:00Z', '2026-12-11')).warnings).toEqual(refused('2026-12-11'))
    })
  })

  it('rejects a live box, a namesake, a wrong school, and an unused player', async () => {
    m.feed.mockResolvedValue({ rows: [providerGame('In Progress'), providerGame('Final', { name: 'Another Player' }),
      providerGame('Final', { team: 'UVA' }), providerGame('Final', { attempts: 0, yards: 0 })] })
    const result = await ingestCollegeFinalBoxes('NCAAF', 2026, [roster], now)
    expect(result.written).toBe(0)
    expect(m.upsert).not.toHaveBeenCalled()
  })
})

const makeBox = (id: string, stats: Record<string, number>, gameFinal = true) => (
  { gameId: id, normalizedStatMap: { stats, gameFinal, seasonType: 'regular' } }
)

describe('college football projection basis', () => {
  it('requires two genuine final appearances and does not count duplicate or live lines', () => {
    const first = makeBox('first', { passing_attempts: 11, passing_yards: 59, sacks: 3 })
    const second = makeBox('second', { passing_attempts: 45, passing_yards: 354, rushing_yards: 106, sacks: 1 })
    expect(collegeFootballBoxSeason(identity, [first, first, makeBox('live', { passing_attempts: 20 }, false)])).toBeNull()
    const season = collegeFootballBoxSeason(identity, [first, first, second])
    expect(season?.verifiedGameIds).toEqual(['first', 'second'])
    expect(season?.regular_season).toMatchObject({ games_played: 2, 'passing.YDS': 413, 'rushing.YDS': 106 })
    expect(season?.regular_season).not.toHaveProperty(['defensive.SACKS'])
    expect(collegeFootballBoxSeason(identity, [second, first])?.verifiedBoxVersion).toBe(season?.verifiedBoxVersion)
  })

  it('keeps one season basis and prefers CFBD at equal coverage', () => {
    const make = (source: string, games: number) => ({ playerId: 'one', source, stats: { regular_season: { games_played: games } } })
    const primary = make('cfbd', 1)
    const fallback = make(COLLEGE_FINAL_BOX_SOURCE, 2)
    expect(pickCollegeFootballSeasonLines([primary, fallback])).toEqual([fallback])
    expect(pickCollegeFootballSeasonLines([fallback, make('cfbd', 2)])).toEqual([make('cfbd', 2)])
  })
})
