// @vitest-environment node
/**
 * The account allows about 100 API-Sports requests a day. Asking for every game every hour spent them by 06:25 UTC and
 * left every line untouched for the next 17 hours; on 2026-12-16 the headshot job then sent ~885 more that could only
 * be refused. These pin both halves: calls go where they matter, and a spent day stops asking.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isOddsRefreshDue, ODDS_NFL_RESERVE_CALLS } from '@/lib/odds/oddsRefreshPolicy'

const sportsGameFindMany = vi.fn()
const gameOddsGroupBy = vi.fn()
const recordCall = vi.fn(async () => {})
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsGame: { findMany: () => sportsGameFindMany() },
    gameOdds: { upsert: vi.fn(async () => ({})), groupBy: () => gameOddsGroupBy() },
    playerIdentityMap: { findMany: async () => [] },
  },
}))
vi.mock('@/lib/workers/rate-limit-manager', () => ({
  rateLimitManager: { canCall: async () => true, recordCall: (...a: unknown[]) => recordCall(...(a as [])), getFallback: async () => null },
}))

const HOUR = 3_600_000
const NOW = new Date('2026-12-20T12:00:00Z')
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR)
const game = (id: string, kickoffInHours: number) => ({
  externalId: id, homeTeam: 'Buffalo Bills', awayTeam: 'Miami Dolphins', season: 2026, week: 15, seasonType: 'regular',
  startTime: at(kickoffInHours), status: 'scheduled',
})
const book = { id: 8, name: 'Bet365', bets: [{ id: 2, name: 'Asian Handicap', values: [{ value: 'Home -3.5', odd: '1.91' }] }] }
const fetchSpy = vi.fn()
const answer = (body: unknown, remaining?: number) => ({
  ok: true, status: 200, statusText: 'OK',
  headers: new Headers(remaining == null ? {} : { 'x-ratelimit-requests-remaining': String(remaining) }),
  json: async () => body,
})
const priced = (remaining?: number) => answer({ response: [{ bookmakers: [book] }], errors: {} }, remaining)
/** Verbatim from the production worker log, 2026-12-16 12:25 UTC. */
const refused = () => answer({ response: [], errors: {
  requests: 'You have reached the request limit for the day, Go to https://dashboard.api-football.com to upgrade your plan.' } })

