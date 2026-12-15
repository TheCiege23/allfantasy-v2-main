/**
 * Two record-book records say what they hold (2026-12-15).
 *
 * `longest_win_streak` was never a streak: it is a manager's wins in one season. `biggest_comeback`
 * was never a comeback: it is a manager's points for minus points against over one season. The keys
 * stay, because rows are stored under them. What people read changed: the label, and the sentence
 * the record page shows under "Why this record?".
 *
 * The numbers themselves are unchanged, and these tests hold that too.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  seasonResults: [] as Array<Record<string, unknown>>,
  rosters: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => ({ sport: 'NFL' }) },
    roster: { findMany: async () => db.rosters },
    seasonResult: {
      findMany: async ({ where }: { where: { leagueId: string; season?: string } }) =>
        db.seasonResults.filter((r) => r.leagueId === where.leagueId && (where.season == null || r.season === where.season)),
    },
    draftGrade: { findMany: async () => [] },
    tradeOfferEvent: { findMany: async () => [] },
  },
}))

function season(rows: Array<{ id: string; wins: number; pf: number; pa: number }>) {
  db.rosters = rows.map((r) => ({ id: `roster-${r.id}`, leagueId: 'lg-1', platformUserId: r.id, playerData: null }))
  db.seasonResults = rows.map((r) => ({
    leagueId: 'lg-1',
    rosterId: r.id,
    season: '2024',
    wins: r.wins,
    pointsFor: r.pf,
    pointsAgainst: r.pa,
    champion: false,
  }))
}

async function detect() {
  const { detectRecords } = await import('@/lib/record-book-engine/RecordDetector')
  const found = await detectRecords('lg-1', '2024', { sport: 'NFL' })
  return {
    wins: found.find((c) => c.recordType === 'longest_win_streak'),
    differential: found.find((c) => c.recordType === 'biggest_comeback'),
  }
}

beforeEach(() => {
  db.rosters = []
  db.seasonResults = []
})

describe('the names people read', () => {
  it('calls a season win total "Most Wins (Season)" and a season differential by its name', async () => {
    const { RECORD_LABELS } = await import('@/lib/record-book-engine/types')
    expect(RECORD_LABELS.longest_win_streak).toBe('Most Wins (Season)')
    expect(RECORD_LABELS.biggest_comeback).toBe('Best Point Differential (Season)')
  })

  it('no record is called a streak or a comeback: the engine computes neither', async () => {
    const { RECORD_LABELS } = await import('@/lib/record-book-engine/types')
    for (const label of Object.values(RECORD_LABELS)) expect(label).not.toMatch(/streak|comeback/i)
  })

  it('keeps the stored keys, so rows already saved still resolve to a label', async () => {
    const { RECORD_TYPES, RECORD_LABELS } = await import('@/lib/record-book-engine/types')
    expect(RECORD_TYPES).toContain('longest_win_streak')
    expect(RECORD_TYPES).toContain('biggest_comeback')
    for (const t of RECORD_TYPES) expect(RECORD_LABELS[t]).toBeTruthy()
  })
})

describe('the sentence under "Why this record?"', () => {
  it('says wins in the season, with no mention of a streak', async () => {
    season([
      { id: 'mgr-a', wins: 9, pf: 1650.4, pa: 1500.1 },
      { id: 'mgr-b', wins: 11, pf: 1588.12, pa: 1300.02 },
    ])
    const { wins } = await detect()
    expect(wins).toMatchObject({ holderId: 'mgr-b', value: 11, season: '2024', context: '11 wins in the season' })
    expect(wins?.context).not.toMatch(/streak|proxy/i)
  })

  it('says "1 win", not "1 wins"', async () => {
    season([
      { id: 'mgr-a', wins: 1, pf: 900, pa: 1200 },
      { id: 'mgr-b', wins: 0, pf: 800, pa: 1300 },
    ])
    expect((await detect()).wins?.context).toBe('1 win in the season')
  })

  it('says the differential is for the season, signed', async () => {
    season([
      { id: 'mgr-a', wins: 9, pf: 1650.4, pa: 1500.1 },
      { id: 'mgr-b', wins: 11, pf: 1588.12, pa: 1300.02 },
    ])
    // 1588.12 - 1300.02 = 288.10, against mgr-a's 150.30
    const { differential } = await detect()
    expect(differential).toMatchObject({ holderId: 'mgr-b', value: 288.1, context: '+288 point differential for the season' })
    expect(differential?.context).not.toMatch(/comeback/i)
  })

  it('a best differential below zero reads "-12", never "+-12"', async () => {
    // One team with results on file, outscored over the season: the best differential is negative.
    season([{ id: 'mgr-a', wins: 3, pf: 1000, pa: 1012.4 }])
    const { differential } = await detect()
    expect(differential?.value).toBe(-12.4)
    expect(differential?.context).toBe('-12 point differential for the season')
  })

  it('a differential that rounds to zero reads "0", never "+-0" or "-0"', async () => {
    season([{ id: 'mgr-a', wins: 3, pf: 1000, pa: 1000.4 }])
    expect((await detect()).differential?.context).toBe('0 point differential for the season')
    season([{ id: 'mgr-a', wins: 3, pf: 1000.4, pa: 1000 }])
    expect((await detect()).differential?.context).toBe('0 point differential for the season')
  })

  it('reads as one honest sentence on the record page', async () => {
    const { buildRecordExplanation } = await import('@/lib/record-book-engine/RecordQueryService')
    const { RECORD_LABELS } = await import('@/lib/record-book-engine/types')
    const text = buildRecordExplanation(
      {
        recordId: 'r-1',
        sport: 'NFL',
        leagueId: 'lg-1',
        recordType: 'longest_win_streak',
        recordLabel: RECORD_LABELS.longest_win_streak,
        holderId: 'mgr-b',
        value: 11,
        season: '2024',
        createdAt: new Date('2025-01-10T00:00:00Z'),
      },
      '11 wins in the season',
    )
    expect(text).toBe('Most Wins (Season) (2024): mgr-b holds the record with value 11. Context: 11 wins in the season.')
  })
})
