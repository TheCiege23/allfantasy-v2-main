import { beforeEach, describe, it, expect, vi } from 'vitest'
import { parseRiScheduleSeason } from '@/lib/sports-data/riSeasonSchedule'
import { syncOfficialMlbSchedule } from '@/lib/workers/providers/officialMlbSchedule'
import { completeConfig } from './helpers/seasonTournamentFixture'
const provider = vi.hoisted(() => ({ fetch: vi.fn(), parse: vi.fn(), readCache: vi.fn(), writeCache: vi.fn() }))
vi.mock('@/lib/workers/providers/rollingInsightsRest', () => ({ riFetchRows: provider.fetch }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: { findUnique: provider.readCache, upsert: provider.writeCache } } }))
vi.mock('@/lib/sports-data/riSeasonSchedule', () => ({ parseRiScheduleSeason: provider.parse }))
import { fetchSeasonCalendarGames, verifySeasonCalendar, seasonContractHash } from '@/lib/tournament/seasonCalendarVerification'
beforeEach(() => vi.resetAllMocks())
describe('server schedule verification', () => {
  it.each([{ error: 'no token' }, { notModified: true }, { unsupported: true }])('refuses unavailable provider responses', async flags => {
    provider.fetch.mockResolvedValue({ rows: [], ...flags })
    await expect(verifySeasonCalendar(completeConfig())).rejects.toThrow('fresh season schedule')
  })
  it('reads the official MLB schedule with separate game IDs for a doubleheader', async () => {
    const nba = completeConfig()
    const config = { ...nba, sport: 'MLB' as const }
    const games = Array.from({ length: 2430 }, (_, index) => {
      const matchup = index % 15
      return {
        gamePk: index + 1, gameType: 'R', season: '2026', officialDate: '2026-04-02',
        gameDate: index === 15 ? '2026-04-03T00:00:00Z' : '2026-04-02T20:00:00Z',
        status: { startTimeTBD: index === 1 },
        teams: {
          home: { team: { id: matchup + 1, name: 'Home ' + matchup } },
          away: { team: { id: matchup + 16, name: 'Away ' + matchup } },
        },
      }
    })
    const fetchMlb = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ dates: [{ games }] })))
    try {
      provider.readCache.mockResolvedValueOnce(null)
      await expect(syncOfficialMlbSchedule({ sportsDataCache: { findUnique: provider.readCache, upsert: provider.writeCache } } as never, 2026, new Date()))
        .resolves.toMatchObject({ status: 'updated', games: 2430 })
      const saved = provider.writeCache.mock.calls[0]![0].create
      provider.readCache.mockResolvedValue(saved)
      const reply = await fetchSeasonCalendarGames(config)
      expect(reply.provider).toBe('mlb_statsapi')
      expect(reply.games).toHaveLength(2430)
      expect(reply.games[0]).toMatchObject({ gameId: 'mlb-1', startTime: '2026-04-02T20:00:00.000Z' })
      expect(reply.games[15]).toMatchObject({ gameId: 'mlb-16', startTime: '2026-04-03T00:00:00.000Z' })
      expect(reply.games[1]).toMatchObject({ startTime: null })
      expect(String(fetchMlb.mock.calls[0]![0])).toContain('gameType=R')
      expect(fetchMlb).toHaveBeenCalledTimes(1)
      provider.readCache.mockResolvedValue({ ...saved, expiresAt: new Date(0) })
      await expect(fetchSeasonCalendarGames(config)).rejects.toThrow('has not synced')
      expect(provider.fetch).not.toHaveBeenCalled()
    } finally {
      fetchMlb.mockRestore()
    }
  })

  it('blocks malformed rows rather than certifying parser truncation', async () => {
    provider.fetch.mockResolvedValue({ rows: [{}, {}] })
    provider.parse.mockReturnValue([])
    await expect(verifySeasonCalendar(completeConfig())).rejects.toThrow('malformed')
  })
  it('uses a server-derived season and returns stable evidence hashes across check times', async () => {
    const config = completeConfig()
    const games = Array.from({ length: 1200 }, (_, i) => ({ gameId: 'g-' + i, startTime: new Date(Date.parse(config.rules.calendar.periods[i % 24]!.startsAt) + 3600000).toISOString(), seasonType: 'regular', status: 'scheduled', replacedBy: null }))
    provider.fetch.mockResolvedValue({ rows: games })
    provider.parse.mockReturnValue(games)
    const first = await verifySeasonCalendar(config)
    const next = await verifySeasonCalendar(config)
    expect(first.ready).toBe(true)
    expect(first.digest).toBe(next.digest)
    expect(provider.fetch).toHaveBeenCalledWith('schedule_season', { sport: 'NBA', season: 2026, timeoutMs: 15000 })
    config.rules.weights[0]!.points++
    expect((await verifySeasonCalendar(config)).digest).not.toBe(first.digest)
  })
  it('counts NBA Cup quarterfinals and semifinals and excludes the championship', async () => {
    const { parseRiScheduleSeason: parse } = await vi.importActual<typeof import('@/lib/sports-data/riSeasonSchedule')>('@/lib/sports-data/riSeasonSchedule')
    vi.mocked(parseRiScheduleSeason).mockImplementation(parse)
    const config = completeConfig()
    const games = Array.from({ length: 1200 }, (_, i) => ({
      game_ID: 'regular-' + i,
      game_time: new Date(Date.parse(config.rules.calendar.periods[i % 24]!.startsAt) + 3600000).toISOString(),
      season_type: 'Regular Season',
    }))
    const gameTime = new Date(Date.parse(config.rules.calendar.periods[0]!.startsAt) + 3600000).toISOString()
    const cup = { game_time: gameTime, season_type: 'In-Season Tournament', event_name: 'Emirates NBA Cup' }
    const rows = [...games, { ...cup, game_ID: 'quarterfinal', round: 2 }, { ...cup, game_ID: 'semifinal', round: '3' }, { ...cup, game_ID: 'championship', round: 4 }]
    provider.fetch.mockResolvedValue({ rows })
    const verified = await verifySeasonCalendar(config)
    expect(verified.ready).toBe(true)
    expect(verified.regularGames).toBe(1202)
    expect(verified.assignments.filter(game => ['quarterfinal', 'semifinal', 'championship'].includes(game.gameId)).map(game => game.gameId)).toEqual(['quarterfinal', 'semifinal'])

    provider.fetch.mockResolvedValue({ rows: [...rows, { ...cup, game_ID: 'unknown-round' }] })
    expect((await verifySeasonCalendar(config)).blockers).toContain('The provider has games with unknown season types. Resolve their classification before publication.')
  })

  it('canonicalizes object order but preserves meaningful array order', () => {
    expect(seasonContractHash({ a: 1, b: { c: 2 } })).toBe(seasonContractHash({ b: { c: 2 }, a: 1 }))
    expect(seasonContractHash([1, 2])).not.toBe(seasonContractHash([2, 1]))
  })
})
