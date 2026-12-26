import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The founder's second scenario, pinned: a trade accepted in an imported
 * Sleeper league should be findable. The data was always there — the surfaces
 * were declining to look, and one said so in words that were false.
 */

const { cacheFindMany, valueFindMany, nativeFindMany, rosterFindMany, userFindMany, teamFindMany, snapshotFindMany } = vi.hoisted(() => ({
  cacheFindMany: vi.fn(),
  valueFindMany: vi.fn(),
  nativeFindMany: vi.fn(),
  rosterFindMany: vi.fn(),
  userFindMany: vi.fn(),
  teamFindMany: vi.fn(),
  snapshotFindMany: vi.fn(),
}))

const { scanPendingSleeperTrades } = vi.hoisted(() => ({
  scanPendingSleeperTrades: vi.fn(),
}))

/** What `getRecentTrades` leaves for after the response; outside a request `after()` throws, as in Next. */
const response = vi.hoisted(() => ({ inRequest: false, jobs: [] as Array<() => unknown> }))
vi.mock('next/server', () => ({
  after: (job: () => unknown) => {
    if (!response.inRequest) throw new Error('`after` was called outside a request scope.')
    response.jobs.push(job)
  },
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    // The graded ledger, cut down in the database (`lib/trade-intel/tradeGradesSlice.ts`).
    $queryRaw: cacheFindMany,
    playerValueSnapshot: { findMany: valueFindMany },
    afLeagueTrade: { findMany: nativeFindMany },
    roster: { findMany: rosterFindMany },
    appUser: { findMany: userFindMany },
    leagueTeam: { findMany: teamFindMany },
    tradeDecisionSnapshot: { findMany: snapshotFindMany },
  },
}))

vi.mock('@/lib/provider-trades/scanPendingSleeperTrades', () => ({ scanPendingSleeperTrades }))

const { oneGradeForCompletedTrade, gradeArchivedTrade, completedTradeGraderFor } = vi.hoisted(() => ({
  oneGradeForCompletedTrade: vi.fn(),
  gradeArchivedTrade: vi.fn(),
  completedTradeGraderFor: vi.fn(),
}))
/*
 * The loader also takes `completedTradeInputs` (to record each grade as a receipt, Trade OS) — the real
 * one, a pure function over the trade. Only the grading is stubbed.
 */
vi.mock('@/lib/decision-os/trade/completedTradeGrade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-os/trade/completedTradeGrade')>()),
  oneGradeForCompletedTrade,
  gradeArchivedTrade,
  completedTradeGraderFor,
}))

/* The stored originals: read once per league by the card, written once per newly priced trade. */
const { loadFrozenCompletedGrades, saveFrozenCompletedGrades } = vi.hoisted(() => ({
  loadFrozenCompletedGrades: vi.fn(),
  saveFrozenCompletedGrades: vi.fn(),
}))
vi.mock('@/lib/decision-os/trade/frozenCompletedGrade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-os/trade/frozenCompletedGrade')>()),
  loadFrozenCompletedGrades,
  saveFrozenCompletedGrades,
}))

/* The card's reused grades: read and write stubbed; the fingerprint and the hit rule are the real ones. */
const { readCoreTradeGrades, writeCoreTradeGrades } = vi.hoisted(() => ({
  readCoreTradeGrades: vi.fn(),
  writeCoreTradeGrades: vi.fn(),
}))
vi.mock('@/lib/core-app/recentTradeGradeCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-app/recentTradeGradeCache')>()),
  readCoreTradeGrades,
  writeCoreTradeGrades,
}))

const { receiptIdForGrade } = vi.hoisted(() => ({ receiptIdForGrade: vi.fn() }))
vi.mock('@/lib/decision-os/trade/recordTradeGrade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-os/trade/recordTradeGrade')>()),
  receiptIdForGrade,
}))

import { getRecentTrades } from '@/lib/core-app/recentTrades'
import { CORE_TRADE_GRADE_FRESH_MS, coreTradeGradeFingerprint } from '@/lib/core-app/recentTradeGradeCache'
import type { GradedTrade } from '@/lib/trade-intel/sleeperTradeGradeService'
import { gradeTrade } from '@/lib/decision-os/trade/tradeGrade'

/* THE grade for side one sending `give` and receiving `get`, by the real scale. */
const grade = (give: number, get: number) =>
  gradeTrade({
    giveValue: give, getValue: get, giveMarket: give, getMarket: get, unpriced: 0, giveCount: 1, getCount: 1,
    basis: 'Redraft · 1QB · 12 teams · PPR', scoringApplied: false, needApplied: false, needGap: null, lines: [], moves: [],
  })

const NOW = new Date('2026-08-24T20:00:00Z')
const LEAGUES = [{ id: 'af-1', name: 'Bla bla bla', platformLeagueId: '99887766' }]

function payload(over: Record<string, unknown> = {}) {
  return {
    cacheKey: 'trade-grades:v2:99887766',
    data: {
      version: 2,
      trades: [
        {
          id: 'tr-1',
          createdIso: new Date(NOW.getTime() - 3 * 3_600_000).toISOString(),
          sides: [
            {
              rosterId: 1,
              managerName: 'chxnk',
              teamName: null,
              playersIn: [{ playerId: '4988', name: 'Darren Waller', position: 'TE' }],
              picksIn: [],
            },
            {
              rosterId: 2,
              managerName: 'Hustead',
              teamName: null,
              playersIn: [],
              picksIn: [{ label: '2027 4th', season: '2027', round: 4 }],
            },
          ],
        },
      ],
      ...over,
    },
  }
}

beforeEach(() => {
  readCoreTradeGrades.mockReset()
  readCoreTradeGrades.mockResolvedValue(new Map())
  writeCoreTradeGrades.mockReset()
  writeCoreTradeGrades.mockResolvedValue(undefined)
  loadFrozenCompletedGrades.mockReset()
  loadFrozenCompletedGrades.mockResolvedValue(new Map())
  saveFrozenCompletedGrades.mockReset()
  saveFrozenCompletedGrades.mockResolvedValue(true)
  receiptIdForGrade.mockReset()
  receiptIdForGrade.mockResolvedValue(null)
  oneGradeForCompletedTrade.mockReset()
  // Default: no grade on file — a verdict appears only where a test supplies one.
  oneGradeForCompletedTrade.mockResolvedValue({ graded: false, reason: 'not priced in this test', basis: null })
  gradeArchivedTrade.mockReset()
  gradeArchivedTrade.mockResolvedValue({ graded: false, reason: 'not priced in this test', basis: null })
  completedTradeGraderFor.mockReset()
  completedTradeGraderFor.mockResolvedValue(null)
  cacheFindMany.mockReset()
  valueFindMany.mockReset()
  nativeFindMany.mockReset()
  rosterFindMany.mockReset()
  userFindMany.mockReset()
  teamFindMany.mockReset()
  snapshotFindMany.mockReset()
  cacheFindMany.mockResolvedValue([payload()])
  // By default nothing is priced, so no verdict is published.
  valueFindMany.mockResolvedValue([])
  nativeFindMany.mockResolvedValue([])
  rosterFindMany.mockResolvedValue([])
  userFindMany.mockResolvedValue([])
  teamFindMany.mockResolvedValue([])
  snapshotFindMany.mockResolvedValue([])
  scanPendingSleeperTrades.mockResolvedValue({
    trades: [], completedTrades: [], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0,
  })
})

