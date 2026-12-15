/**
 * 🛑 THE CUTOFF WAS WORKED OUT TWICE, FROM TWO DIFFERENT WAITS. The weekly driver shortens the stat-correction wait
 * to 12 hours before a bye day; the evaluator the engine calls read the league's saved 24 and said the chop was
 * not due for 12 more hours. The caller's wait now reaches the evaluator.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  roster: { findMany: vi.fn() },
  guillotineRosterState: { findMany: vi.fn() },
  guillotinePeriodScore: { findMany: vi.fn() },
}))
const getGuillotineConfig = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig }))

import { evaluateWeek } from '@/lib/guillotine/GuillotineWeekEvaluator'

const THIRTEEN_HOURS_AGO = () => new Date(Date.now() - 13 * 3600 * 1000)
const scores = [{ rosterId: 'R-a', periodPoints: 100, seasonPointsCumul: 100 }]

beforeEach(() => {
  vi.clearAllMocks()
  db.roster.findMany.mockResolvedValue([{ id: 'R-a' }])
  db.guillotineRosterState.findMany.mockResolvedValue([])
  getGuillotineConfig.mockResolvedValue({
    correctionWindow: 'after_stat_corrections', statCorrectionHours: 24, customCutoffDayOfWeek: null, customCutoffTimeUtc: null,
  })
})

describe('evaluateWeek: the caller’s correction wait', () => {
  it('[control] 13 hours after the period ended, the league’s own 24-hour wait has not passed', async () => {
    const r = await evaluateWeek({ leagueId: 'L', weekOrPeriod: 8, periodScores: scores, periodEndedAt: THIRTEEN_HOURS_AGO() })
    expect(r?.pastCutoff).toBe(false)
  })

  it('the caller’s shortened 12-hour wait has', async () => {
    const r = await evaluateWeek({
      leagueId: 'L', weekOrPeriod: 8, periodScores: scores, periodEndedAt: THIRTEEN_HOURS_AGO(),
      correctionOverride: { correctionWindow: 'after_stat_corrections', statCorrectionHours: 12 },
    })
    expect(r?.pastCutoff).toBe(true)
  })

  it('an override can only replace the wait it names: a longer one still holds the chop', async () => {
    const r = await evaluateWeek({
      leagueId: 'L', weekOrPeriod: 8, periodScores: scores, periodEndedAt: THIRTEEN_HOURS_AGO(),
      correctionOverride: { correctionWindow: 'after_stat_corrections', statCorrectionHours: 48 },
    })
    expect(r?.pastCutoff).toBe(false)
  })
})
