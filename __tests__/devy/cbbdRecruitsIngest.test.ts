// @vitest-environment node
/**
 * College basketball recruiting classes (contracts/cbbd GAPS B-04 step 2). The backfill runs through the REAL
 * adapter (lib/cbbd/cbbdFetch.ts -> lib/cfbd-fetch.ts) over a stubbed global `fetch`, so "the key is a header
 * and never a URL or a log line" is checked on the actual request. Shapes come from the committed capture,
 * contracts/cbbd/fixtures/recruiting-2019.json.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rows: new Map<string, { data: unknown; expiresAt: Date }>(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsDataCache: {
      findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) => (h.rows.has(where.cacheKey) ? { data: h.rows.get(where.cacheKey)!.data } : null)),
      findMany: vi.fn(async ({ where }: { where: { cacheKey: { in: string[] } } }) => where.cacheKey.in.filter((k) => h.rows.has(k)).map((k) => ({ data: h.rows.get(k)!.data }))),
      upsert: vi.fn(async ({ where, update }: { where: { cacheKey: string }; update: { data: unknown; expiresAt: Date } }) => {
        h.rows.set(where.cacheKey, { data: update.data, expiresAt: update.expiresAt })
        return {}
      }),
    },
  },
}))
vi.mock('@/lib/league/collegePro/draftNotices', () => ({ notifyNewDraftPicks: vi.fn(async () => null) }))

import {
  backfillCbbdRecruits,
  lastClosedRecruitClass,
  poorerClassReason,
  recruitBackfillRangeError,
  recruitPosition,
  toRecruitClass,
} from '@/lib/devy/cbbdRecruitsIngest'
import { CBBD_RECRUITS_KEY_PREFIX, readRecruitClasses } from '@/lib/devy/cbbdRecruitsStore'
import { measureBasketballDraftRates } from '@/lib/devy/basketballDraftRates'
import { toDraftHistoryRow, type StoredCbbdDraftHistory } from '@/lib/devy/cbbdDraftHistoryIngest'
import { prisma } from '@/lib/prisma'
import { __resetCfbdQuotaForTests } from '@/lib/cfbd-quota'

const KEY = 'sekret-cbbd-key-0123456789'
const NOW = new Date('2026-12-21T12:00:00Z')
const RECRUITS_2019: Array<Record<string, unknown>> = JSON.parse(readFileSync(join(process.cwd(), 'contracts/cbbd/fixtures/recruiting-2019.json'), 'utf8')).response
/** The 2019 capture relabelled to another class: the same shape, which is all a backfill test needs. */
const recruitsFor = (year: number) => RECRUITS_2019.map((r) => ({ ...r, year }))

type Call = { url: string; headers: Record<string, string> }
let calls: Call[] = []
let respond: (year: number) => Response
const logged: string[] = []

beforeEach(() => {
  h.rows.clear()
  calls = []
  logged.length = 0
  __resetCfbdQuotaForTests()
  process.env.CFBD_API_KEY = KEY
  respond = (year) => new Response(JSON.stringify(recruitsFor(year)), { status: 200, headers: { 'x-calllimit-remaining': '70000' } })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> })
    return respond(Number(new URL(String(url)).searchParams.get('year')))
  }))
  for (const level of ['log', 'warn', 'error', 'info'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(' ')) })
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.CFBD_API_KEY
})

const classes = () => new Map([...h.rows].filter(([k]) => k.startsWith(CBBD_RECRUITS_KEY_PREFIX)))
const deps = { sleep: vi.fn(async () => undefined), quotaAllowed: async () => ({ allowed: true, reason: null }) }

describe('toRecruitClass, from the committed 2019 capture', () => {
  it('maps every row: athlete id, national rank and the draft feed position', () => {
    const built = toRecruitClass(2019, RECRUITS_2019, NOW)
    if (!built.ok) throw new Error(built.reason)
    const r = built.row.recruits
    expect(built.row).toMatchObject({ classYear: 2019, source: '/recruiting/players?year=2019' })
    expect(r).toHaveLength(534)
    expect(r.filter((x) => x.athleteId != null)).toHaveLength(432)
    expect(r.every((x) => x.position != null && x.nationalRank != null)).toBe(true)
    // The top recruit, and the id that the draft feed uses for him.
    expect(r[0]).toEqual({ athleteId: 34891, name: 'James Wiseman', position: 'C', nationalRank: 1, committedTo: 'Memphis' })
    expect(r.map((x) => x.nationalRank)).toEqual([...r.map((x) => x.nationalRank!)].sort((a, b) => a - b))
  })

  it('folds the six wire positions into G / F / C and guesses nothing else', () => {
    expect(['PG', 'SG', 'CG', 'SF', 'PF', 'C'].map(recruitPosition)).toEqual(['G', 'G', 'G', 'F', 'F', 'C'])
    expect([' pg ', 'ATH', '', null, 7].map(recruitPosition)).toEqual(['G', null, null, null, null])
  })

  it('refuses what would be stored wrong for good', () => {
    expect(toRecruitClass(2019, [], NOW)).toEqual({ ok: false, reason: 'no recruits published' })
    expect(toRecruitClass(2019, { error: 'x' }, NOW)).toMatchObject({ ok: false })
    expect(toRecruitClass(2018, RECRUITS_2019, NOW)).toMatchObject({ ok: false, reason: 'a recruit reports class 2019, not 2018' })
    expect(toRecruitClass(2019, [{ ...RECRUITS_2019[0], name: ' ' }], NOW)).toMatchObject({ ok: false, reason: 'a recruit has no name' })
    expect(toRecruitClass(2019, [RECRUITS_2019[0], { ...RECRUITS_2019[1], athleteId: RECRUITS_2019[0].athleteId }], NOW)).toMatchObject({ ok: false, reason: 'athlete id 34891 appears twice' })
  })

  it('keeps an unranked or unlinked recruit, as nulls', () => {
    const built = toRecruitClass(2019, [{ ...RECRUITS_2019[0], athleteId: null, ranking: null, position: 'ATH' }], NOW)
    expect(built).toMatchObject({ ok: true, row: { recruits: [{ athleteId: null, name: 'James Wiseman', position: null, nationalRank: null }] } })
  })
})