describe('getRecentTrades', () => {
  it('finds the trade both managers accepted, naming who got what', async () => {
    const out = await getRecentTrades(LEAGUES, NOW)
    expect(out).toHaveLength(1)
    expect(out[0].leagueName).toBe('Bla bla bla')
    const [chxnk, hustead] = out[0].sides
    expect(chxnk.received.map((a) => a.name)).toEqual(['Darren Waller'])
    expect(hustead.received.map((a) => a.name)).toEqual(['2027 4th'])
  })

  it('🛑 asks the database for the last 14 days, not for every trade each league ever made', async () => {
    await getRecentTrades([...LEAGUES, { id: 'af-2', name: 'Two', platformLeagueId: '55' }], NOW)
    expect(cacheFindMany).toHaveBeenCalledTimes(1)
    expect(cacheFindMany.mock.calls[0]![0].values).toEqual([
      ['trade-grades:v2:99887766', 'trade-grades:v2:55'],
      '2026-08-10T20:00:00.000Z',
    ])
  })

  it('names a pick as a pick, never as the player it later became', async () => {
    const out = await getRecentTrades(LEAGUES, NOW)
    const pickAsset = out[0].sides[1].received[0]
    expect(pickAsset.kind).toBe('pick')
    expect(pickAsset.name).toBe('2027 4th')
  })

  it("never borrows the sweep's retrospective letter", async () => {
    // That grade is scored on realised points: days after a trade it measures
    // almost nothing, and a 2027 pick contributes zero. The verdict published
    // instead is a different question, asked of the day the deal was struck.
    const out = await getRecentTrades(LEAGUES, NOW)
    expect(JSON.stringify(out)).not.toMatch(/initialGrade|currentGrade/)
  })

  /*
   * 🛑 THE VERDICT IS THE ONE GRADE (2026-09-25). It came from `buildLegacyCanonicalGrade` over
   * prices read from `PlayerValueSnapshot` with no format filter, so the band's sentence could
   * disagree with the letter beside it. These pin the same promises on the one grade.
   */
  describe('the verdict, read off THE grade', () => {
    it('reaches a verdict from the grade, naming the side it favours', async () => {
      oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1150))
      const out = await getRecentTrades(LEAGUES, NOW)
      // +13% for side one — a B: "slightly", and in side one's favour.
      expect(out[0].verdict).toEqual({ verdict: 'Slightly favors A', fairness: null, confidence: 0, favoursRosterId: 1 })
    })

    it('an even grade is a fair deal that favours nobody', async () => {
      oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1050))
      const out = await getRecentTrades(LEAGUES, NOW)
      expect(out[0].verdict).toMatchObject({ verdict: 'Fair', favoursRosterId: null })
    })

    it('publishes NOTHING when the grade is withheld', async () => {
      // A partially priced trade systematically favours whoever received the asset we could not
      // price. Absent is the honest answer.
      oneGradeForCompletedTrade.mockResolvedValue({ graded: false, reason: 'Darren Waller has no value on this league’s chart.', basis: null })
      const out = await getRecentTrades(LEAGUES, NOW)
      expect(out[0].verdict).toBeNull()
    })

    it('refuses to grade a three-team trade as if two teams traded', async () => {
      cacheFindMany.mockResolvedValue([
        payload({
          trades: [
            {
              id: 'three',
              createdIso: NOW.toISOString(),
              multiTeam: true,
              sides: [
                { rosterId: 1, managerName: 'a', teamName: null, playersIn: [{ playerId: '1', name: 'A' }], picksIn: [] },
                { rosterId: 2, managerName: 'b', teamName: null, playersIn: [{ playerId: '2', name: 'B' }], picksIn: [] },
                { rosterId: 3, managerName: 'c', teamName: null, playersIn: [{ playerId: '3', name: 'C' }], picksIn: [] },
              ],
            },
          ],
        }),
      ])
      oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1500))
      const out = await getRecentTrades(LEAGUES, NOW)
      expect(out[0].sides).toHaveLength(3)
      expect(out[0].verdict).toBeNull()
    })

    it('grades only the trades that will actually render', async () => {
      oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1000))
      await getRecentTrades(LEAGUES, NOW, 1)
      expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(1)
    })

    it('survives a grading failure by withholding the verdict, not the trade', async () => {
      oneGradeForCompletedTrade.mockRejectedValue(new Error('db down'))
      const out = await getRecentTrades(LEAGUES, NOW)
      expect(out).toHaveLength(1)
      expect(out[0].verdict).toBeNull()
    })
  })

  /*
   * 🛑 THE LETTERS BESIDE THE VERDICT (2026-09-27). The sentence moved to the one grade on 09-25 and
   * each side kept a Realized/Market letter of its own, so one card could say "favours chxnk" over a
   * D on chxnk's side. Both now read one grade; the second side is the exact mirror.
   */
  describe('each side’s letter, read off THE grade', () => {
    it('gives side one the letter and side two its mirror, agreeing with the verdict', async () => {
      oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1150))
      const out = await getRecentTrades(LEAGUES, NOW)
      const [chxnk, hustead] = out[0].sides
      expect(chxnk).toMatchObject({ grade: 'B', gradeBasis: 'League' })
      expect(hustead).toMatchObject({ grade: 'D', gradeBasis: 'League' })
      expect(chxnk.gradeReason).toContain('Got 1,150 for 1,000')
      expect(hustead.gradeReason).toContain('Got 1,000 for 1,150')
      expect(out[0].verdict?.favoursRosterId).toBe(1)
      // No realized points on this ledger row (and no `seasonNets` at all): no realized note, no crash.
      expect(chxnk.gradeReason).not.toContain('Realized')
    })

    it('keeps realized points as a FACT beside the league letter, never as a second letter', async () => {
      const cached = payload() as { data: { trades: Array<{ sides: Array<Record<string, unknown>> }> } }
      const [one, two] = cached.data.trades[0]!.sides
      Object.assign(one!, {
        playersIn: [{ playerId: '4988', name: 'Darren Waller', position: 'TE', creditedBySeason: { '2026': 30 } }],
        playersOut: [], picksOut: [], seasonNets: [{ season: '2026', partial: true }], cumulativeNet: 30, currentGrade: 'A',
      })
      Object.assign(two!, { playersOut: [], picksOut: [], seasonNets: [], cumulativeNet: -30, currentGrade: 'F' })
      cacheFindMany.mockResolvedValue([cached])
      oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1150))
      const out = await getRecentTrades(LEAGUES, NOW)
      const [chxnk, hustead] = out[0].sides
      // THE letter, not the realized A/F the ledger holds.
      expect([chxnk.grade, hustead.grade]).toEqual(['B', 'D'])
      expect(chxnk.gradeReason).toContain('Realized so far: net 30.0 fantasy points')
      expect(hustead.gradeReason).toContain('Realized so far: net -30.0 fantasy points')
    })

    it('a withheld grade leaves no League letter on either side', async () => {
      const out = await getRecentTrades(LEAGUES, NOW)
      expect(out[0].sides.map((s) => s.gradeBasis)).not.toContain('League')
    })
  })

  describe('a trade the graded ledger has not reached yet', () => {
    const live = (over: Record<string, unknown> = {}) => ({
      transactionId: 'fresh-9', proposedBy: 'Trade Partner', proposedByViewer: false,
      proposedAt: NOW.toISOString(),
      assetsGiven: [{ playerId: '1', playerName: 'Sent Player', position: 'WR', team: 'NYJ' }],
      assetsReceived: [
        { playerId: '2', playerName: 'New Player', position: 'RB', team: 'BUF' },
        { playerId: null, playerName: '2027 1st', position: '', team: '', isPick: true, pickRound: '2027 1st', pickYear: 2027, pickRoundNumber: 1 },
      ],
      readOnly: true, provider: 'sleeper', lifecycleStatus: 'complete',
      viewerRosterExternalId: '1', counterpartyRosterExternalId: '2',
      ...over,
    })
    const run = async () => {
      cacheFindMany.mockResolvedValue([])
      return getRecentTrades([{ ...LEAGUES[0], platform: 'sleeper' }], NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2 })
    }

    it('is graded from its own structured assets, never from a parsed label', async () => {
      scanPendingSleeperTrades.mockResolvedValue({ trades: [], completedTrades: [live()], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0 })
      gradeArchivedTrade.mockResolvedValue(grade(1000, 1600))
      const out = await run()
      expect(gradeArchivedTrade).toHaveBeenCalledWith(null, {
        // Priced by Sleeper id and position, as the live paths price a player — see `sleeperPlayerInput`.
        received: [{ name: 'New Player', sleeperId: '2', position: 'RB' }],
        gave: [{ name: 'Sent Player', sleeperId: '1', position: 'WR' }],
        picksIn: [{ season: 2027, round: 1, label: '2027 1st' }],
        picksOut: [],
        currentSeason: 2026,
        // Which trade on which row, so the letter is its frozen original (`frozenCompletedGrade.ts`).
        // `fresh-9` is not a Sleeper snowflake, so the trade carries its own accepted date (a real Sleeper id
        // still reads its time from the id — `provider-trade-original-dates.test.ts`).
        original: { afLeagueId: 'af-1', tradeId: 'fresh-9', now: expect.any(Date), tradeAt: expect.any(String) },
      })
      const [you, them] = out[0].sides
      expect(you).toMatchObject({ grade: 'A', gradeBasis: 'League' })
      expect(them).toMatchObject({ grade: 'F', gradeBasis: 'League' })
      expect(out[0].verdict?.favoursRosterId).toBe(1)
    })

    it('a pick with no coordinates reaches the grader as unpriceable, and the letter is withheld with its reason', async () => {
      const noCoords = live({ assetsReceived: [{ playerId: null, playerName: 'Some pick', position: '', team: '', isPick: true, pickRound: 'Some pick' }] })
      scanPendingSleeperTrades.mockResolvedValue({ trades: [], completedTrades: [noCoords], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0 })
      gradeArchivedTrade.mockResolvedValue({ graded: false, reason: '1 asset has no value on this league’s chart', basis: null })
      const out = await run()
      expect(gradeArchivedTrade.mock.calls[0]![1].picksIn).toEqual([{ season: null, round: null, label: 'Some pick' }])
      expect(out[0].sides.every((s) => s.grade === null)).toBe(true)
      expect(out[0].sides[0]!.gradeReason).toBe('League grade withheld: 1 asset has no value on this league’s chart')
      expect(out[0].verdict).toBeNull()
    })
  })

  it('drops a trade older than the recent window', async () => {
    cacheFindMany.mockResolvedValue([
      payload({
        trades: [
          {
            id: 'old',
            createdIso: new Date(NOW.getTime() - 30 * 86_400_000).toISOString(),
            sides: [
              { rosterId: 1, managerName: 'a', teamName: null, playersIn: [{ name: 'X' }], picksIn: [] },
              { rosterId: 2, managerName: 'b', teamName: null, playersIn: [{ name: 'Y' }], picksIn: [] },
            ],
          },
        ],
      }),
    ])
    expect(await getRecentTrades(LEAGUES, NOW)).toEqual([])
  })

  it('flags a side whose assets could not be named rather than drawing an empty column', async () => {
    cacheFindMany.mockResolvedValue([
      payload({
        trades: [
          {
            id: 'partial',
            createdIso: NOW.toISOString(),
            sides: [
              { rosterId: 1, managerName: 'a', teamName: null, playersIn: [{ name: 'X' }], picksIn: [] },
              { rosterId: 2, managerName: 'b', teamName: null, playersIn: [], picksIn: [] },
            ],
          },
        ],
      }),
    ])
    const out = await getRecentTrades(LEAGUES, NOW)
    expect(out[0].partial).toBe(true)
  })

  it('does not query the provider cache when the account has no platform league ids', async () => {
    expect(await getRecentTrades([{ id: 'a', name: 'n', platformLeagueId: null }], NOW)).toEqual([])
    expect(cacheFindMany).not.toHaveBeenCalled()
  })

  it('shows one native trade record on Core with its exact id, all managers, and frozen grades', async () => {
    const createdAt = new Date(NOW.getTime() - 60_000)
    nativeFindMany.mockResolvedValue([{
      id: 'af-trade-exact-1', leagueId: 'a', status: 'pending', proposerRosterId: 'r1', receiverRosterId: 'r2',
      createdAt, updatedAt: createdAt, acceptedAt: null, processedAt: null, rejectedAt: null, cancelledAt: null,
      items: [
        { id: 'i1', itemType: 'player', itemReference: '101', fromRosterId: 'r1', toRosterId: 'r2', faabAmount: null, metadata: { playerName: 'Player One', position: 'WR', team: 'BUF' } },
        { id: 'i2', itemType: 'faab', itemReference: null, fromRosterId: 'r2', toRosterId: 'r3', faabAmount: 20, metadata: {} },
        { id: 'i3', itemType: 'pick', itemReference: '2027-1', fromRosterId: 'r3', toRosterId: 'r1', faabAmount: null, metadata: { pickLabel: '2027 1st' } },
      ],
    }])
    rosterFindMany.mockResolvedValue([
      { id: 'r1', platformUserId: 'u1' }, { id: 'r2', platformUserId: 'u2' }, { id: 'r3', platformUserId: 'u3' },
    ])
    userFindMany.mockResolvedValue([
      { id: 'u1', displayName: 'Alpha', username: 'a', avatarUrl: '/a.png' },
      { id: 'u2', displayName: 'Beta', username: 'b', avatarUrl: '/b.png' },
      { id: 'u3', displayName: 'Gamma', username: 'c', avatarUrl: '/c.png' },
    ])
    snapshotFindMany.mockResolvedValue([{
      tradeId: 'af-trade-exact-1', policyVersion: 'v1', format: 'guillotine', completeness: 'complete', capturedAt: createdAt,
      evidence: {}, readiness: {}, outcomeSimulation: {}, decisionResult: { participants: [
        { rosterId: 'r1', grade: 'A', reason: 'Improves weekly survival odds.', action: 'accept', recommendation: 'Accept', coveragePct: 100 },
      ] },
    }])
    const out = await getRecentTrades(
      [{ id: 'a', name: 'Native League', platformLeagueId: null, avatarUrl: '/league.png' }],
      NOW,
      3,
      { viewerUserId: 'u1' },
    )
    expect(out[0]).toMatchObject({ id: 'af-trade-exact-1', leagueId: 'a', status: 'pending', leagueAvatarUrl: '/league.png' })
    expect(out[0].sides).toHaveLength(3)
    expect(out[0].sides.find((side) => side.rosterId === 'r1')).toMatchObject({ managerName: 'Alpha', grade: 'A', gradeReason: 'Improves weekly survival odds.' })
    expect(out[0].sides.find((side) => side.rosterId === 'r2')?.received[0]).toMatchObject({ name: 'Player One', kind: 'player', team: 'BUF' })
    expect(cacheFindMany).not.toHaveBeenCalled()
  })

  /*
   * 🛑 THE UNMIGRATED DATABASE. The client knows the columns
   * `20260927000000_trade_decision_snapshot_evaluation_receipts` adds before the database has them.
   * A select-less read asks for them, gets P2022, and the reader's `.catch` turns that into "no
   * receipts" — the frozen grade silently disappears from the card. This fake database refuses
   * exactly those columns, so the test fails on a reader that does not name its own.
   */
  it('keeps the frozen grade on a database the receipt migration has not reached yet', async () => {
    const migration = readFileSync(
      resolve(process.cwd(), 'prisma/migrations/20260927000000_trade_decision_snapshot_evaluation_receipts/migration.sql'),
      'utf8',
    )
    const added = [...migration.matchAll(/ADD COLUMN IF NOT EXISTS "(\w+)"/g)].map((m) => m[1]!)
    expect(added).toEqual(['surface', 'inputHash', 'evaluationReceipt'])

    const createdAt = new Date(NOW.getTime() - 60_000)
    nativeFindMany.mockResolvedValue([{
      id: 'af-trade-unmigrated', leagueId: 'a', status: 'pending', proposerRosterId: 'r1', receiverRosterId: 'r2',
      createdAt, updatedAt: createdAt, acceptedAt: null, processedAt: null, rejectedAt: null, cancelledAt: null,
      items: [{ id: 'i1', itemType: 'player', itemReference: '101', fromRosterId: 'r1', toRosterId: 'r2', faabAmount: null, metadata: { playerName: 'Player One' } }],
    }])
    rosterFindMany.mockResolvedValue([{ id: 'r1', platformUserId: 'u1' }, { id: 'r2', platformUserId: 'u2' }])
    userFindMany.mockResolvedValue([
      { id: 'u1', displayName: 'Alpha', username: 'a', avatarUrl: null },
      { id: 'u2', displayName: 'Beta', username: 'b', avatarUrl: null },
    ])
    snapshotFindMany.mockImplementation(async (args: { select?: Record<string, boolean> }) => {
      // No select = every column the generated client knows, which includes the new ones.
      const asked = args.select ? Object.keys(args.select) : ['tradeId', 'policyVersion', ...added]
      const missing = asked.filter((c) => added.includes(c))
      if (missing.length) throw Object.assign(new Error(`column ${missing[0]} does not exist`), { code: 'P2022' })
      return [{
        tradeId: 'af-trade-unmigrated', policyVersion: 'v1', format: 'redraft', completeness: 'complete', capturedAt: createdAt,
        evidence: {}, readiness: {}, outcomeSimulation: {}, assetContext: {},
        decisionResult: { participants: [{ rosterId: 'r1', grade: 'B', reason: 'Slightly favors you.', action: 'accept', recommendation: 'Accept', coveragePct: 100 }] },
      }]
    })
    const out = await getRecentTrades([{ id: 'a', name: 'Native League', platformLeagueId: null }], NOW, 3, { viewerUserId: 'u1' })
    expect(out[0]?.sides.find((side) => side.rosterId === 'r1')).toMatchObject({ grade: 'B' })
  })

  it('does not expose another manager’s private native negotiation on Core', async () => {
    const createdAt = new Date(NOW.getTime() - 60_000)
    nativeFindMany.mockResolvedValue([{
      id: 'private-cancelled', leagueId: 'a', status: 'cancelled', proposerRosterId: 'r1', receiverRosterId: 'r2',
      createdAt, updatedAt: createdAt, acceptedAt: null, processedAt: null, rejectedAt: null, cancelledAt: createdAt,
      items: [],
    }])
    rosterFindMany.mockResolvedValue([{ id: 'r1', platformUserId: 'u1' }, { id: 'r2', platformUserId: 'u2' }])
    expect(await getRecentTrades(
      [{ id: 'a', name: 'Native League', platformLeagueId: null }], NOW, 3, { viewerUserId: 'unrelated-user' },
    )).toEqual([])
  })

  it('ignores a cache row of the wrong version rather than trusting its shape', async () => {
    cacheFindMany.mockResolvedValue([payload({ version: 1 })])
    expect(await getRecentTrades(LEAGUES, NOW)).toEqual([])
  })

  it('degrades to nothing when the cache read fails', async () => {
    cacheFindMany.mockImplementationOnce(async () => {
      throw new Error('db down')
    })
    expect(await getRecentTrades(LEAGUES, NOW)).toEqual([])
  })

  it('merges a just-completed Sleeper trade from the bounded live window', async () => {
    scanPendingSleeperTrades.mockResolvedValue({
      trades: [],
      completedTrades: [{
        transactionId: 'fresh-1', proposedBy: 'Trade Partner', proposedByViewer: false,
        proposedAt: NOW.toISOString(),
        assetsGiven: [{ playerId: '1', playerName: 'Sent Player', position: 'WR', team: 'NYJ' }],
        assetsReceived: [{ playerId: '2', playerName: 'New Player', position: 'RB', team: 'BUF' }],
        readOnly: true, provider: 'sleeper', lifecycleStatus: 'complete',
        viewerRosterExternalId: '1', counterpartyRosterExternalId: '2',
      }],
      scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0,
    })
    const out = await getRecentTrades(
      [{ ...LEAGUES[0], platform: 'sleeper' }], NOW, 3,
      { ownerSleeperId: 'owner-1', currentWeek: 2 },
    )
    expect(out[0]).toMatchObject({ id: 'fresh-1', leagueName: 'Bla bla bla' })
    expect(scanPendingSleeperTrades).toHaveBeenCalledWith(expect.objectContaining({ weeks: [1, 2, 3] }))
  })

  it('🛑 shows a trade ONCE when the graded cache and the live window both have it', async () => {
    /*
     * The cache ids a trade `<seasonLeagueId>:<transactionId>`; the live read ids it
     * `<transactionId>`. Matched on the raw id they never met, and the band showed the same
     * trade twice — once graded, once "still being prepared".
     */
    const cached = payload() as { cacheKey: string; data: { trades: Array<{ id: string }> } }
    cached.data.trades[0].id = '99887766:fresh-1'
    cacheFindMany.mockResolvedValue([cached])
    scanPendingSleeperTrades.mockResolvedValue({
      trades: [],
      completedTrades: [{
        transactionId: 'fresh-1', proposedBy: 'Trade Partner', proposedByViewer: false,
        proposedAt: NOW.toISOString(),
        assetsGiven: [{ playerId: '1', playerName: 'Sent Player', position: 'WR', team: 'NYJ' }],
        assetsReceived: [{ playerId: '2', playerName: 'New Player', position: 'RB', team: 'BUF' }],
        readOnly: true, provider: 'sleeper', lifecycleStatus: 'complete',
        viewerRosterExternalId: '1', counterpartyRosterExternalId: '2',
      }],
      scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0,
    })
    const out = await getRecentTrades(
      [{ ...LEAGUES[0], platform: 'sleeper' }], NOW, 3,
      { ownerSleeperId: 'owner-1', currentWeek: 2 },
    )
    expect(out.map((t) => t.id)).toEqual(['99887766:fresh-1'])
  })

  /*
   * The Trades urgency badge. The scan already sees offers waiting on you; the
   * callback hands them over so nothing reads the provider twice.
   */
  describe('pending offers for the Trades badge', () => {
    const offer = (id: string, over: Record<string, unknown> = {}) => ({
      transactionId: id, proposedBy: 'Partner', proposedByViewer: false, proposedAt: NOW.toISOString(),
      assetsGiven: [], assetsReceived: [], readOnly: true, provider: 'sleeper', lifecycleStatus: 'pending',
      ...over,
    })
    const TWO = [
      { id: 'af-1', name: 'One', platformLeagueId: '111', platform: 'sleeper' },
      { id: 'af-2', name: 'Two', platformLeagueId: '222', platform: 'sleeper' },
    ]

    it('reports offers waiting on YOU, per league, for every scan that answered', async () => {
      scanPendingSleeperTrades.mockImplementation(async ({ platformLeagueId }: { platformLeagueId: string }) =>
        platformLeagueId === '111'
          ? {
              trades: [offer('in-1'), offer('in-2'), offer('sent', { proposedByViewer: true })],
              completedTrades: [], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0,
            }
          : { trades: [], completedTrades: [], scanned: false, reason: 'no roster', unscannedKind: 'identity', weeksUnanswered: 0 },
      )
      const onPendingOffers = vi.fn()
      await getRecentTrades(TWO, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onPendingOffers })
      /* af-2's scan did not answer, so it is absent — never reported as zero. */
      expect(onPendingOffers).toHaveBeenCalledWith([{ leagueId: 'af-1', waiting: 2 }])
    })

    it('a failing callback never costs the trades', async () => {
      const out = await getRecentTrades(
        [{ ...LEAGUES[0], platform: 'sleeper' }], NOW, 3,
        { ownerSleeperId: 'owner-1', currentWeek: 2, onPendingOffers: () => { throw new Error('boom') } },
      )
      expect(out.length).toBeGreaterThan(0)
    })

    /*
     * 🛑 THIS READ RESOLVES WHILE BLIND, AND THE CALLER CANNOT SEE IT FROM THE RESULT. Every
     * source degrades to empty rather than throwing, so `[]` means "nothing traded" OR "we could
     * not look" — and /core closes the "since your last visit" trade boundary on that difference.
     * One case per way it can happen, plus the case where it must stay QUIET.
     */
    describe('reporting what it could not see', () => {
      const answered = {
        trades: [], completedTrades: [], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0,
      }
      /*
       * The scan mock is file-scoped; without this the cap case counts a previous test's calls.
       * ⚠ Block body, not a concise one: vitest treats a FUNCTION returned from `beforeEach` as a
       * teardown callback, and `mockClear()` returns the mock — so the arrow form had vitest
       * calling the scan with no arguments after each test.
       */
      beforeEach(() => {
        scanPendingSleeperTrades.mockClear()
      })

      it('says nothing when the cache read and every scan answered in full', async () => {
        scanPendingSleeperTrades.mockResolvedValue(answered)
        const onIncomplete = vi.fn()
        await getRecentTrades(TWO, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete })
        expect(onIncomplete).not.toHaveBeenCalled()
      })

      /*
       * The PRIMARY source, and the one a rejection check misses entirely: this fallback keeps the
       * card up, which is right, but `[]` from it is not evidence that nothing traded. It is also
       * the only one of these that fires for an account with no Sleeper identity at all.
       */
      it('reports a grade cache it could not read — even with no live scan to run', async () => {
        cacheFindMany.mockRejectedValueOnce(new Error('pool timeout'))
        const onIncomplete = vi.fn()
        const out = await getRecentTrades(
          [{ id: 'af-1', name: 'One', platformLeagueId: '111', platform: 'sleeper' }], NOW, 3,
          { ownerSleeperId: null, currentWeek: 2, onIncomplete },
        )
        expect(out).toEqual([])
        expect(onIncomplete).toHaveBeenCalledWith('grade-cache-unreadable')
      })

      /*
       * ⚠ THE FIXTURE MUST CARRY A KIND, and the reason it must is worth stating: this asserted
       * `onIncomplete` WAS called, and with no `unscannedKind` it passed only because
       * `undefined !== 'identity'`. So it pinned the ABSENCE of a field the type now requires,
       * four tests above another that asserts the opposite for the same `reason` string. Tests
       * are not typechecked here, so nothing else would have caught it.
       */
      it('reports a league whose scan never answered', async () => {
        scanPendingSleeperTrades.mockImplementation(async ({ platformLeagueId }: { platformLeagueId: string }) =>
          platformLeagueId === '111'
            ? answered
            : { ...answered, scanned: false, reason: 'Sleeper did not answer', unscannedKind: 'provider' },
        )
        const onIncomplete = vi.fn()
        await getRecentTrades(TWO, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete })
        expect(onIncomplete).toHaveBeenCalledWith('league-scan-unanswered')
        // One league failed, so exactly one report: the contract is once per OCCURRENCE, and
        // `toHaveBeenCalledWith` alone would pass however many times it fired.
        expect(onIncomplete).toHaveBeenCalledTimes(1)
      })

      /* The other half of "once per occurrence": both leagues blind means both are reported. */
      it('reports each blind league separately', async () => {
        scanPendingSleeperTrades.mockResolvedValue({
          ...answered, scanned: false, reason: 'Sleeper could not be reached', unscannedKind: 'provider',
        })
        const onIncomplete = vi.fn()
        await getRecentTrades(TWO, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete })
        expect(onIncomplete.mock.calls).toEqual([['league-scan-unanswered'], ['league-scan-unanswered']])
      })

      /*
       * 🛑 AND A SCAN THAT CANNOT EVER SUCCEED IS NOT A FAILURE TO REPORT. `scanned: false` also
       * means "no roster in this league is owned by your linked account" — permanent, same answer
       * on every render for the life of the league. Reporting it holds /core's trade window open
       * FOREVER: the boundary never advances, the same trades are re-reported on every visit, and
       * nothing can clear it, because the only thing that would is a complete scan that cannot
       * happen. It is the rule this file already applies to the `maxLeagues` cap, reached from a
       * direction the first version of this callback did not consider.
       */
      it('stays quiet about a league the account owns no roster in', async () => {
        scanPendingSleeperTrades.mockResolvedValue({
          ...answered,
          scanned: false,
          reason: 'no roster in this Sleeper league is owned by your linked account',
          unscannedKind: 'identity',
        })
        const onIncomplete = vi.fn()
        await getRecentTrades(TWO, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete })
        expect(onIncomplete).not.toHaveBeenCalled()
      })

      /* A mix: the permanent one is silent, the transient one is reported. */
      it('separates a permanent identity result from a provider failure in the same pass', async () => {
        scanPendingSleeperTrades.mockImplementation(async ({ platformLeagueId }: { platformLeagueId: string }) =>
          platformLeagueId === '111'
            ? { ...answered, scanned: false, reason: 'no roster', unscannedKind: 'identity' }
            : { ...answered, scanned: false, reason: 'Sleeper could not be reached', unscannedKind: 'provider' },
        )
        const onIncomplete = vi.fn()
        await getRecentTrades(TWO, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete })
        expect(onIncomplete.mock.calls).toEqual([['league-scan-unanswered']])
      })

      /* A scan the loader's own `.catch` turned into null knows nothing — treat it as the provider. */
      it('reports a scan that threw, which has no kind of its own', async () => {
        scanPendingSleeperTrades.mockRejectedValue(new Error('socket hang up'))
        const onIncomplete = vi.fn()
        await getRecentTrades([TWO[0]!], NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete })
        expect(onIncomplete.mock.calls).toEqual([['league-scan-unanswered']])
      })

      /*
       * `scanned: true` with weeks missing. PendingTradeScan's own docblock says a partial scan
       * still counts as scanned and that "nothing waiting" is weaker than it looks — a trade
       * accepted in the week Sleeper refused is simply absent from a result that looks clean.
       */
      it('reports a scan that answered for only some of its weeks', async () => {
        scanPendingSleeperTrades.mockResolvedValue({ ...answered, weeksUnanswered: 1 })
        const onIncomplete = vi.fn()
        await getRecentTrades(TWO, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete })
        expect(onIncomplete).toHaveBeenCalledWith('league-scan-partial-weeks')
      })

      /*
       * ⚠ AND IT STAYS QUIET FOR THE TWO BOUNDS THAT ARE PERMANENT — for DIFFERENT reasons, which
       * an earlier version of this comment got wrong by giving the cap's reason for both. The cap
       * is not a blind spot at all: the grade cache is read for every league with a platform id,
       * before the slice. A non-Sleeper league is the opposite — it has no trade source here
       * whatsoever, because that cache is keyed by Sleeper league id and only a Sleeper service
       * writes it. What they share is permanence: reporting either as a transient failure would
       * hold the trade boundary open forever for anyone with nine leagues or one ESPN league.
       */
      it('stays quiet about the maxLeagues cap and non-Sleeper leagues', async () => {
        scanPendingSleeperTrades.mockResolvedValue(answered)
        const onIncomplete = vi.fn()
        const many = Array.from({ length: 5 }, (_, i) => ({
          id: `af-${i}`, name: `L${i}`, platformLeagueId: `${i}`, platform: i < 3 ? 'sleeper' : 'espn',
        }))
        await getRecentTrades(many, NOW, 3, { ownerSleeperId: 'owner-1', currentWeek: 2, maxLeagues: 2, onIncomplete })
        expect(scanPendingSleeperTrades).toHaveBeenCalledTimes(2)
        expect(onIncomplete).not.toHaveBeenCalled()
      })

      it('a throwing listener never costs the trades', async () => {
        cacheFindMany.mockRejectedValueOnce(new Error('pool timeout'))
        scanPendingSleeperTrades.mockResolvedValue(answered)
        await expect(
          getRecentTrades(TWO, NOW, 3, {
            ownerSleeperId: 'owner-1', currentWeek: 2, onIncomplete: () => { throw new Error('boom') },
          }),
        ).resolves.toEqual([])
      })
    })
  })
})


