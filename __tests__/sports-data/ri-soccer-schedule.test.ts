/** @vitest-environment node */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Soccer's slate and weeks. One pool spans EPL, La Liga and Serie A, and SportsGame holds only the
 * EPL, so the finalizer reads the Rolling Insights season schedule for all three — captured with
 * probe.sh into fixtures/schedule-season.SOCCER.<LEAGUE>.json (2026-27, 1,179 rows). And soccer stops
 * for international breaks, so its weeks are GAMEWEEKS: only the Friday-to-Thursday windows that hold
 * a game, or an empty week could never seal.
 */

const h = vi.hoisted(() => ({ riFetchRows: vi.fn() }))
vi.mock('@/lib/workers/providers/rollingInsightsRest', () => ({
  riFetchRows: (...a: unknown[]) => h.riFetchRows(...a),
}))

import { parseRiScheduleSeason, syncRiSeasonSchedule } from '@/lib/sports-data/riSeasonSchedule'
import { readWeekSlate } from '@/lib/redraft/weekFinalizer'
import { resolveSportWeek } from '@/lib/season-week/seasonWeekService'
import { DATE_WINDOWED_SPORTS, RI_SCHEDULE_SLATE_SPORTS } from '@/lib/redraft/weekGames'
import {
  dailySportWeekForInstant,
  resolveDailySportSeasonStart,
  resolveDailySportWeekWindow,
} from '@/lib/season-week/dailySportSeasonStarts'
import { relabelDailySportWeeks } from '@/lib/season-week/sportWeekSignal'
import { deriveVerifiedSoccerCalendar } from '@/lib/sports-data/verifiedSoccerCalendar'
import { clearVerifiedSoccerGameweeks } from '@/lib/season-week/dailySportSeasonStarts'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { canRunSeasonForSport } from '@/lib/sport-scope'

const LEAGUES = ['EPL', 'LALIGA', 'SERIEA'] as const
const fixture = (league: string) =>
  (JSON.parse(readFileSync(path.join(process.cwd(), 'contracts', 'rolling-insights', 'fixtures', `schedule-season.SOCCER.${league}.json`), 'utf8')) as {
    data: Record<string, unknown[]>
  }).data[league]
const ROWS = Object.fromEntries(LEAGUES.map((l) => [l, fixture(l)])) as Record<(typeof LEAGUES)[number], unknown[]>

function memoryCache() {
  const store = new Map<string, unknown>()
  const db = {
    sportsDataCache: {
      upsert: vi.fn(async ({ where, create }: { where: { cacheKey: string }; create: { data: unknown } }) => {
        store.set(where.cacheKey, create.data)
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      findMany: vi.fn(async ({ where }: { where: { cacheKey: { in: string[] } } }) =>
        where.cacheKey.in.filter((k) => store.has(k)).map((k) => ({ cacheKey: k, data: store.get(k) })),
      ),
      findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) =>
        store.has(where.cacheKey) ? { data: store.get(where.cacheKey) } : null,
      ),
    },
  }
  return { store, db }
}
const ok = (r: unknown[]) => ({ rows: r, notModified: false, unsupported: false, error: null })
const byLeague = (overrides: Partial<Record<string, unknown>> = {}) =>
  h.riFetchRows.mockImplementation(async (_e: string, req: { league?: string }) =>
    (overrides[req.league ?? ''] as never) ?? ok(ROWS[req.league as (typeof LEAGUES)[number]] ?? []),
  )

beforeEach(() => vi.clearAllMocks())

describe('the captured schedules', () => {
  it('parse whole: every row, dated by the Eastern day in its id', () => {
    for (const l of LEAGUES) expect(parseRiScheduleSeason(ROWS[l])).toHaveLength(ROWS[l].length)
    expect(LEAGUES.map((l) => ROWS[l].length)).toEqual([398, 397, 384])
  })

  it('soccer is date-windowed and reads the RI schedule slate', () => {
    expect(DATE_WINDOWED_SPORTS).toContain('SOCCER')
    expect(RI_SCHEDULE_SLATE_SPORTS).toContain('SOCCER')
  })
})

