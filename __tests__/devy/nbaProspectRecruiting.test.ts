// @vitest-environment node
/**
 * Feeding recruiting ranks into NBA prospect pricing (contracts/cbbd GAPS B-04 step 3, B-07):
 *
 *   - the CBBD athlete id -> ESPN id link, built from team rosters (fixture: contracts/cbbd/fixtures/roster-2026-duke.json)
 *   - the loader that joins stored recruiting rows to that link, keyed `espn:ncaab:<id>`
 *   - pricing a player on the part of his five-draft window that is still ahead of him
 *
 * No network: the adapter is replaced by a function that serves the committed fixture. No database: an in-memory
 * stand-in for `sportsDataCache`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import type { CbbdRosterTeam } from '@/lib/cbbd/cbbdFetch'
import { FUTURE_DISCOUNT, nbaMeasuredProspectValue, pickDynastyValue } from '@/lib/decision-os/trade/sportDynastyValue'
import { remainingDraftWindow, type BasketballDraftRateCell } from '@/lib/devy/basketballDraftRates'
import { linksFromRosters, refreshCbbdAthleteEspnLinks } from '@/lib/devy/cbbdAthleteEspnLinkIngest'
import { CBBD_ATHLETE_ESPN_KEY_PREFIX, parseStoredAthleteEspnLinks, readAthleteEspnLinks } from '@/lib/devy/cbbdAthleteEspnLinkStore'
import { toRecruitClass } from '@/lib/devy/cbbdRecruitsIngest'
import { CBBD_RECRUITS_KEY_PREFIX, type StoredBasketballRecruitClass } from '@/lib/devy/cbbdRecruitsStore'
import { loadNbaProspectRecruiting } from '@/lib/devy/nbaProspectRecruiting'

const fixture = (name: string) => JSON.parse(readFileSync(join(process.cwd(), 'contracts/cbbd/fixtures', name), 'utf8')).response
const DUKE_2026: CbbdRosterTeam = fixture('roster-2026-duke.json')[0]
const RECRUITS_2019: Array<Record<string, unknown>> = fixture('recruiting-2019.json')

function memoryDb(seed: Record<string, unknown> = {}) {
  const rows = new Map<string, unknown>(Object.entries(seed))
  return {
    rows,
    sportsDataCache: {
      findUnique: async ({ where }: { where: { cacheKey: string } }) => (rows.has(where.cacheKey) ? { data: rows.get(where.cacheKey) } : null),
      findMany: async ({ where }: { where: { cacheKey: { in: string[] } } }) =>
        where.cacheKey.in.filter((k) => rows.has(k)).map((cacheKey) => ({ cacheKey, data: rows.get(cacheKey) })),
      upsert: async ({ where, create }: { where: { cacheKey: string }; create: { data: unknown } }) => {
        rows.set(where.cacheKey, JSON.parse(JSON.stringify(create.data)))
      },
    },
  }
}
const ok = <T,>(data: T) => ({ ok: true as const, data })
const allowed = async () => ({ allowed: true, reason: null })
const noSleep = async () => undefined

describe('the recruiting row keeps the school he committed to', () => {
  it('reads committedTo.name from the capture, and null when uncommitted', () => {
    const built = toRecruitClass(2019, RECRUITS_2019, new Date('2026-12-21T00:00:00Z'))
    if (!built.ok) throw new Error(built.reason)
    const wire = RECRUITS_2019.filter((r) => (r.committedTo as { name?: string } | null)?.name).length
    expect(wire).toBe(464)
    expect(built.row.recruits.filter((r) => r.committedTo).length).toBe(wire)
    const wiseman = built.row.recruits.find((r) => r.athleteId === 34891)!
    expect(wiseman.committedTo).toBe('Memphis')
  })
})

describe('linksFromRosters', () => {
  it('links every Duke player by id, never by name', () => {
    const { links, conflicts } = linksFromRosters([DUKE_2026])
    expect(conflicts).toBe(0)
    expect(links).toHaveLength(13)
    expect(links).toContainEqual([198977, '5041935']) // Cameron Boozer
    expect(links.every(([a, e]) => Number.isInteger(a) && /^\d+$/.test(e))).toBe(true)
  })

  it('skips a player missing either id', () => {
    const team = { ...DUKE_2026, players: [{ id: 1, sourceId: null, name: 'No ESPN' }, { id: 2, sourceId: 'abc', name: 'Bad ESPN' }, { id: 3, sourceId: '77', name: 'Fine' }] }
    expect(linksFromRosters([team as CbbdRosterTeam, null]).links).toEqual([[3, '77']])
  })

  it('drops both sides of an id that has two partners', () => {
    const a = { ...DUKE_2026, players: [{ id: 1, sourceId: '10', name: 'A' }, { id: 2, sourceId: '20', name: 'B' }, { id: 3, sourceId: '30', name: 'C' }] }
    const b = { ...DUKE_2026, players: [{ id: 1, sourceId: '11', name: 'A again, other ESPN id' }, { id: 9, sourceId: '20', name: 'Other athlete, B’s ESPN id' }] }
    const { links, conflicts } = linksFromRosters([a, b] as CbbdRosterTeam[])
    expect(links).toEqual([[3, '30']])
    expect(conflicts).toBe(3)
  })

  it('keeps a transfer listed on two rosters with the same pair', () => {
    const a = { ...DUKE_2026, players: [{ id: 1, sourceId: '10', name: 'A' }] }
    expect(linksFromRosters([a, a] as CbbdRosterTeam[])).toEqual({ links: [[1, '10']], conflicts: 0 })
  })
})

describe('refreshCbbdAthleteEspnLinks', () => {
  const now = new Date('2026-12-21T00:00:00Z')
  const deps = (fetchRoster: (season: number, team: string) => Promise<unknown>, db = memoryDb()) => ({ db, deps: { db: db as never, fetchRoster: fetchRoster as never, quotaAllowed: allowed, sleep: noSleep } })

  it('stores one row for the season and reads it back', async () => {
    const calls: string[] = []
    const { db, deps: d } = deps(async (_s, team) => {
      calls.push(team)
      return ok([DUKE_2026])
    })
    const res = await refreshCbbdAthleteEspnLinks({ season: 2026, schools: ['Duke', ' Duke ', ''], now, deps: d })
    expect(res).toMatchObject({ status: 'stored', links: 13, schoolsRead: 1, calls: 1 })
    expect(calls).toEqual(['Duke'])
    expect([...db.rows.keys()]).toEqual([`${CBBD_ATHLETE_ESPN_KEY_PREFIX}2026`])
    const back = await readAthleteEspnLinks(2026, db as never)
    expect(back?.links).toContainEqual([198977, '5041935'])
  })

  it('makes no call on a dry run', async () => {
    const fetchRoster = vi.fn()
    const { db, deps: d } = deps(fetchRoster)
    expect(await refreshCbbdAthleteEspnLinks({ season: 2026, schools: ['Duke'], now, dryRun: true, deps: d })).toEqual({ season: 2026, status: 'dry-run', schools: 1 })
    expect(fetchRoster).not.toHaveBeenCalled()
    expect(db.rows.size).toBe(0)
  })

  it('lists a school with no roster, an empty one, or another season’s, and still stores the rest', async () => {
    const schools = ['Duke', ...Array.from({ length: 30 }, (_, i) => `School ${String(i).padStart(2, '0')}`)]
    const { deps: d } = deps(async (_s, team) => {
      if (team === 'School 00') return ok([])
      if (team === 'School 01') return ok([{ ...DUKE_2026, season: 2025 }])
      if (team === 'School 02') return { ok: false, failure: { kind: 'http', status: 500, message: 'x', path: '/teams/roster' } }
      return ok([{ ...DUKE_2026, players: team === 'Duke' ? DUKE_2026.players : [{ id: 1000 + Number(team.slice(-2)), sourceId: String(9000 + Number(team.slice(-2))), name: 'p' }] }])
    })
    const res = await refreshCbbdAthleteEspnLinks({ season: 2026, schools, now, deps: d })
    expect(res).toMatchObject({ status: 'stored', schoolsRead: 28, schoolsUnread: ['School 00', 'School 01', 'School 02'], links: 13 + 27 })
  })

  it('stores nothing when too many schools were unread, the key is rejected, or the reserve is reached', async () => {
    const empty = deps(async () => ok([]))
    expect(await refreshCbbdAthleteEspnLinks({ season: 2026, schools: ['A', 'B'], now, deps: empty.deps })).toMatchObject({ status: 'stopped', calls: 2 })
    expect(empty.db.rows.size).toBe(0)

    const rejected = deps(async () => ({ ok: false, failure: { kind: 'unauthorized', status: 401, message: 'CFBD rejected the key (401)', path: '/teams/roster' } }))
    expect(await refreshCbbdAthleteEspnLinks({ season: 2026, schools: ['A', 'B'], now, deps: rejected.deps })).toMatchObject({ status: 'stopped', calls: 1 })
    expect(rejected.db.rows.size).toBe(0)

    const fetchRoster = vi.fn()
    const reserve = deps(fetchRoster)
    const res = await refreshCbbdAthleteEspnLinks({ season: 2026, schools: ['A'], now, deps: { ...reserve.deps, quotaAllowed: async () => ({ allowed: false, reason: 'reserve' }) } })
    expect(res).toEqual({ season: 2026, status: 'stopped', reason: 'reserve', calls: 0 })
    expect(fetchRoster).not.toHaveBeenCalled()
  })

  it('refuses an implausible season or an empty or oversized school list', async () => {
    const { deps: d } = deps(vi.fn())
    expect((await refreshCbbdAthleteEspnLinks({ season: 1990, schools: ['A'], now, deps: d })).status).toBe('refused')
    expect((await refreshCbbdAthleteEspnLinks({ season: 2026, schools: [], now, deps: d })).status).toBe('refused')
    expect((await refreshCbbdAthleteEspnLinks({ season: 2026, schools: Array.from({ length: 451 }, (_, i) => `S${i}`), now, deps: d })).status).toBe('refused')
  })

  it('drops a malformed stored pair instead of coercing it', () => {
    const parsed = parseStoredAthleteEspnLinks({ season: 2026, fetchedAt: 'x', links: [[1, '10'], ['2', '20'], [3, 30], [4, 'x'], [5]] })
    expect(parsed?.links).toEqual([[1, '10']])
    expect(parseStoredAthleteEspnLinks({ season: 2026, links: [] })).toBeNull()
  })
})

describe('loadNbaProspectRecruiting', () => {
  const cls = (classYear: number, recruits: StoredBasketballRecruitClass['recruits']): StoredBasketballRecruitClass => ({ classYear, fetchedAt: 'x', source: 's', recruits })
  const links = (season: number, pairs: Array<[number, string]>) => ({ season, fetchedAt: 'x', schoolsRead: 1, schoolsUnread: [], links: pairs, conflicts: 0 })
  // December 2026 is the 2026-27 season (end year 2027); the next NBA draft is 2027.
  const now = new Date('2026-12-21T00:00:00Z')
  const seed = () => ({
    [`${CBBD_RECRUITS_KEY_PREFIX}2026`]: cls(2026, [
      { athleteId: 1, name: 'Ranked Freshman', position: 'G', nationalRank: 30 },
      { athleteId: 2, name: 'No Link', position: 'G', nationalRank: 31 },
      { athleteId: 3, name: 'Unranked', position: 'F', nationalRank: null },
      { athleteId: 4, name: 'No Position', position: null, nationalRank: 40 },
      { athleteId: null, name: 'No Athlete Id', position: 'C', nationalRank: 41 },
      { athleteId: 7, name: 'Reclassified', position: 'F', nationalRank: 60 },
    ]),
    [`${CBBD_RECRUITS_KEY_PREFIX}2025`]: cls(2025, [{ athleteId: 7, name: 'Reclassified', position: 'F', nationalRank: 55 }]),
    [`${CBBD_RECRUITS_KEY_PREFIX}2024`]: cls(2024, [{ athleteId: 5, name: 'Junior', position: 'F', nationalRank: 80 }]),
    [`${CBBD_RECRUITS_KEY_PREFIX}2021`]: cls(2021, [{ athleteId: 6, name: 'Window Over', position: 'G', nationalRank: 20 }]),
    [`${CBBD_ATHLETE_ESPN_KEY_PREFIX}2027`]: links(2027, [[1, '101'], [3, '103'], [4, '104'], [7, '107']]),
    [`${CBBD_ATHLETE_ESPN_KEY_PREFIX}2026`]: links(2026, [[1, '999'], [5, '105'], [6, '106']]),
  })

  it('returns ranked, positioned, linked recruits of the classes with a draft still ahead, keyed by ESPN id', async () => {
    const got = await loadNbaProspectRecruiting({ nextDraftYear: 2027, now, db: memoryDb(seed()) as never })
    expect([...got.keys()].sort()).toEqual(['espn:ncaab:101', 'espn:ncaab:105'])
    // The current season's link wins over last season's for the same athlete.
    expect(got.get('espn:ncaab:101')).toEqual({ name: 'Ranked Freshman', position: 'G', nationalRank: 30, draftYear: null, classYear: 2026 })
    // A returning player is still found through last season's row.
    expect(got.get('espn:ncaab:105')).toMatchObject({ name: 'Junior', classYear: 2024 })
  })

  it('is empty, not an error, when no links or no classes are stored', async () => {
    expect((await loadNbaProspectRecruiting({ nextDraftYear: 2027, now, db: memoryDb() as never })).size).toBe(0)
    const noLinks = seed() as Record<string, unknown>
    delete noLinks[`${CBBD_ATHLETE_ESPN_KEY_PREFIX}2027`]
    delete noLinks[`${CBBD_ATHLETE_ESPN_KEY_PREFIX}2026`]
    expect((await loadNbaProspectRecruiting({ nextDraftYear: 2027, now, db: memoryDb(noLinks) as never })).size).toBe(0)
  })
})

describe('pricing on what is left of his draft window', () => {
  /** 100 guards ranked 26-50; 30 drafted: 12 in the first draft, 8 in the second, 6, 3, 1. All at pick 2. */
  const CELL: BasketballDraftRateCell = {
    position: 'G', rankMin: 26, rankMax: 51, recruits: 100, drafted: 30, rate: 0.3,
    slots: [{ overall: 2, count: 30 }], byDraftOffset: [12, 8, 6, 3, 1],
  }
  const pool = [50, 40, 30, 20, 10]
  const args = { pool, teams: 3, season: 2026, nextDraftYear: 2027 }
  const pickAt = (year: number) => {
    const v = pickDynastyValue({ sport: 'NBA', pool, teams: 3, nextDraftYear: 2027, pick: { kind: 'pick', year, round: 1, overall: 2 } })
    if (!v.ok) throw new Error(v.reason)
    return v.value
  }

  it('remainingDraftWindow: the whole cell for a freshman, the undrafted remainder after that', () => {
    expect(remainingDraftWindow(CELL, 0)).toEqual({ atRisk: 100, drafted: 30, rate: 0.3, byOffset: [[1, 12], [2, 8], [3, 6], [4, 3], [5, 1]] })
    expect(remainingDraftWindow(CELL, 1)).toEqual({ atRisk: 88, drafted: 18, rate: 18 / 88, byOffset: [[2, 8], [3, 6], [4, 3], [5, 1]] })
    expect(remainingDraftWindow(CELL, 2)).toMatchObject({ atRisk: 80, drafted: 10 })
  })

  it('remainingDraftWindow: null under either floor, past the window, or without per-draft counts', () => {
    expect(remainingDraftWindow(CELL, 3)).toBeNull() // 4 left to be drafted, under the floor of 10
    expect(remainingDraftWindow(CELL, 5)).toBeNull()
    expect(remainingDraftWindow(CELL, -1)).toBeNull()
    expect(remainingDraftWindow({ ...CELL, byDraftOffset: undefined }, 0)).toBeNull()
    expect(remainingDraftWindow({ ...CELL, byDraftOffset: [12, 8, 6, 3, 2] }, 0)).toBeNull() // does not sum to drafted
    expect(remainingDraftWindow({ ...CELL, recruits: 55, byDraftOffset: [12, 8, 6, 3, 1] }, 1)).toBeNull() // 43 at risk, under 50
  })

  it('a freshman is priced over all five drafts, each at its own year', () => {
    const got = nbaMeasuredProspectValue({ name: 'F', position: 'G', nationalRank: 30, draftYear: null, classYear: 2026 }, { ...args, table: [CELL] })!
    const expected = [[2027, 12], [2028, 8], [2029, 6], [2030, 3], [2031, 1]].reduce((sum, [year, n]) => sum + (n! / 100) * pickAt(year!) * FUTURE_DISCOUNT ** (year! - 2026), 0)
    expect(got.value).toBeCloseTo(expected, 9)
    expect(got).toMatchObject({ pDrafted: 0.3, recruits: 100, drafted: 30 })
  })

  it('a sophomore is priced only on the drafts ahead, among recruits not already drafted', () => {
    const soph = nbaMeasuredProspectValue({ name: 'S', position: 'G', nationalRank: 30, draftYear: null, classYear: 2025 }, { ...args, table: [CELL] })!
    const expected = [[2027, 8], [2028, 6], [2029, 3], [2030, 1]].reduce((sum, [year, n]) => sum + (n! / 88) * pickAt(year!) * FUTURE_DISCOUNT ** (year! - 2026), 0)
    expect(soph.value).toBeCloseTo(expected, 9)
    expect(soph.pDrafted).toBeCloseTo(18 / 88, 9)
    const fresh = nbaMeasuredProspectValue({ name: 'F', position: 'G', nationalRank: 30, draftYear: null, classYear: 2026 }, { ...args, table: [CELL] })!
    expect(soph.pDrafted).toBeLessThan(fresh.pDrafted)
  })

  it('withholds (null) for a senior with too few left, a class still in high school, or a window that is over', () => {
    const price = (classYear: number) => nbaMeasuredProspectValue({ name: 'x', position: 'G', nationalRank: 30, draftYear: null, classYear }, { ...args, table: [CELL] })
    expect(price(2023)).toBeNull()
    expect(price(2027)).toBeNull()
    expect(price(2021)).toBeNull()
    // And a table measured before per-draft counts existed prices nobody by class year.
    expect(nbaMeasuredProspectValue({ name: 'x', position: 'G', nationalRank: 30, draftYear: null, classYear: 2026 }, { ...args, table: [{ ...CELL, byDraftOffset: undefined }] })).toBeNull()
  })

  it('still prices by draft year when no class year is given', () => {
    const got = nbaMeasuredProspectValue({ name: 'x', position: 'G', nationalRank: 30, draftYear: 2028 }, { ...args, table: [CELL] })!
    expect(got.value).toBeCloseTo(0.3 * pickAt(2028) * FUTURE_DISCOUNT ** 2, 9)
  })
})
