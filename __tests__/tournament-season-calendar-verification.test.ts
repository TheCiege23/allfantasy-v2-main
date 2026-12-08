import { beforeEach, describe, it, expect, vi } from 'vitest'
import { parseRiScheduleSeason } from '@/lib/sports-data/riSeasonSchedule'
import { completeConfig } from './helpers/seasonTournamentFixture'
const provider = vi.hoisted(() => ({ fetch: vi.fn(), parse: vi.fn() }))
vi.mock('@/lib/workers/providers/rollingInsightsRest', () => ({ riFetchRows: provider.fetch }))
vi.mock('@/lib/sports-data/riSeasonSchedule', () => ({ parseRiScheduleSeason: provider.parse }))
import { verifySeasonCalendar, seasonContractHash } from '@/lib/tournament/seasonCalendarVerification'
beforeEach(() => vi.resetAllMocks())
describe('server schedule verification', () => {
  it.each([{ error: 'no token' }, { notModified: true }, { unsupported: true }])('refuses unavailable provider responses', async flags => {
    provider.fetch.mockResolvedValue({ rows: [], ...flags })
    await expect(verifySeasonCalendar(completeConfig())).rejects.toThrow('fresh season schedule')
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