describe('syncRiSeasonSchedule — SOCCER is three schedules, all or nothing', () => {
  it('fetches each league and stores their games merged by day', async () => {
    byLeague()
    const { store, db } = memoryCache()
    const r = await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: db as never })
    expect(h.riFetchRows.mock.calls.map((c) => (c[1] as { league?: string }).league)).toEqual(['EPL', 'LALIGA', 'SERIEA'])
    expect(r.games).toBe(398 + 397 + 384)
    expect((store.get('SOCCER:rischedule:2026:calendar') as { starts: string[] }).starts).toHaveLength(38)
    // 22 Aug 2026: EPL, La Liga and Serie A all played.
    const day = store.get('SOCCER:rischedule:2026:2026-08-22') as { games: Array<{ gameId: string }> }
    const ids = new Set(day.games.map((g) => g.gameId))
    for (const l of LEAGUES) {
      const expected = parseRiScheduleSeason(ROWS[l]).filter((g) => g.day === '2026-08-22')
      expect(expected.length).toBeGreaterThan(0)
      for (const g of expected) expect(ids.has(g.gameId)).toBe(true)
    }
  })

  it('repairs a reciprocal replacement and collapses league-confirmed duplicates before publishing', async () => {
    type ProviderGame = { game_ID: string; status: string; replaced_by?: string | null; game_time: string }
    const epl = (ROWS.EPL as ProviderGame[]).filter((row) => !['20261031-9-21', '20261101-9-21'].includes(row.game_ID))
    const original = (ROWS.EPL as ProviderGame[]).find((row) => row.game_ID === '20261031-9-21') ??
      (ROWS.EPL as ProviderGame[]).find((row) => row.game_ID === '20261101-9-21')!
    epl.push(
      { ...original, game_ID: '20261031-9-21', status: 'replaced', replaced_by: '20261101-9-21', game_time: '2026-10-31T20:00:00Z' },
      { ...original, game_ID: '20261101-9-21', status: 'replaced', replaced_by: '20261031-9-21', game_time: '2026-11-01T14:00:00Z' },
    )
    const spanish = (ROWS.LALIGA as ProviderGame[]).filter((row) => row.game_ID !== '20261205-33-32')
    const placeholder = spanish.find((row) => row.game_ID === '20261206-33-32')!
    spanish.push({ ...placeholder, game_ID: '20261205-33-32', status: 'scheduled', replaced_by: null, game_time: '2026-12-05T20:00:00Z' })
    byLeague({ EPL: ok(epl), LALIGA: ok(spanish) })

    const { store, db } = memoryCache()
    const result = await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: db as never })
    expect(result.error).toBeNull()
    const key = 'SOCCER:rischedule:2026:'
    const fixtures = (day: string) => (store.get(key + day) as { games: Array<{ gameId: string }> }).games
    expect(fixtures('2026-10-31')).toContainEqual(expect.objectContaining({
      gameId: '20261031-9-21', status: 'completed', replacedBy: null, resultSource: expect.stringContaining('premierleague.com'),
    }))
    expect(fixtures('2026-11-01')).toContainEqual(expect.objectContaining({
      gameId: '20261101-9-21', status: 'replaced', replacedBy: '20261031-9-21',
    }))
    expect(fixtures('2026-12-06')).toContainEqual(expect.objectContaining({
      gameId: '20261206-33-32', status: 'replaced', replacedBy: '20261205-33-32',
    }))
    expect((store.get(key + 'calendar') as { starts: string[] }).starts).toHaveLength(38)

    const dateWindow = resolveDailySportWeekWindow('SOCCER', 2026, 10)!
    const findMany = vi.fn()
    const slate = () => readWeekSlate({ ...db, playerGameStat: { findMany } } as never, {
      sport: 'SOCCER', season: 2026, week: 10, seasonType: 'regular', dateWindow,
    })
    findMany.mockResolvedValue([])
    const missing = await slate()
    const players = ['AVL', 'FUL'].flatMap((team) => Array.from({ length: 11 }, (_, i) => ({
      playerId: team + i, team, normalizedStatMap: { group: 'fielders', stats: { minutes_played: 90 } },
    })))
    findMany.mockResolvedValue([...players.slice(1), players[1]])
    expect(await slate()).toEqual(missing)
    findMany.mockResolvedValue(players)
    expect(await slate()).toMatchObject({ final: missing.final + 1, unfinished: missing.unfinished - 1 })
  })

  it('keeps the published calendar when an unknown duplicate could be either kickoff', async () => {
    const epl = ROWS.EPL as Array<{ game_ID: string; status: string; replaced_by?: string | null }>
    const original = epl.find((row) => row.status === 'scheduled' && !row.replaced_by)!
    byLeague({ EPL: ok([...epl, { ...original, game_ID: '20261207-unknown-duplicate' }]) })
    const { store, db } = memoryCache()
    const current = { starts: ['existing'] }
    store.set('SOCCER:rischedule:2026:calendar', current)
    const result = await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: db as never })
    expect(result.error).toMatch(/unresolved fixture/)
    expect(store.get('SOCCER:rischedule:2026:calendar')).toBe(current)
    expect(db.sportsDataCache.upsert).not.toHaveBeenCalled()
  })

  it('resolves the scheduled scoring week from all three cached Soccer competitions', async () => {
    byLeague()
    const { db } = memoryCache()
    const sync = await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: db as never })
    expect(sync.error).toBeNull()
    const findMany = vi.fn().mockResolvedValue([])
    const result = await resolveSportWeek('SOCCER', 2026, {
      prisma: { ...db, sportsGame: { findMany } } as never,
      now: new Date('2026-11-07T17:00:00Z'),
    })
    expect(result).toMatchObject({ ok: true, sportWeek: 11, seasonType: 'regular' })
    expect(findMany).not.toHaveBeenCalled()
  })

  it('writes NOTHING when one league answers 304 — two of three would seal weeks missing a league', async () => {
    byLeague({ LALIGA: { rows: [], notModified: true, unsupported: false, error: null } })
    const { store, db } = memoryCache()
    const r = await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: db as never })
    expect(r.notModified).toBe(true)
    expect(store.size).toBe(0)
    expect(db.sportsDataCache.upsert).not.toHaveBeenCalled()
  })

  it('writes NOTHING when one league returns a 200 with no games', async () => {
    byLeague({ SERIEA: ok([]) })
    const { store, db } = memoryCache()
    const r = await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: db as never })
    expect(r.error).toMatch(/SERIEA/)
    expect(store.size).toBe(0)
  })

  it('[control] NCAAB still makes one call, with no league', async () => {
    h.riFetchRows.mockResolvedValue(ok([]))
    await syncRiSeasonSchedule({ sport: 'NCAAB', season: 2026, db: memoryCache().db as never })
    expect(h.riFetchRows).toHaveBeenCalledTimes(1)
    expect((h.riFetchRows.mock.calls[0]![1] as { league?: string }).league).toBeUndefined()
  })
})

