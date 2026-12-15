/**
 * The record-book engine's `highest_score` is retired (2026-12-14).
 *
 * It was never a highest score: RecordDetector built it from `SeasonResult.pointsFor`, a team's points
 * for a whole season, so a league that had finished a season showed a four-figure "Highest Score".
 *
 * What these tests hold:
 *   - the engine no longer writes it, and its sibling records are untouched
 *   - rows written before the retirement are never listed, opened or named
 *   - those rows are NOT deleted, and plain counts still include them, so nobody loses what they had
 *
 * `recordBookEntry` is an in-memory table that applies the `where` it is given, so every expectation
 * is about what comes back, not about the shape of a query.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = {
  id: string
  sport: string
  leagueId: string
  recordType: string
  holderId: string
  value: number
  season: string
  createdAt: Date
}

const db = vi.hoisted(() => ({
  records: [] as Array<Record<string, unknown>>,
  seasonResults: [] as Array<Record<string, unknown>>,
  rosters: [] as Array<Record<string, unknown>>,
  awards: [] as Array<Record<string, unknown>>,
}))

function matches(row: Record<string, unknown>, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, want]) => {
    const have = row[key]
    if (want && typeof want === 'object') {
      const cond = want as { notIn?: unknown[]; in?: unknown[] }
      if (cond.notIn) return !cond.notIn.includes(have)
      if (cond.in) return cond.in.includes(have)
      throw new Error(`fake table: unsupported filter on ${key}`)
    }
    return have === want
  })
}

function sorted(rows: Array<Record<string, unknown>>, orderBy: unknown): Array<Record<string, unknown>> {
  const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Array<Record<string, 'asc' | 'desc'>>
  return [...rows].sort((a, b) => {
    for (const k of keys) {
      const [field, dir] = Object.entries(k)[0]
      const x = a[field] as number | string
      const y = b[field] as number | string
      if (x === y) continue
      const cmp = x < y ? -1 : 1
      return dir === 'desc' ? -cmp : cmp
    }
    return 0
  })
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    recordBookEntry: {
      findMany: async (args: { where?: Record<string, unknown>; orderBy?: unknown; take?: number; distinct?: string[] }) => {
        let rows = sorted(db.records.filter((r) => matches(r, args?.where)), args?.orderBy)
        if (args?.distinct?.length) {
          const seen = new Set<unknown>()
          rows = rows.filter((r) => {
            const key = r[args.distinct![0]]
            if (seen.has(key)) return false
            seen.add(key)
            return true
          })
        }
        return args?.take != null ? rows.slice(0, args.take) : rows
      },
      findUnique: async (args: { where: Record<string, unknown> }) =>
        db.records.find((r) => matches(r, args.where)) ?? null,
      findFirst: async (args: { where: Record<string, unknown> }) =>
        db.records.find((r) => matches(r, args.where)) ?? null,
      count: async (args: { where?: Record<string, unknown> }) =>
        db.records.filter((r) => matches(r, args?.where)).length,
    },
    awardRecord: {
      count: async () => db.awards.length,
      findMany: async () => db.awards,
    },
    league: { findUnique: async () => ({ sport: 'NFL' }) },
    roster: { findMany: async () => db.rosters },
    seasonResult: {
      findMany: async (args: { where: Record<string, unknown> }) =>
        db.seasonResults.filter((r) => matches(r, args.where)),
    },
    draftGrade: { findMany: async () => [] },
    tradeOfferEvent: { findMany: async () => [] },
  },
}))

vi.mock('@/lib/gm-economy/GMProfileQueryService', () => ({
  getFranchiseProfileByManager: async () => null,
  listFranchiseProfiles: async () => ({ profiles: [], total: 0 }),
}))
vi.mock('@/lib/xp-progression/ManagerXPQueryService', () => ({
  getOrCreateProfileView: async () => null,
  getLeaderboard: async () => [],
}))
vi.mock('@/lib/reputation-engine/ManagerTrustQueryService', () => ({
  getReputationByLeagueAndManager: async () => null,
}))
vi.mock('@/lib/legacy-score-engine/LegacyRankingService', () => ({
  getLegacyScoreByEntity: async () => null,
}))
vi.mock('@/lib/hall-of-fame-engine/HallOfFameQueryService', () => ({
  queryHallOfFameEntries: async () => ({ entries: [], total: 0 }),
}))

function record(over: Partial<Row>): Row {
  return {
    id: 'r-x',
    sport: 'NFL',
    leagueId: 'lg-1',
    recordType: 'longest_win_streak',
    holderId: 'mgr-a',
    value: 11,
    season: '2024',
    createdAt: new Date('2025-01-10T00:00:00Z'),
    ...over,
  }
}

/** A league whose 2024 engine run happened before the retirement: one retired row, two live ones. */
function seedLeagueWithAnOldRun() {
  db.records = [
    record({ id: 'r-old', recordType: 'highest_score', holderId: 'mgr-a', value: 1650.4, season: '2024' }),
    record({ id: 'r-wins', recordType: 'longest_win_streak', holderId: 'mgr-a', value: 11, season: '2024' }),
    record({ id: 'r-diff', recordType: 'biggest_comeback', holderId: 'mgr-b', value: 212.5, season: '2024' }),
  ]
}

