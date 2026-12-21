// @vitest-environment node
/**
 * Class year, recruiting rank and draft outlook on college basketball prospect rows
 * (lib/devy/ncaabProspectProfile.ts). Synthetic table and an in-memory database: no network, no Postgres.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import type { BasketballDraftRateCell } from '@/lib/devy/basketballDraftRates'
import { CBBD_ATHLETE_ESPN_KEY_PREFIX } from '@/lib/devy/cbbdAthleteEspnLinkStore'
import { CBBD_RECRUITS_KEY_PREFIX } from '@/lib/devy/cbbdRecruitsStore'
import { ncaabDraftOutlook, ncaabProspectProfile, refreshNcaabProspectProfiles } from '@/lib/devy/ncaabProspectProfile'
import { ESPN_NCAAB_ROSTER_KEY_PREFIX } from '@/lib/espn/ncaabRosterSnapshot'

const cell = (position: 'G' | 'F' | 'C', rankMin: number, rankMax: number, recruits: number, byDraftOffset: number[], overall: number): BasketballDraftRateCell => {
  const drafted = byDraftOffset.reduce((a, n) => a + n, 0)
  return { position, rankMin, rankMax, recruits, drafted, rate: drafted / recruits, slots: [{ overall, count: drafted }], byDraftOffset }
}
/**
 * Guards 51-100: thick on their own. Forwards and centres 51-100: thin alone, enough together with guards.
 * Rank 1-10: thin at every position and still thin pooled after the first draft.
 */
const TABLE: BasketballDraftRateCell[] = [
  cell('G', 51, 101, 120, [2, 8, 5, 2, 1], 31),
  cell('F', 51, 101, 40, [1, 2, 2, 1, 0], 31),
  cell('C', 51, 101, 20, [0, 2, 0, 0, 0], 31),
  cell('G', 1, 11, 20, [11, 0, 1, 0, 0], 1),
  cell('F', 1, 11, 20, [16, 2, 0, 0, 0], 1),
  cell('C', 1, 11, 10, [7, 0, 1, 0, 0], 1),
]

describe('ncaabDraftOutlook', () => {
  const at = (position: string | null, nationalRank: number | null, classYear: number | null) => ncaabDraftOutlook({ position, nationalRank, classYear, nextDraftYear: 2027, table: TABLE })

  it('uses his own position when what is left of it reaches the minimum n', () => {
    // A sophomore guard ranked 60: 2 of 120 already went, 16 of the other 118 were drafted later.
    expect(at('G', 60, 2025)).toEqual({ pDrafted: 16 / 118, atRisk: 118, drafted: 16, slotWeight: 30 / 60, basis: 'position' })
  })

  it('falls back to the rank band over every position when his own is too thin', () => {
    // A sophomore forward ranked 60: 5 of 39 on his own (under both floors); pooled, 23 of 177.
    expect(at('F', 60, 2025)).toMatchObject({ pDrafted: 23 / 177, atRisk: 177, drafted: 23, basis: 'band' })
    // A freshman ranked 5: no position has 50 recruits, the band does (50, 38 drafted).
    expect(at('C', 5, 2026)).toMatchObject({ pDrafted: 38 / 50, atRisk: 50, drafted: 38, slotWeight: 1, basis: 'band' })
  })

  it('is null when even the pooled band is too thin, never an extrapolation', () => {
    // A sophomore ranked 5: 34 of 50 left after one draft, 16 remain, 4 drafted.
    expect(at('G', 5, 2025)).toBeNull()
  })

  it('is null without a rank, a class, a band, or a draft left in his window', () => {
    expect(at('G', null, 2025)).toBeNull()
    expect(at('G', 60, null)).toBeNull()
    expect(at('G', 400, 2025)).toBeNull()
    expect(at('G', 60, 2021)).toBeNull()
    expect(at('G', 60, 2027)).toBeNull()
    expect(at('G', 20, 2025)).toBeNull() // band 11-25 is not in this table at all
  })

  it('a table without per-draft counts gives nobody an outlook', () => {
    const old = TABLE.map(({ byDraftOffset: _drop, ...c }) => c)
    expect(ncaabDraftOutlook({ position: 'G', nationalRank: 60, classYear: 2025, nextDraftYear: 2027, table: old })).toBeNull()
  })
})