describe('visible trade grade overlap', () => {
  it('starts four grades while the first is pending, preserves order and contains a rejected grade', async () => {
    const template = payload().data.trades[0]!
    cacheFindMany.mockResolvedValue([payload({ trades: Array.from({ length: 9 }, (_, index) => ({
      ...template, id: `overlap-${index}`, createdIso: new Date(NOW.getTime() - index * 60_000).toISOString(),
    })) })])
    let active = 0
    let peak = 0
    let calls = 0
    const releases: Array<() => void> = []
    oneGradeForCompletedTrade.mockImplementation(() => {
      const index = calls++
      active += 1
      peak = Math.max(peak, active)
      return new Promise((resolve, reject) => {
        releases.push(() => {
          active -= 1
          if (index === 1) reject(new Error('one archived grade is unavailable'))
          else resolve({ graded: false, reason: 'no complete grade', basis: null })
        })
      })
    })
    let finished = false
    const pending = getRecentTrades(LEAGUES, NOW, 9).then(rows => { finished = true; return rows })
    await vi.waitFor(() => expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(4))
    expect(active).toBe(4)
    expect(finished).toBe(false)
    releases.splice(0).forEach(release => release())
    await vi.waitFor(() => expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(8))
    expect(active).toBe(4)
    releases.splice(0).forEach(release => release())
    await vi.waitFor(() => expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(9))
    expect(finished).toBe(false)
    releases.splice(0).forEach(release => release())
    const rows = await pending
    expect(peak).toBe(4)
    expect(active).toBe(0)
    expect(rows.map(row => row.id)).toEqual(Array.from({ length: 9 }, (_, index) => `overlap-${index}`))
    expect(rows).toHaveLength(9)
    expect(rows[1]!.verdict).toBeNull()
  })
})


