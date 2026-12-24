// @vitest-environment node
/**
 * The scheduled upkeep of college basketball recruiting ranks (lib/devy/cbbdRecruitingRefresh.ts): which classes are
 * asked for, how a season's roster links are read across several runs, and that a bad answer never takes a rank away.
 *
 * Roster and recruit shapes are the committed captures' (contracts/cbbd/fixtures). No network: every call is a stub.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  classesDue, ENOUGH_ATHLETE_IDS, linksDue, NO_ROSTERS_YET_AFTER, parseRefreshState, RECRUITING_REFRESH_STATE_KEY, refreshCbbdRecruiting,
} from '@/lib/devy/cbbdRecruitingRefresh'
import { CBBD_ATHLETE_ESPN_KEY_PREFIX } from '@/lib/devy/cbbdAthleteEspnLinkStore'
import { CBBD_RECRUITS_KEY_PREFIX, type StoredBasketballRecruitClass } from '@/lib/devy/cbbdRecruitsStore'
import { loadNbaProspectRecruiting } from '@/lib/devy/nbaProspectRecruiting'

const DAY = 86_400_000
/** Season 2027 (2026-27): its freshmen are the class of 2026. */
const T0 = new Date('2027-01-10T12:00:00Z')
const plus = (days: number) => new Date(T0.getTime() + days * DAY)
const SEASON = 2027

const rows = new Map<string, any>()
const db = {
  sportsDataCache: {
    findMany: async ({ where }: any) => where.cacheKey.in.filter((k: string) => rows.has(k)).map((k: string) => ({ cacheKey: k, data: structuredClone(rows.get(k)) })),
    findUnique: async ({ where }: any) => (rows.has(where.cacheKey) ? { data: structuredClone(rows.get(where.cacheKey)) } : null),
    upsert: async ({ where, update }: any) => { rows.set(where.cacheKey, structuredClone(update.data)); return {} },
  },
}
const ok = (data: unknown) => ({ ok: true as const, data })
const failed = (kind: string, status: number | null = null) => ({ ok: false as const, failure: { kind, status, message: `CFBD said ${kind}`, path: '/x' } })

/** `n` recruits of a class, the first `ids` of them with an athlete id, each committed to one of `schools`. */
const stored = (classYear: number, n: number, ids: number, fetchedAt: Date, schools = ['Duke']): StoredBasketballRecruitClass => ({
  classYear, fetchedAt: fetchedAt.toISOString(), source: 'test',
  recruits: Array.from({ length: n }, (_, i) => ({ athleteId: i < ids ? classYear * 1000 + i : null, name: `R${classYear}-${i}`, position: 'G', nationalRank: i + 1, committedTo: schools[i % schools.length]! })),
})
/** The same class as CBBD sends it. */
const wire = (classYear: number, n: number, ids: number, schools = ['Duke']) => stored(classYear, n, ids, T0, schools).recruits.map((r, i) => ({
  id: i, athleteId: r.athleteId, year: classYear, name: r.name, position: 'PG', stars: null, rating: null, ranking: r.nationalRank, committedTo: { id: 1, name: r.committedTo! },
}))
const roster = (team: string, ids: number[], season = SEASON) => ({ teamId: 1, teamSourceId: '1', team, season, players: ids.map((id) => ({ id, sourceId: String(id + 5_000_000), name: `p${id}` })) })
const linksRow = (ids: number[], fetchedAt: Date) => ({ season: SEASON, fetchedAt: fetchedAt.toISOString(), schoolsRead: 1, schoolsUnread: [], conflicts: 0, links: ids.map((id) => [id, String(id + 5_000_000)]) })

const seed = (opts: { freshmanIds?: number; at?: Date; schools?: string[] } = {}) => {
  const at = opts.at ?? plus(-20)
  for (let y = 2022; y <= 2025; y++) rows.set(`${CBBD_RECRUITS_KEY_PREFIX}${y}`, stored(y, 100, 85, at, opts.schools))
  rows.set(`${CBBD_RECRUITS_KEY_PREFIX}2026`, stored(2026, 100, opts.freshmanIds ?? 0, at, opts.schools))
}
const run = (over: Record<string, unknown> = {}, now = T0) => {
  const { clock, deadlineAt, ...deps } = over as any
  return refreshCbbdRecruiting({
    now, deadlineAt: deadlineAt ?? 1_000_000,
    deps: { db, fetchRecruits: vi.fn(async (y: number) => ok(wire(y, 100, 0))), fetchRoster: vi.fn(async () => ok([])), quotaAllowed: async () => ({ allowed: true, reason: null }), sleep: async () => undefined, clock: clock ?? (() => 0), ...deps } as never,
  })
}
const state = () => rows.get(RECRUITING_REFRESH_STATE_KEY)
const idsOf = (y: number) => rows.get(`${CBBD_RECRUITS_KEY_PREFIX}${y}`).recruits.filter((r: any) => r.athleteId != null).length