beforeEach(() => {
  db.records = []
  db.seasonResults = []
  db.rosters = []
  db.awards = []
})

describe('the record type itself', () => {
  it('is no longer a record type, has no label, and is named as retired', async () => {
    const types = await import('@/lib/record-book-engine/types')
    expect(types.RECORD_TYPES).not.toContain('highest_score')
    expect(Object.keys(types.RECORD_LABELS)).not.toContain('highest_score')
    expect(Object.values(types.RECORD_LABELS)).not.toContain('Highest Score')
    expect(types.RETIRED_RECORD_TYPES).toEqual(['highest_score'])
    expect(types.isRetiredRecordType('highest_score')).toBe(true)
  })

  it('leaves the other five record types alone', async () => {
    const types = await import('@/lib/record-book-engine/types')
    expect([...types.RECORD_TYPES]).toEqual([
      'longest_win_streak',
      'biggest_comeback',
      'most_trades_season',
      'best_draft_class',
      'most_championships',
    ])
    for (const t of types.RECORD_TYPES) expect(types.isRetiredRecordType(t)).toBe(false)
  })
})

describe('the engine stops writing it', () => {
  beforeEach(() => {
    db.rosters = [
      { id: 'roster-1', leagueId: 'lg-1', platformUserId: 'mgr-a', playerData: null },
      { id: 'roster-2', leagueId: 'lg-1', platformUserId: 'mgr-b', playerData: null },
    ]
    // mgr-a has the most points for the season; that is exactly what used to become "Highest Score".
    db.seasonResults = [
      { leagueId: 'lg-1', rosterId: 'mgr-a', season: '2024', wins: 9, pointsFor: 1650.4, pointsAgainst: 1500.1, champion: false },
      { leagueId: 'lg-1', rosterId: 'mgr-b', season: '2024', wins: 11, pointsFor: 1588.12, pointsAgainst: 1300.02, champion: true },
    ]
  })

  it('detects no highest_score, and no candidate carries the season total', async () => {
    const { detectRecords } = await import('@/lib/record-book-engine/RecordDetector')
    const candidates = await detectRecords('lg-1', '2024', { sport: 'NFL' })
    expect(candidates.map((c) => c.recordType)).not.toContain('highest_score')
    expect(candidates.map((c) => c.value)).not.toContain(1650.4)
  })

  it('still detects the season records beside it, with the same values as before', async () => {
    const { detectRecords } = await import('@/lib/record-book-engine/RecordDetector')
    const candidates = await detectRecords('lg-1', '2024', { sport: 'NFL' })
    expect(candidates).toEqual([
      { recordType: 'longest_win_streak', holderId: 'mgr-b', value: 11, season: '2024', context: '11 wins in the season' },
      // 1588.12 - 1300.02 = 288.10 against mgr-a's 150.30
      { recordType: 'biggest_comeback', holderId: 'mgr-b', value: 288.1, season: '2024', context: '+288 point differential for the season' },
    ])
  })
})

