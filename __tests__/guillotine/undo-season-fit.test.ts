/**
 * Undoing a chop with no replacement leaves the week closed with nobody chopped. The schedule was built around a
 * chop that week, so the commissioner is told when the season can no longer reach its last team (or its Final N).
 */
import { describe, expect, it } from 'vitest'
import { seasonFitAfterUndo, undoSeasonFitWarning } from '@/lib/guillotine/undoSeasonFit'
import type { GuillotineAdvanced } from '@/lib/guillotine/chopSchedule'

const advanced = (overrides: Record<number, number> = {}): GuillotineAdvanced =>
  ({ steps: [], overrides, immunity: 'off', faab: 'keep' }) as unknown as GuillotineAdvanced
const base = { endWeek: 17, baseChops: 1, advanced: advanced(), threshold: 1, finalPeriods: 0, periodWeeks: 1, stillReturning: 0 }

describe('the season after an undone chop', () => {
  it('🛑 says the season ends a team short when the schedule had no spare week', () => {
    // 12 alive again after week 6 is undone; weeks 7..17 are 11 chops: 1 left. Fits exactly.
    expect(seasonFitAfterUndo({ ...base, aliveAfterUndo: 12, undoneWeek: 6 })).toEqual({ fits: true })
    // 13 alive: 11 chops leave 2.
    const fit = seasonFitAfterUndo({ ...base, aliveAfterUndo: 13, undoneWeek: 6 })
    expect(fit).toEqual({ fits: false, survivorsAtEnd: 2, endWeek: 17, target: 1 })
    expect(undoSeasonFitWarning(fit, 6)).toContain('2 teams still alive after week 17')
    expect(undoSeasonFitWarning(fit, 6, 'es')).toContain('2 equipos')
  })

  it('a double-chop week later in the schedule absorbs the undo', () => {
    expect(seasonFitAfterUndo({ ...base, aliveAfterUndo: 13, undoneWeek: 6, advanced: advanced({ 10: 2 }) })).toEqual({ fits: true })
  })

  it('a team still due back through Redemption counts against the weeks left', () => {
    expect(seasonFitAfterUndo({ ...base, aliveAfterUndo: 12, undoneWeek: 6, stillReturning: 1 })).toMatchObject({ fits: false, survivorsAtEnd: 2 })
  })

  it('a Final 4 needs its three weeks after the last chop', () => {
    const final4 = { ...base, threshold: 4, finalPeriods: 3 }
    // 8 alive after week 9: chops in 10..13 reach 4, the final plays 14..16. Fits.
    expect(seasonFitAfterUndo({ ...final4, aliveAfterUndo: 8, undoneWeek: 9 })).toEqual({ fits: true })
    const fit = seasonFitAfterUndo({ ...final4, aliveAfterUndo: 10, undoneWeek: 9 })
    expect(fit.fits).toBe(false)
    expect(undoSeasonFitWarning(fit, 9)).toMatch(/final no longer fits|still alive/)
  })

  it('[control] says nothing when the season still fits, or the field is already at its end', () => {
    expect(undoSeasonFitWarning({ fits: true }, 6)).toBeNull()
    expect(seasonFitAfterUndo({ ...base, aliveAfterUndo: 1, undoneWeek: 16 })).toEqual({ fits: true })
  })
})