describe('ncaabProspectProfile', () => {
  it('fills every column for a linked, measured prospect', () => {
    expect(ncaabProspectProfile({ collegeYear: 2, recruit: { position: 'G', nationalRank: 60, classYear: 2025 }, seasonYear: 2027, table: TABLE })).toEqual({
      classYear: 2, classYearLabel: 'Sophomore', draftEligibleYear: 2027, recruitingRanking: 60,
      draftProjectionScore: 13.6, devyValue: Math.round(1000 * (16 / 118) * 0.5),
    })
  })

  it('keeps the rank but no outlook when his cohort is too thin', () => {
    expect(ncaabProspectProfile({ collegeYear: 2, recruit: { position: 'G', nationalRank: 5, classYear: 2025 }, seasonYear: 2027, table: TABLE })).toMatchObject({ recruitingRanking: 5, draftProjectionScore: null, devyValue: 0 })
  })

  it('gives an unlinked player a class year and the draft year, and nothing invented', () => {
    expect(ncaabProspectProfile({ collegeYear: 1, recruit: null, seasonYear: 2027, table: TABLE })).toEqual({
      classYear: 1, classYearLabel: 'Freshman', draftEligibleYear: 2027, recruitingRanking: null, draftProjectionScore: null, devyValue: 0,
    })
    expect(ncaabProspectProfile({ collegeYear: 7, recruit: null, seasonYear: 2027, table: TABLE })).toMatchObject({ classYear: null, classYearLabel: null })
  })

  it('a higher pick weighs more at the same chance', () => {
    const early = ncaabProspectProfile({ collegeYear: 1, recruit: { position: 'C', nationalRank: 5, classYear: 2026 }, seasonYear: 2027, table: TABLE })
    expect(early.draftProjectionScore).toBe(76)
    expect(early.devyValue).toBe(760) // every drafted recruit in this band went first overall
  })
})