it('overlaps visible grades while serializing receipt reuse writes', async () => {
  const base = payload().data.trades[0]!
  const template = { ...base, sides: base.sides.map((side, index) => ({
    ...side, playersOut: base.sides[1 - index]!.playersIn, picksOut: base.sides[1 - index]!.picksIn,
  })) }
  cacheFindMany.mockResolvedValue([payload({ trades: Array.from({ length: 4 }, (_, index) => ({
    ...template, id: `receipt-${index}`, createdIso: new Date(NOW.getTime() - index * 60_000).toISOString(),
  })) })])
  oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1150))
  let release!: () => void
  const firstWrite = new Promise<void>(resolve => { release = resolve })
  let stored = false
  let writes = 0
  receiptIdForGrade.mockImplementation(async () => {
    if (stored) return 'reused-receipt'
    writes += 1
    await firstWrite
    stored = true
    return 'reused-receipt'
  })
  const pending = getRecentTrades(LEAGUES, NOW, 4)
  await vi.waitFor(() => expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(4))
  await vi.waitFor(() => expect(receiptIdForGrade).toHaveBeenCalledTimes(1))
  expect(writes).toBe(1)
  release()
  const rows = await pending
  expect(receiptIdForGrade).toHaveBeenCalledTimes(4)
  expect(writes).toBe(1)
  expect(rows.map(row => row.receiptId)).toEqual(Array(4).fill('reused-receipt'))
})

