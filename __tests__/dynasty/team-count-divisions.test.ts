/**
 * Divisions when a dynasty league's team count changes (lib/redraft/offseason/teamCountDivisions.ts): new teams join
 * the smallest division; removed teams leave theirs, and the commissioner's moves must leave the divisions within one
 * team of each other.
 */
import { describe, expect, it } from 'vitest'
import { divisionsAfterTeamCountChange } from '@/lib/redraft/offseason/teamCountDivisions'

const settings = (teamAssignments: Record<string, number>, count = 2) => ({ other: 1, division_config: { count, names: ['East', 'West', 'North'].slice(0, count), teamAssignments, rivalsTwice: true } })
const EIGHT = { a: 0, b: 0, c: 0, d: 0, e: 1, f: 1, g: 1, h: 1 }

describe('divisionsAfterTeamCountChange', () => {
  it('no divisions: nothing to change', () => {
    expect(divisionsAfterTeamCountChange({ settings: {}, teamIds: ['a', 'b'], added: ['x'] })).toEqual({ ok: true, settings: null })
  })

  it('🛑 adding: each new team goes to the division with the fewest, lowest first on a tie', () => {
    const out = divisionsAfterTeamCountChange({ settings: settings(EIGHT), teamIds: [...Object.keys(EIGHT), 'x', 'y', 'z'], added: ['x', 'y', 'z'] })
    if (!out.ok || !out.settings) throw new Error('expected a change')
    const a = (out.settings.division_config as { teamAssignments: Record<string, number> }).teamAssignments
    expect([a.x, a.y, a.z]).toEqual([0, 1, 0])
    expect(out.settings.other).toBe(1)
    expect((out.settings.division_config as { rivalsTwice: boolean }).rivalsTwice).toBe(true)
  })

  it('🛑 removing two teams from one division leaves 2 + 4: refused, naming the sizes it needs', () => {
    const out = divisionsAfterTeamCountChange({ settings: settings(EIGHT), teamIds: ['c', 'd', 'e', 'f', 'g', 'h'], removed: ['a', 'b'] })
    expect(out).toEqual({ ok: false, error: expect.stringMatching(/Move teams so they are 3 \+ 3/) })
  })

  it('…and the commissioner moving one team West→East balances it', () => {
    const out = divisionsAfterTeamCountChange({ settings: settings(EIGHT), teamIds: ['c', 'd', 'e', 'f', 'g', 'h'], removed: ['a', 'b'], moves: { e: 0 } })
    if (!out.ok || !out.settings) throw new Error('expected a change')
    expect((out.settings.division_config as { teamAssignments: Record<string, number> }).teamAssignments).toEqual({ c: 0, d: 0, e: 0, f: 1, g: 1, h: 1 })
  })

  it('too few teams for the number of divisions, a move to a missing division, or a team not in the league: refused', () => {
    const three = settings({ a: 0, b: 0, c: 1, d: 1, e: 2, f: 2 }, 3)
    expect(divisionsAfterTeamCountChange({ settings: three, teamIds: ['a', 'b', 'c', 'd', 'e'], removed: ['f'] }))
      .toEqual({ ok: false, error: expect.stringMatching(/3 divisions need at least 6 teams/) })
    expect(divisionsAfterTeamCountChange({ settings: settings(EIGHT), teamIds: Object.keys(EIGHT), moves: { a: 5 } }))
      .toEqual({ ok: false, error: expect.stringMatching(/does not exist/) })
    expect(divisionsAfterTeamCountChange({ settings: settings(EIGHT), teamIds: Object.keys(EIGHT), moves: { zz: 0 } }))
      .toEqual({ ok: false, error: expect.stringMatching(/not in this league/) })
  })
})