beforeEach(() => rows.clear())

describe('the class of 2026, waiting for athlete ids', () => {
  it('is asked for once a week, one call, and the settled classes are left alone', async () => {
    seed()
    rows.set(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`, linksRow([1], plus(-20)))
    const fetchRecruits = vi.fn(async (y: number) => ok(wire(y, 100, 0)))
    expect(await run({ fetchRecruits })).toMatchObject({ calls: 1, classes: [{ year: 2026, outcome: 'stored', recruits: 100, withAthleteId: 0 }], links: { outcome: 'not due' }, errors: [], stopped: null })
    expect(fetchRecruits.mock.calls).toEqual([[2026]])
    // Four ticks a day: nothing more until a week has passed.
    for (const days of [0.25, 3, 6.9]) expect(await run({ fetchRecruits }, plus(days))).toMatchObject({ calls: 0 })
    expect(await run({ fetchRecruits }, plus(7))).toMatchObject({ calls: 1 })
  })

  it('gives a freshman his rank the run CBBD has numbered him, with no other call', async () => {
    seed()
    // His roster was read before his recruiting row had an id: he is already in the links (1,120 of 1,389 are).
    rows.set(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`, linksRow(Array.from({ length: 90 }, (_, i) => 2026_000 + i), plus(-20)))
    const load = () => loadNbaProspectRecruiting({ nextDraftYear: SEASON, now: T0, db: db as never })
    expect((await load()).size).toBe(0)
    const fetchRoster = vi.fn()
    expect(await run({ fetchRoster, fetchRecruits: async (y: number) => ok(wire(y, 100, 85)) })).toMatchObject({ calls: 1, classes: [{ year: 2026, outcome: 'stored', withAthleteId: 85 }] })
    expect(fetchRoster).not.toHaveBeenCalled()
    expect((await load()).get('espn:ncaab:7026000')).toMatchObject({ name: 'R2026-0', nationalRank: 1, classYear: 2026 })
    // Settled: never asked for again.
    expect(await run({}, plus(60))).toMatchObject({ calls: 0, classes: [] })
  })

  it('is never replaced by a poorer answer, and that answer still counts as this week’s', async () => {
    seed({ freshmanIds: 40 })
    rows.set(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`, linksRow([1], plus(-20)))
    expect(await run({ fetchRecruits: async (y: number) => ok(wire(y, 100, 0)) })).toMatchObject({ classes: [{ year: 2026, outcome: expect.stringMatching(/kept the stored class/) }] })
    expect(await run({ fetchRecruits: async () => ok([]) }, plus(8))).toMatchObject({ classes: [{ year: 2026, outcome: 'no recruits published' }] })
    expect(idsOf(2026)).toBe(40)
    expect(await run({}, plus(9))).toMatchObject({ calls: 0 })
  })

  it('a class never stored is fetched: a new season needs nobody to start it', async () => {
    seed()
    rows.delete(`${CBBD_RECRUITS_KEY_PREFIX}2026`)
    rows.set(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`, linksRow([1], T0))
    await run()
    expect(rows.get(`${CBBD_RECRUITS_KEY_PREFIX}2026`).recruits).toHaveLength(100)
    // July 2027 begins season 2028, whose new class is 2027.
    expect(classesDue({ season: 2028, now: new Date('2027-07-02T00:00:00Z'), stored: new Map(), checked: {} })).toEqual([2027, 2026, 2025, 2024, 2023])
  })

  it('the settled share leaves out classes that finished at 83-88%', () => {
    const at = plus(-400)
    const due = (ids: number) => classesDue({ season: SEASON, now: T0, stored: new Map([2022, 2023, 2024, 2025, 2026].map((y) => [y, stored(y, 100, y === 2025 ? ids : 90, at)])), checked: {} })
    expect(due(83)).toEqual([])
    expect(due(ENOUGH_ATHLETE_IDS * 100 - 1)).toEqual([2025])
  })
})