describe('visible trade grades: a pool of four, not lockstep batches (2026-11-22)', () => {
  it('starts the fifth grade as soon as one of the first four finishes', async () => {
    const template = payload().data.trades[0]!
    cacheFindMany.mockResolvedValue([payload({ trades: Array.from({ length: 6 }, (_, index) => ({
      ...template, id: `pool-${index}`, createdIso: new Date(NOW.getTime() - index * 60_000).toISOString(),
    })) })])
    let active = 0
    let peak = 0
    const releases: Array<() => void> = []
    oneGradeForCompletedTrade.mockImplementation(() => {
      active += 1
      peak = Math.max(peak, active)
      return new Promise((resolve) => {
        releases.push(() => { active -= 1; resolve({ graded: false, reason: 'no complete grade', basis: null }) })
      })
    })
    const pending = getRecentTrades(LEAGUES, NOW, 6)
    try {
      await vi.waitFor(() => expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(4))
      releases[0]!()
      // Three of the first four are still pending: lockstep batches would not have started the fifth.
      await vi.waitFor(() => expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(5))
      expect(active).toBe(4)
    } finally {
      for (let i = 0; i < 20 && releases.some(Boolean); i++) {
        releases.splice(0).forEach((release) => release())
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    const rows = await pending
    expect(peak).toBe(4)
    expect(rows.map((row) => row.id)).toEqual(Array.from({ length: 6 }, (_, index) => `pool-${index}`))
  })
})

describe('visible trade grades: stored originals read once per league (2026-11-22)', () => {
  const tradesIn = (ids: string[]) => {
    const template = payload().data.trades[0]!
    cacheFindMany.mockResolvedValue([payload({ trades: ids.map((id, index) => ({
      ...template, id, createdIso: new Date(NOW.getTime() - (index + 1) * 60_000).toISOString(),
    })) })])
  }
  /** The trades card's timing line, with a clock slow enough that it is always written. */
  const timingLine = async (run: () => Promise<unknown>) => {
    let clock = 0
    const now = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000))
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      await run()
      const call = info.mock.calls.find((c) => c[0] === '[core-trades-timing]')
      return { line: call ? JSON.parse(String(call[1])) : null, raw: JSON.stringify(info.mock.calls) }
    } finally {
      now.mockRestore()
      info.mockRestore()
    }
  }
  const row = (basis: 'trade_date' | 'first_graded') => ({ v: 2, tradeId: 'tr-1', give: [], get: [], grade: grade(1000, 1600), frozenAt: NOW.toISOString(), basis, pricedAsOf: '2026-08-20', tradeAt: null })

  it('reads the originals for three trades in one league once, and hands them to every grade', async () => {
    tradesIn(['tr-1', 'tr-2', 'tr-3'])
    await getRecentTrades(LEAGUES, NOW, 3)
    expect(loadFrozenCompletedGrades).toHaveBeenCalledTimes(1)
    expect(loadFrozenCompletedGrades.mock.calls[0]![0]).toBe('af-1')
    expect([...loadFrozenCompletedGrades.mock.calls[0]![1]].sort()).toEqual(['tr-1', 'tr-2', 'tr-3'])
    expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(3)
    for (const call of oneGradeForCompletedTrade.mock.calls) {
      expect(call[3]).toEqual(expect.objectContaining({ frozen: expect.any(Map), onFreeze: expect.any(Function) }))
    }
  })

  it('saves a newly priced original once and shows it; a failed save shows today’s letter instead', async () => {
    tradesIn(['tr-1'])
    const today = grade(1000, 1000)
    oneGradeForCompletedTrade.mockImplementation(async (_l: string, _t: unknown, _s: number, deps: { onFreeze: (r: unknown, c: unknown) => void }) => {
      deps.onFreeze(row('trade_date'), today)
      return grade(1000, 1600)
    })
    const saved = await timingLine(() => getRecentTrades(LEAGUES, NOW, 3))
    expect(saveFrozenCompletedGrades).toHaveBeenCalledWith('af-1', [expect.objectContaining({ basis: 'trade_date' })])
    expect(saved.line.grades).toEqual({ tradeDate: 1 })

    saveFrozenCompletedGrades.mockResolvedValue(false)
    let failedRows: Awaited<ReturnType<typeof getRecentTrades>> = []
    const failed = await timingLine(async () => { failedRows = await getRecentTrades(LEAGUES, NOW, 3) })
    expect(failed.line.grades).toEqual({ saveFailed: 1 })

    // Control: the letter on screen is the original when saved, today's when not — they differ here on purpose.
    saveFrozenCompletedGrades.mockResolvedValue(true)
    const savedRows = await getRecentTrades(LEAGUES, NOW, 3)
    expect(savedRows[0]!.sides[0]!.grade).not.toBe(failedRows[0]!.sides[0]!.grade)
    oneGradeForCompletedTrade.mockResolvedValue(today)
    const todayRows = await getRecentTrades(LEAGUES, NOW, 3)
    expect(failedRows[0]!.sides.map((s) => s.grade)).toEqual(todayRows[0]!.sides.map((s) => s.grade))
  })

  it('counts stored, first-graded and ungraded trades — the reason as a fixed bucket, never its text', async () => {
    tradesIn(['tr-1', 'tr-2', 'tr-3', 'tr-4'])
    loadFrozenCompletedGrades.mockResolvedValue(new Map([['tr-1', row('trade_date')]]))
    oneGradeForCompletedTrade.mockImplementation(async (_l: string, t: { id: string }, _s: number, deps: { onFreeze: (r: unknown, c: unknown) => void }) => {
      if (t.id === 'tr-1') return grade(1000, 1600)
      if (t.id === 'tr-2') { deps.onFreeze(row('first_graded'), grade(1000, 1600)); return grade(1000, 1600) }
      if (t.id === 'tr-3') return { graded: false, reason: '2 assets have no value on this league’s chart, and a missing asset is not graded as worthless.', basis: null }
      return { graded: false, kind: 'pirate_steal', reason: 'Private Manager took this from Other Manager.', basis: null }
    })
    const { line, raw } = await timingLine(() => getRecentTrades(LEAGUES, NOW, 4))
    expect(line.grades).toEqual({ stored: 1, firstGraded: 1, 'ungraded:unpriced': 1, 'ungraded:pirateSteal': 1 })
    expect(line.phases).toHaveProperty('frozen')
    expect(raw).not.toContain('Private Manager')
    expect(raw).not.toContain('no value on this league')
  })

  it('a league whose originals cannot be read grades as before, with nothing stored', async () => {
    tradesIn(['tr-1'])
    loadFrozenCompletedGrades.mockRejectedValue(new Error('db down'))
    oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1150))
    const rows = await getRecentTrades(LEAGUES, NOW, 3)
    expect(rows[0]!.verdict).not.toBeNull()
    expect(oneGradeForCompletedTrade.mock.calls[0]![3].frozen.size).toBe(0)
  })
})