let api: typeof import('@/lib/api-sports')
beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  vi.stubEnv('APISPORTS_API_KEY', 'test-key')
  vi.stubGlobal('fetch', fetchSpy)
  fetchSpy.mockReset().mockImplementation(async () => priced())
  recordCall.mockClear()
  gameOddsGroupBy.mockReset().mockResolvedValue([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  api = await import('@/lib/api-sports')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('when a stored line is due', () => {
  const due = (kickoff: number, lastHoursAgo: number | null, hourly = false) => isOddsRefreshDue({
    startTime: at(kickoff), lastFetchedAt: lastHoursAgo == null ? null : at(-lastHoursAgo), now: NOW, hourly })

  it('asks every 12 hours early in the week, every 6 on game day, and every hour near kickoff', () => {
    expect([due(72, 11), due(72, 12)]).toEqual([false, true])
    expect([due(12, 5), due(12, 6)]).toEqual([false, true])
    expect([due(2, 0.5), due(2, 1)]).toEqual([false, true])
  })
  it('always asks about a game it has never priced', () => expect(due(150, null)).toBe(true))
  it('collects one closing line after kickoff, then stops', () => {
    expect(due(-1, 5)).toBe(true)      // last quote was four hours before kickoff
    expect(due(-1, 1.5)).toBe(false)   // half an hour before kickoff is the closing line
    expect(due(-5, 4.5)).toBe(false)   // already collected after kickoff
  })
  it('keeps the hourly sweep when the plan can afford it', () => expect(due(72, 1, true)).toBe(true))

  it('a full NFL Sunday fits inside 100 requests', () => {
    // 10 early games, 3 late, 1 night game, seen by an hourly job over one UTC day.
    const kickoffs = [...Array(10).fill(18), ...Array(3).fill(21.4), 25.3].map((h) => new Date(Date.UTC(2026, 11, 20) + h * HOUR))
    let calls = 0
    for (const startTime of kickoffs) {
      let last: Date | null = new Date(Date.UTC(2026, 11, 19, 20))
      for (let h = 0; h < 24; h++) {
        const now = new Date(Date.UTC(2026, 11, 20, h, 25))
        if (isOddsRefreshDue({ startTime, lastFetchedAt: last, now })) { calls++; last = now }
      }
    }
    expect(calls).toBeLessThan(95)
    expect(calls).toBeGreaterThan(50)
  })
})

describe('the odds sync', () => {
  it('spends no request on a line that is still current', async () => {
    sportsGameFindMany.mockResolvedValue([game('a', 72), game('b', 2)])
    gameOddsGroupBy.mockResolvedValue([
      { gameExternalId: 'a', _max: { fetchedAt: at(-3) } }, { gameExternalId: 'b', _max: { fetchedAt: at(-3) } }])
    const summary = await api.syncAPISportsGameOddsToDb({ season: '2026', sport: 'NFL' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toContain('game=b')
    expect(summary).toMatchObject({ gamesConsidered: 2, gamesCurrent: 1, gamesFetched: 1, gamesWaiting: 0 })
  })

  it('stops at the daily limit and says how many games are waiting', async () => {
    sportsGameFindMany.mockResolvedValue([game('a', 2), game('b', 2), game('c', 2)])
    fetchSpy.mockImplementationOnce(async () => priced()).mockImplementation(async () => refused())
    const summary = await api.syncAPISportsGameOddsToDb({ season: '2026', sport: 'NFL' })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(summary).toMatchObject({ gamesFetched: 1, gamesWaiting: 2, endpointFailures: 0 })
  })

  it('college stops while the NFL still has its share', async () => {
    sportsGameFindMany.mockResolvedValue([game('a', 2), game('b', 2)])
    fetchSpy.mockImplementation(async () => priced(ODDS_NFL_RESERVE_CALLS - 1))
    const college = await api.syncAPISportsGameOddsToDb({ season: '2026', sport: 'NCAAF' })
    expect(college).toMatchObject({ gamesFetched: 1, gamesWaiting: 1 })
    const nfl = await api.syncAPISportsGameOddsToDb({ season: '2026', sport: 'NFL' })
    expect(nfl).toMatchObject({ gamesFetched: 2, gamesWaiting: 0 })
  })
})

/**
 * The vendor allows a few requests a minute, and this client then holds every request for 62 seconds. The NFL photo job
 * sat through three of those holds a night (2026-12-18, 19, 22, 23): 186 of its 240 seconds, 17 to 24 players tried and
 * none finished, while Sleeper could have answered.
 */
describe('the per-minute pause', () => {
  const lastOfTheMinute = () => ({ ...answer({ response: [], errors: {} }), headers: new Headers({ 'X-RateLimit-Remaining': '1' }) })
  /** 'waiting' when the call has not settled after a moment; the pause itself lasts 62 seconds. */
  const settled = (call: Promise<unknown>) => Promise.race([
    call.then(() => 'answered', (e: Error) => e.message),
    new Promise<string>((resolve) => setTimeout(() => resolve('waiting'), 250)),
  ])
  beforeEach(() => { fetchSpy.mockImplementation(async () => lastOfTheMinute()) })

  it('a player search steps aside at once, so the photo can come from another source', async () => {
    await api.fetchAPISportsPlayerBySearch('Josh Allen')
    expect(await settled(api.fetchAPISportsPlayerBySearch('Bijan Robinson'))).toContain('per-minute limit')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('so does a search that was already in line when the pause began', async () => {
    const first = api.fetchAPISportsPlayerBySearch('Josh Allen')
    const second = settled(api.fetchAPISportsPlayerBySearch('Bijan Robinson'))
    await first
    expect(await second).toContain('per-minute limit')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('does not wait behind a request that is sitting the pause out', async () => {
    await api.fetchAPISportsPlayerBySearch('Josh Allen')
    void api.fetchAPISportsOdds('1').catch(() => {})
    expect(await settled(api.fetchAPISportsPlayerBySearch('Bijan Robinson'))).toContain('per-minute limit')
  })

  it('searches again once the minute is over', async () => {
    await api.fetchAPISportsPlayerBySearch('Josh Allen')
    vi.setSystemTime(new Date(NOW.getTime() + 63_000))
    expect(await settled(api.fetchAPISportsPlayerBySearch('Bijan Robinson'))).toBe('answered')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('CONTROL: game odds have no other source, so they still wait', async () => {
    await api.fetchAPISportsPlayerBySearch('Josh Allen')
    expect(await settled(api.fetchAPISportsOdds('1'))).toBe('waiting')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe('a spent daily allowance', () => {
  it('sends nothing more until midnight UTC, then asks again', async () => {
    fetchSpy.mockImplementation(async () => refused())
    await expect(api.fetchAPISportsOdds('1')).rejects.toSatisfy(api.isApiSportsDailyLimitError)
    await expect(api.fetchAPISportsOdds('2')).rejects.toSatisfy(api.isApiSportsDailyLimitError)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    vi.setSystemTime(new Date('2026-12-21T00:00:01Z'))
    fetchSpy.mockImplementation(async () => priced())
    await expect(api.fetchAPISportsOdds('3')).resolves.toHaveLength(1)
  })

  it('counts a refused request once', async () => {
    fetchSpy.mockImplementation(async () => refused())
    await api.fetchAPISportsOdds('1').catch(() => {})
    expect(recordCall).toHaveBeenCalledTimes(1)
  })

  it('leaves the odds their share when headshots search for players', async () => {
    fetchSpy.mockImplementation(async () => answer({ response: [], errors: {} }, ODDS_NFL_RESERVE_CALLS - 1))
    await api.fetchAPISportsPlayerBySearch('Josh Allen')
    await expect(api.fetchAPISportsPlayerBySearch('Bijan Robinson')).rejects.toSatisfy(api.isApiSportsDailyLimitError)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: another vendor error is not read as the daily limit', async () => {
    fetchSpy.mockImplementation(async () => answer({ response: [], errors: { plan: 'Free plans do not have access to this season' } }))
    const error = await api.fetchAPISportsOdds('1').catch((e) => e)
    expect(api.isApiSportsDailyLimitError(error)).toBe(false)
    await api.fetchAPISportsOdds('2').catch(() => {})
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})