describe('a season’s links, read over several runs', () => {
  const schools = Array.from({ length: 40 }, (_, i) => `School ${String(i).padStart(2, '0')}`)
  const fetchRoster = () => vi.fn(async (_season: number, team: string) => ok([roster(team, [Number(team.slice(-2)) + 1])]))
  /** Each call takes one second of the clock. */
  const ticking = (perRun: number) => { let t = 0; return { clock: () => (t += 1000), deadlineAt: perRun * 1000 + 3_000 } }

  it('starts when the season has none, stores nothing until every school is read, then one row', async () => {
    seed({ freshmanIds: 85, schools })
    const f = fetchRoster()
    const outcomes: string[] = []
    for (let i = 0; i < 10 && !rows.has(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`); i++) outcomes.push((await run({ fetchRoster: f, ...ticking(12) }, plus(i / 4))).links.outcome)
    expect(outcomes.slice(0, -1).every((o) => o === 'in progress')).toBe(true)
    expect(outcomes.length).toBeGreaterThan(2)
    expect(outcomes.at(-1)).toBe('stored')
    // Every school once, none twice.
    expect(f.mock.calls.map(([, team]) => team)).toEqual(schools)
    const row = rows.get(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`)
    expect(row).toMatchObject({ season: SEASON, schoolsRead: 40, schoolsUnread: [], conflicts: 0 })
    expect(row.links).toHaveLength(40)
    expect(state().pass).toBeNull()
    expect(await run({ fetchRoster: f }, plus(20))).toMatchObject({ calls: 0, links: { outcome: 'not due' } })
  })

  it('an id with two partners is dropped even when its rosters were read in different runs', async () => {
    seed({ freshmanIds: 85, schools })
    const f = async (_s: number, team: string) => {
      const n = Number(team.slice(-2))
      const r = roster(team, [n + 1])
      if (n === 0) r.players.push({ id: 900, sourceId: '111', name: 'x' })
      if (n === 39) r.players.push({ id: 900, sourceId: '222', name: 'x' })
      return ok([r])
    }
    for (let i = 0; i < 10 && !rows.has(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`); i++) await run({ fetchRoster: f, ...ticking(12) }, plus(i / 4))
    const row = rows.get(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`)
    expect(row.conflicts).toBe(1)
    expect(row.links.some(([id]: [number]) => id === 900)).toBe(false)
  })

  it('stops after a few empty rosters when the season has none yet, and looks again in a week', async () => {
    seed({ freshmanIds: 85, schools })
    const empty = vi.fn(async () => ok([]))
    expect(await run({ fetchRoster: empty })).toMatchObject({ calls: NO_ROSTERS_YET_AFTER, links: { outcome: 'no rosters yet' } })
    expect(await run({ fetchRoster: empty }, plus(3))).toMatchObject({ calls: 0 })
    expect(await run({ fetchRoster: empty }, plus(7))).toMatchObject({ calls: NO_ROSTERS_YET_AFTER })
    // Last season's rosters are not this season's.
    expect(await run({ fetchRoster: async (_s: number, t: string) => ok([roster(t, [1], SEASON - 1)]) }, plus(14))).toMatchObject({ links: { outcome: 'no rosters yet' } })
    expect(rows.has(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`)).toBe(false)
  })

  it('stores nothing when more than a tenth of the schools could not be read', async () => {
    seed({ freshmanIds: 85, schools })
    const f = async (_s: number, team: string) => (Number(team.slice(-2)) >= 34 ? failed('http', 500) : ok([roster(team, [Number(team.slice(-2)) + 1])]))
    expect(await run({ fetchRoster: f })).toMatchObject({ links: { outcome: 'refused', reason: expect.stringMatching(/6 of 40/) } })
    expect(rows.has(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`)).toBe(false)
  })

  it.each(['network', 'rate_limit', 'quota', 'unauthorized'])('a %s failure ends the run without counting against the school', async (kind) => {
    seed({ freshmanIds: 85, schools })
    let calls = 0
    const res = await run({ fetchRoster: async (_s: number, team: string) => (++calls === 4 ? failed(kind) : ok([roster(team, [calls])])) })
    expect(res).toMatchObject({ stopped: `roster: ${kind}`, links: { outcome: 'in progress', read: 3 } })
    expect(state().pass).toMatchObject({ next: 3, unread: [] })
    const f = fetchRoster()
    await run({ fetchRoster: f }, plus(0.25))
    expect(f.mock.calls[0]![1]).toBe('School 03')
  })

  it('a half-read pass from last season, or two weeks old, starts again', async () => {
    seed({ freshmanIds: 85, schools })
    const half = { season: SEASON, startedAt: plus(-15).toISOString(), schools, next: 30, schoolsRead: 30, unread: [], pairs: [[7, '7']] }
    for (const pass of [half, { ...half, season: SEASON - 1, startedAt: plus(-1).toISOString() }]) {
      rows.set(RECRUITING_REFRESH_STATE_KEY, { classes: {}, linksCheckedAt: null, pass })
      rows.delete(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`)
      const f = fetchRoster()
      expect(await run({ fetchRoster: f })).toMatchObject({ links: { outcome: 'stored', links: 40 } })
      expect(f).toHaveBeenCalledTimes(40)
    }
  })

  it('is read again only when the row is a month old and most of the new class is not in it', () => {
    const newest = stored(2026, 100, 100, T0)
    const row = (linked: number, age: number) => linksRow(Array.from({ length: linked }, (_, i) => 2026_000 + i), plus(-age)) as never
    const due = (linked: number, age: number, checkedAt: any = null) => linksDue({ season: SEASON, now: T0, row: row(linked, age), newest, checkedAt })
    expect(due(59, 31)).toMatch(/59 of 100/)
    expect(due(60, 31)).toBeNull()
    expect(due(59, 29)).toBeNull()
    expect(due(59, 31, { season: SEASON, at: plus(-3).toISOString() })).toBeNull()
    // A class with no ids says nothing about the rosters.
    expect(linksDue({ season: SEASON, now: T0, row: row(1, 90), newest: stored(2026, 100, 0, T0), checkedAt: null })).toBeNull()
  })
})

describe('limits', () => {
  it('makes no call at the quota reserve, or without the time for one', async () => {
    seed()
    const fetchRecruits = vi.fn()
    const fetchRoster = vi.fn()
    expect(await run({ fetchRecruits, fetchRoster, quotaAllowed: async () => ({ allowed: false, reason: 'CFBD quota reserve' }) })).toMatchObject({ calls: 0, stopped: 'CFBD quota reserve' })
    expect(await run({ fetchRecruits, fetchRoster, deadlineAt: 2_000 })).toMatchObject({ calls: 0, stopped: 'time limit' })
    expect(fetchRecruits).not.toHaveBeenCalled()
    expect(fetchRoster).not.toHaveBeenCalled()
  })

  it('a failed class is asked for again on the next run, not next week', async () => {
    seed()
    rows.set(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}${SEASON}`, linksRow([1], T0))
    expect(await run({ fetchRecruits: async () => failed('http', 500) })).toMatchObject({ calls: 1, errors: [expect.stringMatching(/^class 2026: /)] })
    expect(await run({}, plus(0.25))).toMatchObject({ calls: 1, classes: [{ year: 2026, outcome: 'stored' }] })
  })

  it('a state row that is not ours to trust is read as empty', () => {
    expect(parseRefreshState(null)).toEqual({ classes: {}, linksCheckedAt: null, pass: null })
    expect(parseRefreshState({ classes: { 2026: 'soon' }, linksCheckedAt: { season: 2027 }, pass: { season: 2027, startedAt: T0.toISOString(), schools: ['A'], next: 9, schoolsRead: 0, unread: [], pairs: [] } }))
      .toEqual({ classes: {}, linksCheckedAt: null, pass: null })
  })

  it('runs as its own job on the intel tick, behind the shared quota gate and the trade-fact runway', () => {
    const code = readFileSync('app/api/cron/import-players/route.ts', 'utf8')
    const step = code.slice(code.indexOf("jobName: 'cron-cbbd-recruiting'"), code.indexOf('refreshCbbdRecruiting({'))
    expect(step).toContain('!cfbdGate.allowed')
    expect(step).toContain('TRADE_FACT_MIN_RUNWAY_MS')
    expect(code.indexOf("jobName: 'cron-cbbd-recruiting'")).toBeLessThan(code.indexOf("jobName: 'cron-sleeper-trade-facts'"))
  })
})
