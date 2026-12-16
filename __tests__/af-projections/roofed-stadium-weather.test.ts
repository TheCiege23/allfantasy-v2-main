/**
 * A game under a roof is never a bad-weather game (2026-12-16).
 *
 * `weather/refresh-cron` found each game's stadium, kept only its coordinates and dropped the roof, so the OUTDOOR
 * forecast for Detroit, Minneapolis or Houston was stored with `isDome: false`. The projection factors read that row
 * back as "wind 15+ mph or rain likely" and moved players who were indoors; the learner measured "bad weather" on
 * those same games. Two halves, both covered here: new rows keep the roof, and the readers look the stadium up, so
 * rows already stored are corrected too (the learner rebuilds from them every day).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() }))
const forecast = vi.hoisted(() => vi.fn())

vi.mock('@/lib/prisma', () => ({
  prisma: { sportsGame: { findMany: db.findMany }, weatherCache: { findUnique: db.findUnique, upsert: db.upsert } },
}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/odds/gameOddsReads', () => ({ readWeekMarketContextByTeam: async () => new Map() }))
vi.mock('@/lib/sport-teams/collegeTeamIndexStore', () => ({ loadCollegeTeamIndex: async () => null }))
vi.mock('@/lib/weather/openWeatherFetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/weather/openWeatherFetch')>()),
  fetchForecastWeatherAtTime: forecast,
}))

import { loadMlbWeatherLevels } from '@/lib/af-projections/factors/dailyGameContext'
import { contextKey, loadNflGameContext } from '@/lib/af-projections/factors/gameContext'
import { NFL_TEAM_VENUES, NFL_VENUE_COORDS } from '@/lib/openweathermap'

type Game = { externalId: string; homeTeam: string; awayTeam: string; venue?: string | null; startTime?: Date }

/** The row the cron has been writing: a windy forecast, every roof flag false. */
const windy = (eventId: string) => ({ eventId, windSpeedMph: 22, precipChancePct: 80, isDome: false, isIndoor: false, roofClosed: false })

const factorDb = (games: Game[], weather: Array<Record<string, unknown>>) => ({
  sportsGame: { findMany: async () => games },
  coachStint: { findMany: async () => [] },
  weatherCache: { findMany: async (q: { where: { eventId: { in: string[] } } }) => weather.filter((w) => q.where.eventId.in.includes(String(w.eventId))) },
})
const nflLevel = async (game: Game, weather = [windy(game.externalId)]) => {
  const out = await loadNflGameContext(factorDb([game], weather) as never, [{ season: 2026, week: 15 }])
  return [game.homeTeam, game.awayTeam].map((t) => out.get(contextKey(2026, 15, t))?.weather)
}

describe('reading a stored NFL forecast', () => {
  const roofed = Object.entries(NFL_TEAM_VENUES).filter(([, v]) => NFL_VENUE_COORDS[v]!.dome)

  it('the table marks the five retractable roofs and the fixed domes', () => {
    expect(roofed.map(([t]) => t).sort()).toEqual(['ARI', 'ATL', 'DAL', 'DET', 'HOU', 'IND', 'LAC', 'LAR', 'LV', 'MIN', 'NO'])
  })

  it.each(roofed)('%s at %s is indoors for both teams, whatever the sky was doing', async (homeTeam, venue) => {
    expect(await nflLevel({ externalId: 'g', homeTeam, awayTeam: 'GB', venue })).toEqual(['dome', 'dome'])
    // Many rows carry no venue; the home team's stadium answers.
    expect(await nflLevel({ externalId: 'g', homeTeam, awayTeam: 'GB', venue: null })).toEqual(['dome', 'dome'])
  })

  it('an outdoor game still reads as bad weather', async () => {
    expect(await nflLevel({ externalId: 'g', homeTeam: 'BUF', awayTeam: 'DET', venue: 'Highmark Stadium' })).toEqual(['bad', 'bad'])
    expect(await nflLevel({ externalId: 'g', homeTeam: 'CHI', awayTeam: 'MIN', venue: null })).toEqual(['bad', 'bad'])
  })

  it('the building decides, not the home team: a roofed team away from home is outdoors', async () => {
    expect(await nflLevel({ externalId: 'g', homeTeam: 'MIN', awayTeam: 'PIT', venue: 'Croke Park' })).toEqual(['bad', 'bad'])
  })

  it('a game with no stored forecast still gets no level', async () => {
    expect(await nflLevel({ externalId: 'g', homeTeam: 'DET', awayTeam: 'GB', venue: 'Ford Field' }, [])).toEqual([undefined, undefined])
  })
})

describe('reading a stored MLB forecast', () => {
  it('a roofed ballpark is indoors', async () => {
    const games = [{ externalId: '1', homeTeam: 'HOU', awayTeam: 'SEA', venue: 'Minute Maid Park', startTime: new Date('2026-05-02T00:10:00Z') }]
    const levels = await loadMlbWeatherLevels(factorDb(games, [windy('1')]) as never, ['2026-05-01'])
    expect([...levels.values()]).toEqual(['dome', 'dome'])
  })
})

describe('storing a forecast', () => {
  const kickoff = new Date(Date.now() + 30 * 3_600_000)
  const run = async (venue: string, homeTeam: string) => {
    db.findMany.mockResolvedValue([{ externalId: 'n1', sport: 'NFL', venue, homeTeam, startTime: kickoff }])
    const { GET } = await import('@/app/api/weather/refresh-cron/route')
    const body = await (await GET({ url: 'http://localhost/api/weather/refresh-cron' } as never)).json()
    expect(body.refreshed).toBe(1)
    return db.upsert.mock.calls[0]![0] as { create: Record<string, unknown>; update: Record<string, unknown> }
  }
  beforeEach(() => {
    vi.clearAllMocks()
    db.findUnique.mockResolvedValue(null)
    db.upsert.mockResolvedValue({})
    forecast.mockResolvedValue({
      temp: 30, feelsLike: 20, windSpeed: 22, windGust: 30, windDeg: 0, humidity: 50, visibilityMeters: 10_000, clouds: 90,
      rainInches3h: 0, snowInches3h: 0, conditionMain: 'Clouds', conditionCode: '804', description: 'overcast', pop: 0.8, forecastDt: kickoff,
    })
  })

  it.each([['Ford Field', 'DET'], ['Lucas Oil Stadium', 'IND']])('keeps the roof at %s, on create and on update', async (venue, team) => {
    const row = await run(venue, team)
    for (const part of [row.create, row.update]) expect(part).toMatchObject({ isDome: true, isIndoor: true, windSpeedMph: 22 })
  })

  it('stores an open stadium as open', async () => {
    const row = await run('Lambeau Field', 'GB')
    expect(row.create).toMatchObject({ isDome: false, isIndoor: false, windSpeedMph: 22 })
  })
})