describe('visible trade grades: reused from an earlier open (2026-11-23)', () => {
  const SRC = () => payload().data.trades[0] as unknown as GradedTrade
  const cached = (ageMs: number, fp = coreTradeGradeFingerprint(SRC(), 2026), g = grade(1000, 1600)) =>
    new Map([['af-1', { 'tr-1': { fp, at: new Date(NOW.getTime() - ageMs).toISOString(), grade: g } }]])

  it('a fresh entry is shown as computed: no grading, no stored-original read, nothing written', async () => {
    oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1600))
    const computedRows = await getRecentTrades(LEAGUES, NOW, 3)
    expect(writeCoreTradeGrades).toHaveBeenCalledTimes(1)
    oneGradeForCompletedTrade.mockClear()
    loadFrozenCompletedGrades.mockClear()
    writeCoreTradeGrades.mockClear()

    readCoreTradeGrades.mockResolvedValue(cached(60_000))
    const rows = await getRecentTrades(LEAGUES, NOW, 3)
    expect(oneGradeForCompletedTrade).not.toHaveBeenCalled()
    expect(loadFrozenCompletedGrades).not.toHaveBeenCalled()
    expect(writeCoreTradeGrades).not.toHaveBeenCalled()
    // Exactly what the computed grade puts on screen.
    expect(rows[0]!.sides).toEqual(computedRows[0]!.sides)
    expect(rows[0]!.verdict).toEqual(computedRows[0]!.verdict)
  })

  it('a stale entry is shown, then re-graded after the card and stored for the next open', async () => {
    readCoreTradeGrades.mockResolvedValue(cached(CORE_TRADE_GRADE_FRESH_MS + 60_000))
    oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1000))
    const rows = await getRecentTrades(LEAGUES, NOW, 3)
    // On screen: the cached grade (1000 for 1600), not the re-grade (even).
    expect(rows[0]!.verdict?.favoursRosterId).toBe(1)
    await vi.waitFor(() => expect(writeCoreTradeGrades).toHaveBeenCalledTimes(1))
    expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(1)
    const [leagueId, previous, fresh] = writeCoreTradeGrades.mock.calls[0]!
    expect(leagueId).toBe('af-1')
    expect(previous).toHaveProperty('tr-1')
    expect([...fresh.keys()]).toEqual(['tr-1'])
  })

  /* 2026-12-25: "after the card" was still beside every other card on the page, on the same thread. */
  it('does not re-grade a stale entry until the page it is on has been sent', async () => {
    response.inRequest = true
    try {
      readCoreTradeGrades.mockResolvedValue(cached(CORE_TRADE_GRADE_FRESH_MS + 60_000))
      oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1000))
      await getRecentTrades(LEAGUES, NOW, 3)
      await new Promise((r) => setTimeout(r, 30))
      expect(oneGradeForCompletedTrade).not.toHaveBeenCalled()
      expect(response.jobs).toHaveLength(1)
      await response.jobs[0]!()
      expect(writeCoreTradeGrades).toHaveBeenCalledTimes(1)
    } finally {
      response.inRequest = false
      response.jobs.length = 0
    }
  })

  it('a different trade shape is a miss: the trade is graded and its new grade stored', async () => {
    readCoreTradeGrades.mockResolvedValue(cached(60_000, 'a-different-fingerprint'))
    oneGradeForCompletedTrade.mockResolvedValue(grade(1000, 1150))
    await getRecentTrades(LEAGUES, NOW, 3)
    expect(oneGradeForCompletedTrade).toHaveBeenCalledTimes(1)
    const [leagueId, , fresh] = writeCoreTradeGrades.mock.calls[0]!
    expect(leagueId).toBe('af-1')
    expect(fresh.get('tr-1')).toMatchObject({ fp: coreTradeGradeFingerprint(SRC(), 2026), at: NOW.toISOString() })
  })

  it('never stores a grade that failed or whose original could not be saved', async () => {
    oneGradeForCompletedTrade.mockRejectedValue(new Error('chart down'))
    await getRecentTrades(LEAGUES, NOW, 3)
    oneGradeForCompletedTrade.mockImplementation(async (_l: string, _t: unknown, _s: number, deps: { onFreeze: (r: unknown, c: unknown) => void }) => {
      deps.onFreeze({ v: 2, basis: 'trade_date' }, grade(1000, 1000))
      return grade(1000, 1600)
    })
    saveFrozenCompletedGrades.mockResolvedValue(false)
    await getRecentTrades(LEAGUES, NOW, 3)
    expect(writeCoreTradeGrades).not.toHaveBeenCalled()
  })

  it('counts reused grades on the timing line', async () => {
    readCoreTradeGrades.mockResolvedValue(cached(60_000))
    let clock = 0
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000))
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      await getRecentTrades(LEAGUES, NOW, 3)
      const line = JSON.parse(String(info.mock.calls.find((c) => c[0] === '[core-trades-timing]')![1]))
      expect(line.grades).toEqual({ reused: 1 })
      expect(line.phases).toHaveProperty('reuse')
      expect(line.phases).not.toHaveProperty('frozen')
    } finally {
      spy.mockRestore()
      info.mockRestore()
    }
  })
})
