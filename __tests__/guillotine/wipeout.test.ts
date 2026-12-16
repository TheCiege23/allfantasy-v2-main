import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * WIPEOUT (lib/guillotine/wipeout.ts, owner 2026-12-02 "B. yes build it"): each period the lowest teams lose every
 * player to waivers but stay in the league; the count grows by one each period, one short of the whole league.
 */

const db = vi.hoisted(() => ({
  guillotineEventLog: { findFirst: vi.fn(), create: vi.fn(), count: vi.fn() },
  guillotineSeason: { findUnique: vi.fn(), update: vi.fn() },
  guillotineRosterState: { count: vi.fn() },
  guillotineElimination: { count: vi.fn() },
}))
const m = vi.hoisted(() => ({ release: vi.fn(), draftSlots: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/nativeChopRelease', () => ({ releaseNativeChoppedPlayers: m.release }))
vi.mock('@/lib/guillotine/GuillotineWeekEvaluator', async (orig) => ({
  ...(await orig<typeof import('@/lib/guillotine/GuillotineWeekEvaluator')>()),
  getDraftSlotByRoster: m.draftSlots,
}))

import { readGuillotineMode, wipeoutPeriodIndex, wipesForPeriod } from '@/lib/guillotine/wipeout'
import { runWipeoutPeriod, WIPEOUT_EVENT } from '@/lib/guillotine/wipeoutRun'
import { hasFirstChopHappened } from '@/lib/guillotine/guillotineFirstChopWeek'
import { boardFromNativeSummary } from '@/lib/guillotine/survivalBoardModel'
import { normalizeGuillotineRulesPatch } from '@/lib/guillotine/guillotineRules'

const NOW = new Date('2026-10-01T12:00:00.000Z')
const SCORES = [
  { rosterId: 'R-a', periodPoints: 120, seasonPointsCumul: 400 },
  { rosterId: 'R-b', periodPoints: 80, seasonPointsCumul: 300 },
  { rosterId: 'R-c', periodPoints: 95, seasonPointsCumul: 350 },
  { rosterId: 'R-d', periodPoints: 60, seasonPointsCumul: 250 },
]
const REDRAFT = new Map([
  ['R-a', 'rr-a'],
  ['R-b', 'rr-b'],
  ['R-c', 'rr-c'],
  ['R-d', 'rr-d'],
])
const input = (over: Partial<Parameters<typeof runWipeoutPeriod>[0]> = {}) => ({
  leagueId: 'L1',
  season: 2026,
  week: 2,
  startWeek: 1,
  periodWeeks: 1,
  tiebreakerOrder: ['season_points' as const],
  guillotineSeasonId: 'g1',
  periodScores: SCORES,
  redraftIdForEngine: REDRAFT,
  now: NOW,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.guillotineEventLog.findFirst.mockResolvedValue(null)
  db.guillotineEventLog.create.mockResolvedValue({})
  db.guillotineSeason.findUnique.mockResolvedValue({ currentScoringPeriod: 1 })
  db.guillotineSeason.update.mockResolvedValue({})
  m.release.mockResolvedValue(undefined)
  m.draftSlots.mockResolvedValue(new Map())
})

describe('the rules', () => {
  it('is off unless the league chose it', () => {
    expect(readGuillotineMode(null)).toBe('chop')
    expect(readGuillotineMode({ guillotine_mode: 'something' })).toBe('chop')
    expect(readGuillotineMode({ guillotine_mode: 'wipeout' })).toBe('wipeout')
  })

  it('wipes one team the first period, then one more each period, never the whole league', () => {
    // Weekly periods from week 3.
    expect([3, 4, 5].map((w) => wipeoutPeriodIndex(w, 3, 1))).toEqual([1, 2, 3])
    // Two-week periods from week 1: weeks 2, 4, 6 close periods 1, 2, 3.
    expect([2, 4, 6].map((w) => wipeoutPeriodIndex(w, 1, 2))).toEqual([1, 2, 3])
    expect([1, 2, 3, 9, 30].map((i) => wipesForPeriod(i, 10))).toEqual([1, 2, 3, 9, 9])
    expect(wipesForPeriod(5, 1)).toBe(0)
  })

  it('the commissioner can choose it; a value that is neither is refused', () => {
    const bounds = { startWeek: 1, seasonWeeks: 17 }
    expect(normalizeGuillotineRulesPatch({ mode: 'wipeout' }, bounds)).toEqual({ ok: true, value: { mode: 'wipeout' } })
    expect(normalizeGuillotineRulesPatch({ mode: 'chop' }, bounds)).toEqual({ ok: true, value: { mode: 'chop' } })
    expect(normalizeGuillotineRulesPatch({ mode: 'nope' }, bounds)).toMatchObject({ ok: false, error: { field: 'mode' } })
  })
})

describe('runWipeoutPeriod', () => {
  it('the second period wipes the two lowest teams, records it, then sends their players to waivers', async () => {
    const r = await runWipeoutPeriod(input())

    expect(r).toEqual({ ok: true, week: 2, wipedRedraftRosterIds: ['rr-d', 'rr-b'], count: 2, already: false })
    expect(db.guillotineEventLog.create).toHaveBeenCalledTimes(1)
    const event = db.guillotineEventLog.create.mock.calls[0]![0].data
    expect(event).toMatchObject({ leagueId: 'L1', eventType: WIPEOUT_EVENT, metadata: { key: '2026:w2', count: 2, wipedRedraftRosterIds: ['rr-d', 'rr-b'] } })
    expect(m.release).toHaveBeenCalledWith({ leagueId: 'L1', guillotineSeasonId: 'g1', week: 2, redraftRosterIds: ['rr-d', 'rr-b'], now: NOW })
    // Recorded BEFORE the release, so a crash between the two never wipes a different team on the retry.
    expect(db.guillotineEventLog.create.mock.invocationCallOrder[0]).toBeLessThan(m.release.mock.invocationCallOrder[0])
    // The season moves on to the next period.
    expect(db.guillotineSeason.update).toHaveBeenCalledWith({ where: { id: 'g1' }, data: { currentScoringPeriod: 2, status: 'active' } })
  })

  it('a period already recorded only finishes its release: nobody is wiped a second time', async () => {
    db.guillotineEventLog.findFirst.mockResolvedValue({ metadata: { key: '2026:w2', wipedRedraftRosterIds: ['rr-d'] } })

    const r = await runWipeoutPeriod(input())

    expect(r).toEqual({ ok: true, week: 2, wipedRedraftRosterIds: ['rr-d'], count: 1, already: true })
    expect(db.guillotineEventLog.create).not.toHaveBeenCalled()
    expect(m.release).toHaveBeenCalledWith(expect.objectContaining({ redraftRosterIds: ['rr-d'] }))
  })

  it('🛑 a week set to "no chop" wipes nobody, records no wipe, and the season moves on', async () => {
    const r = await runWipeoutPeriod(input({ noWipe: true }))
    expect(r).toEqual({ ok: true, week: 2, wipedRedraftRosterIds: [], count: 0, already: false })
    expect(db.guillotineEventLog.create).not.toHaveBeenCalled()
    expect(m.release).not.toHaveBeenCalled()
    expect(db.guillotineSeason.update).toHaveBeenCalledWith({ where: { id: 'g1' }, data: { currentScoringPeriod: 2, status: 'active' } })
    // The count follows the calendar, so the next period wipes what it always would have.
    const next = await runWipeoutPeriod(input({ week: 3 }))
    expect(next).toMatchObject({ ok: true, count: 3 })
  })

  it('a tie is settled by the next step, never left waiting on the commissioner', async () => {
    const tied = SCORES.map((s) => (s.rosterId === 'R-b' ? { ...s, periodPoints: 60 } : s))

    const r = await runWipeoutPeriod(input({ week: 1, periodScores: tied, tiebreakerOrder: ['commissioner', 'season_points'] }))

    // R-b and R-d tie on 60; R-d has fewer season points.
    expect(r).toMatchObject({ ok: true, wipedRedraftRosterIds: ['rr-d'], count: 1 })
  })

  it('refuses rather than wiping a team it cannot map to its season roster', async () => {
    const r = await runWipeoutPeriod(input({ week: 1, redraftIdForEngine: new Map([['R-a', 'rr-a']]) }))
    expect(r).toEqual({ ok: false, reason: 'roster_mapping_incomplete' })
    expect(db.guillotineEventLog.create).not.toHaveBeenCalled()
    expect(m.release).not.toHaveBeenCalled()
  })
})

describe('the rules lock', () => {
  it('a Wipeout period locks the season’s rules like a chop does, though no team was removed', async () => {
    db.guillotineEventLog.count.mockImplementation(async ({ where }: { where: { eventType: unknown } }) => {
      const types = typeof where.eventType === 'string' ? [where.eventType] : ((where.eventType as { in: string[] }).in ?? [])
      return types.includes('wipeout') ? 1 : 0
    })
    db.guillotineRosterState.count.mockResolvedValue(0)
    db.guillotineElimination.count.mockResolvedValue(0)
    expect(await hasFirstChopHappened('L1', db as never)).toBe(true)
  })
})

describe('the Chop page', () => {
  const summary = (mode?: string) => ({
    myRosterId: 'R-z',
    dangerTiers: [
      { rosterId: 'R-a', displayName: 'A', tier: 'safe', pointsFromChopZone: 40 },
      { rosterId: 'R-b', displayName: 'B', tier: 'chop_zone', pointsFromChopZone: 0 },
      { rosterId: 'R-c', displayName: 'C', tier: 'chop_zone', pointsFromChopZone: 0 },
    ],
    chopWatch: { week: 4, chopCount: 2 },
    config: { mode },
  })

  it('says the lowest teams lose their rosters, not that they are chopped', () => {
    const b = boardFromNativeSummary(summary('wipeout') as never)
    expect(b.detail).toContain('2 teams lose their rosters this week')
    expect(b.detail).not.toContain('chopped')
  })

  it('[control] an ordinary chop league still says chopped', () => {
    const b = boardFromNativeSummary(summary() as never)
    expect(b.detail).toContain('2 teams get chopped this week')
  })
})