describe('future soccer calendar certification', () => {
  it('activates a complete next-season schedule after a restart and refuses a partial league', async () => {
    const shifted = new Map(LEAGUES.map((league) => [league, parseRiScheduleSeason(ROWS[league]).map((game) => ({
      ...game, day: new Date(Date.parse(`${game.day}T00:00:00Z`) + 364 * 86_400_000).toISOString().slice(0, 10),
    }))]))
    const starts = deriveVerifiedSoccerCalendar(2027, shifted)
    expect(starts).toHaveLength(38)
    expect(deriveVerifiedSoccerCalendar(2027, new Map([['EPL', shifted.get('EPL')!]]))).toBeNull()
    const regularEpl = shifted.get('EPL')!.find((game) => game.seasonType === 'regular' && !game.replacedBy)!
    const overfull = new Map(shifted)
    // A 381st fixture: a pairing the league does not have. (The same pairing listed twice is a moved
    // game, covered below.)
    overfull.set('EPL', [...shifted.get('EPL')!, { ...regularEpl, gameId: 'extra-regular-game', awayTeamId: 'extra-club' }])
    expect(deriveVerifiedSoccerCalendar(2027, overfull)).toBeNull()
    const { store, db } = memoryCache()
    store.set('SOCCER:rischedule:2027:calendar', { season: 2027, starts })
    try {
      expect(canRunSeasonForSport('SOCCER', 2027)).toBe(false)
      const resolved = await ensureDailySportSeasonStart('SOCCER', 2027, { db: db as never })
      expect(resolved.source).toBe('schedule')
      expect(canRunSeasonForSport('SOCCER', 2027)).toBe(true)
      expect(resolveDailySportWeekWindow('SOCCER', 2027, 38)?.start.toISOString().slice(0, 10)).toBe(starts![37])
    } finally {
      clearVerifiedSoccerGameweeks()
    }
  })
})