describe('backfillCbbdRecruits', () => {
  it('stores each class under its own key, one call each, with the key only in the header', async () => {
    const r = await backfillCbbdRecruits({ from: 2018, to: 2020, now: NOW, deps })
    expect(r).toMatchObject({ calls: 3, stoppedEarly: null })
    expect(r.years).toEqual([2018, 2019, 2020].map((year) => ({ year, status: 'stored', recruits: 534, withAthleteId: 432, ranked: 534, withPosition: 534 })))
    expect([...classes().keys()].sort()).toEqual([2018, 2019, 2020].map((y) => `${CBBD_RECRUITS_KEY_PREFIX}${y}`))
    expect(h.rows.get(`${CBBD_RECRUITS_KEY_PREFIX}2019`)!.expiresAt.getUTCFullYear()).toBe(2100)
    for (const c of calls) {
      expect(c.url).toMatch(/^https:\/\/api\.collegebasketballdata\.com\/recruiting\/players\?year=20(18|19|20)$/)
      expect(c.url).not.toContain(KEY)
      expect(c.headers.Authorization).toBe(`Bearer ${KEY}`)
    }
    expect(logged.join('\n')).not.toContain(KEY)
    expect(JSON.stringify(r)).not.toContain(KEY)
  })

  it('is idempotent: a stored class is never fetched again', async () => {
    await backfillCbbdRecruits({ from: 2018, to: 2019, now: NOW, deps })
    const before = JSON.stringify([...classes().entries()])
    calls = []
    const again = await backfillCbbdRecruits({ from: 2017, to: 2019, now: NOW, deps })
    expect(calls.map((c) => new URL(c.url).searchParams.get('year'))).toEqual(['2017'])
    expect(again.years.filter((y) => y.status === 'skipped').map((y) => y.year)).toEqual([2018, 2019])
    for (const [k, v] of JSON.parse(before) as Array<[string, unknown]>) expect(JSON.stringify(classes().get(k))).toBe(JSON.stringify(v))
  })

  it('a dry run makes no call and writes nothing', async () => {
    const r = await backfillCbbdRecruits({ from: 2018, to: 2019, now: NOW, dryRun: true, deps })
    expect(r.calls).toBe(0)
    expect(calls).toHaveLength(0)
    expect(classes().size).toBe(0)
  })

  it('stops at the quota reserve before calling, and on the first failed call, keeping what it wrote', async () => {
    const gated = await backfillCbbdRecruits({ from: 2018, to: 2019, now: NOW, deps: { ...deps, quotaAllowed: async () => ({ allowed: false, reason: 'reserve reached' }) } })
    expect(gated).toMatchObject({ calls: 0, stoppedEarly: 'reserve reached' })
    expect(calls).toHaveLength(0)

    respond = (year) => (year === 2019
      ? new Response('nope', { status: 500 })
      : new Response(JSON.stringify(recruitsFor(year)), { status: 200, headers: { 'x-calllimit-remaining': '70000' } }))
    const failed = await backfillCbbdRecruits({ from: 2018, to: 2020, now: NOW, deps })
    expect(failed.years.map((y) => y.status)).toEqual(['stored', 'error'])
    expect(failed.stoppedEarly).toMatch(/^2019: /)
    expect([...classes().keys()]).toEqual([`${CBBD_RECRUITS_KEY_PREFIX}2018`])
    expect(logged.join('\n')).not.toContain(KEY)
  })

  it('an empty class is skipped, not stored as "nobody was recruited"', async () => {
    respond = () => new Response('[]', { status: 200, headers: { 'x-calllimit-remaining': '70000' } })
    const r = await backfillCbbdRecruits({ from: 2019, to: 2019, now: NOW, deps })
    expect(r.years).toEqual([{ year: 2019, status: 'skipped', reason: 'no recruits published' }])
    expect(classes().size).toBe(0)
  })

  it('refuses a range it should not run', () => {
    expect(recruitBackfillRangeError(1999, 2010, NOW)).toMatch(/2000 or later/)
    expect(recruitBackfillRangeError(2020, 2027, NOW)).toMatch(/2026 or earlier/)
    expect(recruitBackfillRangeError(2021, 2020, NOW)).toBe('from is after to')
    expect(recruitBackfillRangeError(2000, 2026, NOW, 10)).toMatch(/more than the 10/)
    expect(recruitBackfillRangeError(2009, 2021, NOW)).toBeNull()
    // December 2026: the 2026 draft is final, so 2021 is the newest class with all five drafts held.
    expect(lastClosedRecruitClass(NOW)).toBe(2021)
  })
})