describe('refreshNcaabProspectProfiles', () => {
  const now = new Date('2026-12-21T12:00:00Z') // season 2027
  type Row = { id: string; sport: string; source: string; classYear: number | null; classYearLabel: string | null; draftEligibleYear: number | null; recruitingRanking: number | null; draftProjectionScore: number | null; devyValue: number }
  const row = (espnId: string, over: Partial<Row> = {}): Row => ({ id: `espn:ncaab:${espnId}`, sport: 'NCAAB', source: 'espn_ncaab_roster', classYear: null, classYearLabel: null, draftEligibleYear: null, recruitingRanking: null, draftProjectionScore: null, devyValue: 0, ...over })

  function db(rows: Row[]) {
    const cache = new Map<string, { data: unknown; expiresAt: Date }>()
    const put = (k: string, data: unknown) => cache.set(k, { data, expiresAt: new Date('2027-06-01T00:00:00Z') })
    put(`${ESPN_NCAAB_ROSTER_KEY_PREFIX}2027:150`, { seasonYear: 2027, teamId: '150', school: 'Duke', observedAt: now.toISOString(), athletes: [
      { id: '101', fullName: 'Soph Guard', position: 'G', classYear: 2 }, { id: '102', fullName: 'Fresh', position: 'F', classYear: 1 },
      { id: '103', fullName: 'No Class', position: 'C' }, { id: '104', fullName: 'Other Source', position: 'G', classYear: 3 },
    ] })
    put(`${CBBD_RECRUITS_KEY_PREFIX}2025`, { classYear: 2025, fetchedAt: 'x', source: 's', recruits: [{ athleteId: 1, name: 'Soph Guard', position: 'G', nationalRank: 60 }] })
    put(`${CBBD_ATHLETE_ESPN_KEY_PREFIX}2027`, { season: 2027, fetchedAt: 'x', schoolsRead: 1, schoolsUnread: [], links: [[1, '101']], conflicts: 0 })
    const updates: Array<{ ids: string[]; data: Record<string, unknown> }> = []
    return {
      rows, updates,
      sportsDataCache: {
        findMany: async ({ where }: { where: { cacheKey: { startsWith?: string; in?: string[] } } }) =>
          [...cache].filter(([k]) => (where.cacheKey.in ? where.cacheKey.in.includes(k) : k.startsWith(where.cacheKey.startsWith!))).map(([cacheKey, v]) => ({ cacheKey, ...v })),
      },
      devyPlayer: {
        findMany: async ({ where }: { where: { sport: string; source: string } }) => rows.filter((r) => r.sport === where.sport && r.source === where.source).map((r) => ({ ...r })),
        updateMany: async ({ where, data }: { where: { id: { in: string[] }; sport: string; source: string }; data: Record<string, unknown> }) => {
          const hit = rows.filter((r) => where.id.in.includes(r.id) && r.sport === where.sport && r.source === where.source)
          for (const r of hit) Object.assign(r, data)
          updates.push({ ids: where.id.in, data })
          return { count: hit.length }
        },
      },
    }
  }

  it('fills the rows it owns, leaves another source alone, and writes nothing the second time', async () => {
    const d = db([row('101'), row('102'), row('103', { classYear: 4, classYearLabel: 'Senior' }), row('104', { source: 'ncaab_stats' })])
    const first = await refreshNcaabProspectProfiles(d as never, { now, table: TABLE })
    expect(first).toEqual({ rows: 3, withClassYear: 3, ranked: 1, withOutlook: 1, changed: 3, written: 3, complete: true })
    expect(d.rows[0]).toMatchObject({ classYear: 2, classYearLabel: 'Sophomore', draftEligibleYear: 2027, recruitingRanking: 60, draftProjectionScore: 13.6, devyValue: 68 })
    expect(d.rows[1]).toMatchObject({ classYear: 1, classYearLabel: 'Freshman', draftEligibleYear: 2027, recruitingRanking: null, draftProjectionScore: null, devyValue: 0 })
    // ESPN gave no class this run: the class already on the row stays.
    expect(d.rows[2]).toMatchObject({ classYear: 4, classYearLabel: 'Senior', draftEligibleYear: 2027 })
    expect(d.rows[3]).toMatchObject({ source: 'ncaab_stats', classYear: null, draftEligibleYear: null })

    const second = await refreshNcaabProspectProfiles(d as never, { now, table: TABLE })
    expect(second).toMatchObject({ changed: 0, written: 0, complete: true })
  })

  it('clears a rank and outlook whose link is gone', async () => {
    const d = db([row('999', { recruitingRanking: 12, draftProjectionScore: 40, devyValue: 300, draftEligibleYear: 2027 })])
    await refreshNcaabProspectProfiles(d as never, { now, table: TABLE })
    expect(d.rows[0]).toMatchObject({ recruitingRanking: null, draftProjectionScore: null, devyValue: 0 })
  })

  it('writes nothing on a dry run, and stops at its deadline', async () => {
    const dry = db([row('101'), row('102')])
    expect(await refreshNcaabProspectProfiles(dry as never, { now, dryRun: true, table: TABLE })).toMatchObject({ changed: 2, written: 0, complete: false })
    expect(dry.updates).toHaveLength(0)
    const late = db([row('101'), row('102')])
    expect(await refreshNcaabProspectProfiles(late as never, { now, deadlineAt: Date.now() - 1, table: TABLE })).toMatchObject({ changed: 2, written: 0, complete: false })
  })

  it('writes rows that share the same values in one statement', async () => {
    const d = db([row('102'), row('200'), row('201')])
    // 200 and 201 are not on any roster: same values, one statement. 102 is a freshman: another.
    await refreshNcaabProspectProfiles(d as never, { now, table: TABLE })
    expect(d.updates.map((u) => u.ids.length).sort()).toEqual([1, 2])
  })
})