describe('a moved game is one fixture, not two', () => {
  const parsed = () => new Map(LEAGUES.map((l) => [l as string, parseRiScheduleSeason(ROWS[l]).map((g) => ({ ...g, competition: l }))]))
  const clone = (row: unknown, over: Record<string, unknown>) => ({ ...(row as Record<string, unknown>), ...over })
  // Levante v Athletic Club, called off on 16 Sep 2026: the fixture's own postponed row.
  const postponed = () => (ROWS.LALIGA as Array<Record<string, unknown>>).find((r) => r.status === 'postponed')!

  it('[control] the captured schedules certify as they stand', () => {
    expect(postponed().game_ID).toBe('20260916-28-70')
    expect(deriveVerifiedSoccerCalendar(2026, parsed())?.length).toBe(38)
  })

  it('🛑 a postponed game listed again on its new date still certifies (production, 2026-11-02)', () => {
    // The vendor keeps the old row `postponed` with no `replaced_by` and adds the new date beside it.
    const replay = clone(postponed(), { game_ID: '20261021-28-70', game_time: 'Wed, 21 Oct 2026 19:30:00 GMT', status: 'completed' })
    const leagues = parsed()
    leagues.set('LALIGA', parseRiScheduleSeason([...ROWS.LALIGA, replay]).map((g) => ({ ...g, competition: 'LALIGA' })))
    const before = deriveVerifiedSoccerCalendar(2026, parsed())
    expect(deriveVerifiedSoccerCalendar(2026, leagues)).toEqual(before)
  })

  it('a rescheduled game listed on both dates before the old one is marked replaced still certifies', () => {
    const row = (ROWS.EPL as Array<Record<string, unknown>>).find((r) => r.status === 'scheduled' && String(r.game_ID).startsWith('202703'))!
    const [, away, home] = String(row.game_ID).split('-')
    const moved = clone(row, { game_ID: `20270415-${away}-${home}`, game_time: 'Thu, 15 Apr 2027 19:00:00 GMT' })
    const leagues = parsed()
    leagues.set('EPL', parseRiScheduleSeason([...ROWS.EPL, moved]).map((g) => ({ ...g, competition: 'EPL' })))
    expect(deriveVerifiedSoccerCalendar(2026, leagues)?.length).toBe(38)
  })

  it('🛑 two rows retired in favour of each other are still one fixture (production, 2026-11-02)', () => {
    // Aston Villa v Fulham: 10-31 `replaced` by 11-01 and 11-01 `replaced` by 10-31. Dropping both
    // left the EPL at 379.
    const row = (ROWS.EPL as Array<Record<string, unknown>>).find((r) => r.status === 'completed')!
    const [day, away, home] = String(row.game_ID).split('-')
    const next = String(Number(day) + 1)
    const a = clone(row, { status: 'replaced', replaced_by: `${next}-${away}-${home}` })
    const b = clone(row, { game_ID: `${next}-${away}-${home}`, status: 'replaced', replaced_by: row.game_ID })
    const leagues = parsed()
    leagues.set('EPL', parseRiScheduleSeason([...ROWS.EPL.filter((r) => r !== row), a, b]).map((g) => ({ ...g, competition: 'EPL' })))
    expect(leagues.get('EPL')!.filter((g) => g.replacedBy || g.status === 'replaced').length).toBeGreaterThanOrEqual(20)
    expect(deriveVerifiedSoccerCalendar(2026, leagues)).toEqual(deriveVerifiedSoccerCalendar(2026, parsed()))
  })

  it('[control] a league genuinely short of a fixture is still refused', () => {
    const leagues = parsed()
    const drop = (ROWS.SERIEA as Array<Record<string, unknown>>).find((r) => r.status === 'scheduled')!
    leagues.set('SERIEA', parseRiScheduleSeason(ROWS.SERIEA.filter((r) => r !== drop)).map((g) => ({ ...g, competition: 'SERIEA' })))
    expect(deriveVerifiedSoccerCalendar(2026, leagues)).toBeNull()
  })

  it('[control] a fixture that is not in the league’s 380 is still refused', () => {
    // A 381st pairing: the same two clubs with home and away swapped a third time cannot exist, so
    // invent a club. Only a duplicate of a known pairing is forgiven.
    const extra = clone(postponed(), { game_ID: '20261021-28-9999', away_team_ID: 9999, away_team: 'Nobody FC', status: 'scheduled', game_time: 'Wed, 21 Oct 2026 19:30:00 GMT' })
    const leagues = parsed()
    leagues.set('LALIGA', parseRiScheduleSeason([...ROWS.LALIGA, extra]).map((g) => ({ ...g, competition: 'LALIGA' })))
    expect(deriveVerifiedSoccerCalendar(2026, leagues)).toBeNull()
  })
})

