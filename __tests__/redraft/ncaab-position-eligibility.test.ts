/**
 * 2026-11-29: college basketball players are listed G, F or C (21,667 of 21,995 Rolling Insights rows in
 * production), but the redraft config was a copy of NBA's — PG, SG, SF, PF, C, and a UTIL that took only
 * PG/SG/SF/PF/C. A guard or forward could start nowhere but a G or F slot, and a default lineup could not be
 * filled. These run the real validator.
 */
import { describe, expect, it } from 'vitest'
import { allowedPositionsForSlot, validateRedraftLineup } from '@/lib/redraft/lineupValidation'
import { getRedraftSportConfig } from '@/lib/redraft/sportConfig'
import { resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'

const p = (id: string, position: string, slotType: string) => ({ playerId: id, playerName: id, position, slotType })
// A league that kept NBA-style slots (the old default), as its saved roster layout.
const NBA_STYLE = resolveRedraftRosterConfig('NCAAB', { roster: { config: { sections: [{ key: 'primary', slots: { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, UTIL: 2, BN: 4 } }] } } })
const codes = (players: ReturnType<typeof p>[], rosterConfig?: typeof NBA_STYLE) =>
  ((validateRedraftLineup as any)({ sport: 'NCAAB', players, week: 1, rosterConfig }).issues as Array<{ code: string; playerId?: string }>)
    .filter((i) => i.code === 'starter_position_ineligible').map((i) => i.playerId)

describe('college basketball positions', () => {
  it('the default lineup is the roster editor’s college template: 2 G, 2 F, C, 3 UTIL, 5 BN, 2 IL', () => {
    const cfg = getRedraftSportConfig('NCAAB')
    expect(cfg.starterSlots).toEqual(['G', 'G', 'F', 'F', 'C', 'UTIL', 'UTIL', 'UTIL'])
    expect(cfg.benchSlots).toBe(resolveNcaabRosterTemplate('redraft').slots.BN)
    expect(cfg.irSlots).toBe(resolveNcaabRosterTemplate('redraft').slots.IL)
  })

  it('UTIL takes a guard, a forward and a center', () => {
    expect(allowedPositionsForSlot('NCAAB', 'UTIL')).toEqual(expect.arrayContaining(['G', 'F', 'C']))
  })

  it('a full lineup of G, F and C players is legal', () => {
    expect(codes([
      p('g1', 'G', 'G'), p('g2', 'G', 'G'), p('f1', 'F', 'F'), p('f2', 'F', 'F'), p('c1', 'C', 'C'),
      p('g3', 'G', 'UTIL'), p('f3', 'F', 'UTIL'), p('c2', 'C', 'UTIL'),
    ])).toEqual([])
  })

  it('a league that kept NBA-style slots seats its G and F players at UTIL (PG/SG/SF/PF stay exact)', () => {
    expect(NBA_STYLE.starterCapacities.get('UTIL')).toBe(2)
    expect(codes([p('g3', 'G', 'UTIL'), p('f3', 'F', 'UTIL'), p('pg', 'PG', 'PG')], NBA_STYLE)).toEqual([])
  })

  it('still refuses a player in a slot he cannot play', () => {
    expect(codes([p('c1', 'C', 'G'), p('g1', 'G', 'C')])).toEqual(['c1', 'g1'])
    // A listed G is not invented into a point guard.
    expect(codes([p('g1', 'G', 'PG'), p('f1', 'F', 'PF')], NBA_STYLE)).toEqual(['g1', 'f1'])
  })
})