describe('what the writer stores is what the measurement reads', () => {
  it('a stored class reads back through the store and joins draft picks by athlete id', async () => {
    await backfillCbbdRecruits({ from: 2019, to: 2019, now: NOW, deps })
    const stored = await readRecruitClasses([2019], prisma as never)
    expect(stored.get(2019)!.recruits).toHaveLength(534)

    // Five drafts for the 2019 class. Wiseman (34891) goes second in 2020; nobody else in the class is drafted.
    const pick = (year: number, athleteId: number | null) => ({
      athleteId, draftTeam: 'Team', sourceTeamLocation: 'Memphis', sourceTeamName: 'Tigers', sourceTeamCollegeId: 163,
      sourceTeamLeagueAffiliation: null, year, overall: 2, round: 1, pick: 2, name: 'Pick', position: 'C',
    })
    const drafts = new Map<number, StoredCbbdDraftHistory>()
    for (const y of [2020, 2021, 2022, 2023, 2024]) {
      const built = toDraftHistoryRow(y, [pick(y, y === 2020 ? 34891 : null)], NOW)
      if (!built.ok) throw new Error(built.reason)
      drafts.set(y, built.row)
    }
    const measured = measureBasketballDraftRates({ classes: stored, drafts })
    const cell = measured.cells.find((c) => c.position === 'C' && c.rankMin === 1)!
    expect(cell.drafted).toBe(1)
    expect(cell.slots).toEqual([{ overall: 2, count: 1 }])
    expect(measured.provenance).toMatchObject({ recruitClasses: [2019], totalDrafted: 1, join: { collegePicksInWindow: 1, matchedToRecruit: 1 } })
  })
})

describe('--refresh: asking again for a class already stored', () => {
  const stored = () => (h.rows.get(`${CBBD_RECRUITS_KEY_PREFIX}2019`)!.data as { recruits: Array<{ athleteId: number | null }>; fetchedAt: string })
  const idCount = () => stored().recruits.filter((r) => r.athleteId != null).length
  const later = new Date('2027-02-01T12:00:00Z')
  const answer = (rows: Array<Record<string, unknown>>) => { respond = () => new Response(JSON.stringify(rows), { status: 200 }) }

  it('fills in the athlete ids CBBD has added since, and only when asked to', async () => {
    answer(RECRUITS_2019.map((r) => ({ ...r, athleteId: null })))
    await backfillCbbdRecruits({ from: 2019, to: 2019, now: NOW, deps })
    expect(idCount()).toBe(0)

    answer(RECRUITS_2019)
    expect((await backfillCbbdRecruits({ from: 2019, to: 2019, now: later, deps })).calls).toBe(0)
    expect(idCount()).toBe(0)

    const res = await backfillCbbdRecruits({ from: 2019, to: 2019, now: later, refresh: true, deps })
    expect(res.years).toEqual([expect.objectContaining({ status: 'stored', recruits: 534, withAthleteId: 432 })])
    expect(idCount()).toBe(432)
    expect(stored().fetchedAt).toBe(later.toISOString())
  })

  it('keeps the stored class when the answer is poorer', async () => {
    await backfillCbbdRecruits({ from: 2019, to: 2019, now: NOW, deps })
    for (const [poorer, why] of [
      [RECRUITS_2019.map((r) => ({ ...r, athleteId: null })), /0 athlete ids now, 432 stored/],
      [RECRUITS_2019.slice(0, 300), /300 recruits now, 534 stored/],
    ] as const) {
      answer([...poorer])
      const res = await backfillCbbdRecruits({ from: 2019, to: 2019, now: later, refresh: true, deps })
      expect(res.years[0]).toMatchObject({ status: 'skipped', reason: expect.stringMatching(why) })
      expect(idCount()).toBe(432)
      expect(stored().fetchedAt).toBe(NOW.toISOString())
    }
  })

  it('lets a class lose a few rows, and replaces anything when nothing is stored', () => {
    const row = (n: number, ids: number) => ({ classYear: 2019, fetchedAt: '', source: '', recruits: Array.from({ length: n }, (_, i) => ({ athleteId: i < ids ? i : null, name: `r${i}`, position: null, nationalRank: null })) })
    expect(poorerClassReason(row(100, 50), row(95, 50))).toBeNull()
    expect(poorerClassReason(row(100, 50), row(89, 50))).toMatch(/kept the stored class/)
    expect(poorerClassReason(null, row(1, 0))).toBeNull()
    expect(poorerClassReason(row(0, 0), row(1, 0))).toBeNull()
  })
})