describe('rows written before the retirement are never shown', () => {
  beforeEach(seedLeagueWithAnOldRun)

  it('the league list leaves the old row out and keeps the live ones', async () => {
    const { getRecordLeaderboard } = await import('@/lib/record-book-engine/RecordLeaderboardService')
    const rows = await getRecordLeaderboard({ leagueId: 'lg-1' })
    expect(rows.map((r) => r.recordId)).toEqual(['r-diff', 'r-wins'])
    expect(rows.map((r) => r.recordLabel)).toEqual(['Best Point Differential (Season)', 'Most Wins (Season)'])
    expect(rows.map((r) => r.rank)).toEqual([1, 2])
  })

  it('asking the list for it by name returns nothing', async () => {
    const { getRecordLeaderboard } = await import('@/lib/record-book-engine/RecordLeaderboardService')
    expect(await getRecordLeaderboard({ leagueId: 'lg-1', recordType: 'highest_score' })).toEqual([])
  })

  it('asking the list for a live type still returns that type', async () => {
    const { getRecordLeaderboard } = await import('@/lib/record-book-engine/RecordLeaderboardService')
    const rows = await getRecordLeaderboard({ leagueId: 'lg-1', recordType: 'longest_win_streak' })
    expect(rows.map((r) => r.recordId)).toEqual(['r-wins'])
  })

  it('listRecords leaves it out, by default and by name', async () => {
    const { listRecords } = await import('@/lib/record-book-engine/RecordQueryService')
    expect((await listRecords({ leagueId: 'lg-1' })).map((r) => r.recordId)).toEqual(['r-diff', 'r-wins'])
    expect(await listRecords({ leagueId: 'lg-1', recordType: 'highest_score' })).toEqual([])
    expect((await listRecords({ leagueId: 'lg-1', recordType: 'biggest_comeback' })).map((r) => r.recordId)).toEqual(['r-diff'])
  })

  it('the old row cannot be opened by its id, in the league or out of it', async () => {
    const q = await import('@/lib/record-book-engine/RecordQueryService')
    expect(await q.getRecordByIdInLeague('lg-1', 'r-old')).toBeNull()
    expect(await q.getRecordById('r-old')).toBeNull()
  })

  it('a live row still opens by its id', async () => {
    const q = await import('@/lib/record-book-engine/RecordQueryService')
    expect(await q.getRecordByIdInLeague('lg-1', 'r-wins')).toMatchObject({ recordId: 'r-wins', recordLabel: 'Most Wins (Season)', value: 11 })
    expect(await q.getRecordById('r-diff')).toMatchObject({ recordId: 'r-diff', recordLabel: 'Best Point Differential (Season)' })
  })

  it('a season whose only row is the old one is not a season with records', async () => {
    db.records.push(record({ id: 'r-old-2023', recordType: 'highest_score', value: 1701.9, season: '2023' }))
    const { getSeasonsWithRecords } = await import('@/lib/record-book-engine/RecordQueryService')
    expect(await getSeasonsWithRecords('lg-1')).toEqual(['2024'])
  })

  it('the career timeline names the live record and never the old one', async () => {
    const { getUnifiedCareerProfile } = await import('@/lib/career-prestige/UnifiedCareerQueryService')
    const profile = await getUnifiedCareerProfile('mgr-a', { leagueId: 'lg-1', sport: 'NFL' })
    expect(profile.timelineHints).toEqual(['2024 Most Wins (Season)'])
    expect(profile.timelineHints.join(' ')).not.toMatch(/highest/i)
  })
})

describe('nothing is taken away', () => {
  beforeEach(seedLeagueWithAnOldRun)

  it('the old row is still in the table after every read', async () => {
    const lb = await import('@/lib/record-book-engine/RecordLeaderboardService')
    const q = await import('@/lib/record-book-engine/RecordQueryService')
    await lb.getRecordLeaderboard({ leagueId: 'lg-1' })
    await q.listRecords({ leagueId: 'lg-1' })
    await q.getRecordByIdInLeague('lg-1', 'r-old')
    await q.getSeasonsWithRecords('lg-1')
    expect(db.records.map((r) => r.id)).toEqual(['r-old', 'r-wins', 'r-diff'])
  })

  it('career record totals still count it for the manager', async () => {
    const career = await import('@/lib/career-prestige/UnifiedCareerQueryService')
    const profile = await career.getUnifiedCareerProfile('mgr-a', { leagueId: 'lg-1', sport: 'NFL' })
    // mgr-a holds r-old and r-wins
    expect(profile.recordsHeldCount).toBe(2)
  })
})