describe('gameweeks', () => {
  const liveGames = LEAGUES.flatMap((l) => parseRiScheduleSeason(ROWS[l])).filter((g) => g.status !== 'replaced')

  it('are 38 windows, the last starting 28 May 2027', () => {
    expect(resolveDailySportWeekWindow('SOCCER', 2026, 1)?.start.toISOString()).toBe('2026-08-14T00:00:00.000Z')
    expect(resolveDailySportWeekWindow('SOCCER', 2026, 38)?.start.toISOString()).toBe('2027-05-28T00:00:00.000Z')
    expect(resolveDailySportWeekWindow('SOCCER', 2026, 39)).toBeNull()
    expect(resolveDailySportSeasonStart('SOCCER', 2026)).toBe('2026-08-14T00:00:00.000Z')
  })

  it('skip the international break: gameweek 6 is 18 Sep, gameweek 7 is 9 Oct', () => {
    expect(resolveDailySportWeekWindow('SOCCER', 2026, 6)?.start.toISOString().slice(0, 10)).toBe('2026-09-18')
    expect(resolveDailySportWeekWindow('SOCCER', 2026, 7)?.start.toISOString().slice(0, 10)).toBe('2026-10-09')
    expect(dailySportWeekForInstant('SOCCER', 2026, new Date('2026-10-01T12:00:00Z'))).toBeNull()
  })

  it('every scheduled game falls in exactly one gameweek, and every gameweek holds a game', () => {
    const counts = new Map<number, number>()
    const orphans: string[] = []
    for (const g of liveGames) {
      const week = dailySportWeekForInstant('SOCCER', 2026, new Date(`${g.day}T12:00:00Z`))
      if (week == null) orphans.push(g.gameId)
      else counts.set(week, (counts.get(week) ?? 0) + 1)
    }
    expect(orphans).toEqual([])
    expect([...counts.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: 38 }, (_, i) => i + 1))
  })

  it('window and week agree in both directions', () => {
    for (let w = 1; w <= 38; w++) {
      const win = resolveDailySportWeekWindow('SOCCER', 2026, w)!
      expect(dailySportWeekForInstant('SOCCER', 2026, win.start)).toBe(w)
      expect(dailySportWeekForInstant('SOCCER', 2026, new Date(win.end.getTime() - 1))).toBe(w)
    }
  })

  it('[control] NHL is unchanged seven-day arithmetic from its opener', () => {
    expect(resolveDailySportWeekWindow('NHL', 2026, 2)?.start.toISOString()).toBe('2026-10-06T00:00:00.000Z')
    expect(dailySportWeekForInstant('NHL', 2026, new Date('2026-10-06T01:00:00Z'))).toBe(2)
    expect(resolveDailySportWeekWindow('MLB', 2028, 1)).toBeNull()
  })

  it('the roller relabels by gameweek and drops a kickoff inside a break', () => {
    const rows = [
      { week: 0, seasonType: null, startTime: new Date('2026-09-19T14:00:00Z'), status: 'FT', source: 'thesportsdb', fetchedAt: null },
      { week: 0, seasonType: null, startTime: new Date('2026-10-01T23:00:00Z'), status: 'scheduled', source: 'espn_live', fetchedAt: null },
      { week: 0, seasonType: null, startTime: new Date('2026-10-10T14:00:00Z'), status: 'NS', source: 'thesportsdb', fetchedAt: null },
    ] as never
    const out = relabelDailySportWeeks(rows, new Date('2026-08-14T00:00:00Z'), (k) => dailySportWeekForInstant('SOCCER', 2026, k))
    expect(out.map((r) => r.week)).toEqual([6, 7])
  })
})

describe('readWeekSlate — a soccer gameweek', () => {
  const prismaWith = (cache: ReturnType<typeof memoryCache>['db']) =>
    ({ ...cache, sportsGame: { findMany: vi.fn(async () => []) } }) as never

  it('reads all three leagues, and a postponed fixture is a blank that does not hold the week open', async () => {
    byLeague()
    const cache = memoryCache()
    await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: cache.db as never })
    // Gameweek 5 (11–17 Sep) holds Levante v Athletic, postponed with no new date.
    const window = resolveDailySportWeekWindow('SOCCER', 2026, 5)!
    const slate = await readWeekSlate(prismaWith(cache.db), { sport: 'SOCCER', season: 2026, week: 5, seasonType: 'regular', dateWindow: window })
    const inWeek = LEAGUES.flatMap((l) => parseRiScheduleSeason(ROWS[l])).filter((g) => g.day >= '2026-09-11' && g.day < '2026-09-18')
    expect(slate.games).toBe(inWeek.length)
    expect(inWeek.some((g) => g.status === 'postponed')).toBe(true)
    expect(slate.unfinished).toBe(0)
    expect(slate.final).toBe(inWeek.filter((g) => g.status === 'completed').length)
    expect(slate.source).toBe('rolling_insights_schedule')
  })

  it('a future gameweek is held open by its scheduled games', async () => {
    byLeague()
    const cache = memoryCache()
    // Synced BEFORE the gameweek, which is what makes it a future one. A schedule re-read more than three days
    // after a game's start that still calls it `scheduled` reads it as never played (weekFinalizer.ts).
    await syncRiSeasonSchedule({ sport: 'SOCCER', season: 2026, db: cache.db as never, now: new Date('2026-09-20T12:00:00Z') })
    const window = resolveDailySportWeekWindow('SOCCER', 2026, 7)!
    const slate = await readWeekSlate(prismaWith(cache.db), { sport: 'SOCCER', season: 2026, week: 7, seasonType: 'regular', dateWindow: window })
    const inWeek = LEAGUES.flatMap((l) => parseRiScheduleSeason(ROWS[l])).filter((g) => g.day >= '2026-10-09' && g.day < '2026-10-16')
    const scheduled = inWeek.filter((g) => g.status === 'scheduled').length
    expect(scheduled).toBe(30) // ten fixtures per league
    expect(slate.games).toBe(inWeek.length)
    expect(slate.unfinished).toBe(scheduled)
    expect(slate.cancelled).toBe(inWeek.length - scheduled) // replaced rows
  })

  it('[control] NCAAB still holds a week open on a postponed game', async () => {
    const cache = memoryCache()
    cache.store.set('NCAAB:rischedule:2026:meta', {})
    cache.store.set('NCAAB:rischedule:2026:2026-11-03', {
      games: [{ gameId: 'x', day: '2026-11-03', startTime: '2026-11-03T23:00:00.000Z', status: 'postponed', seasonType: 'regular', eventName: null, replacedBy: null }],
    })
    const window = { start: new Date('2026-11-02T00:00:00Z'), end: new Date('2026-11-09T00:00:00Z') }
    const slate = await readWeekSlate(prismaWith(cache.db), { sport: 'NCAAB', season: 2026, week: 1, seasonType: 'regular', dateWindow: window })
    expect(slate.unfinished).toBe(1)
  })
})
