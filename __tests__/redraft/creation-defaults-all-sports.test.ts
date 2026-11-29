/**
 * 2026-11-29 (owner): a new league starts on the usual default build in every sport; anything else
 * (Superflex, extra UTIL…) is the commissioner's choice in Settings afterwards. Measured that day:
 * NCAAB and soccer were created with a layout the lineup rules and the Settings editor did not share,
 * NCAAB drafted 12 rounds for 13 spots, both lacked the redraft FAAB $100 default, and soccer's rules
 * rejected every Rolling Insights player ("Defender", "Goalkeeper"…).
 */
import { describe, expect, it } from 'vitest'

import { resolveFormatRosterDefaults } from '@/lib/league/roster-defaults'
import { getRedraftSportConfig } from '@/lib/redraft/sportConfig'
import { getDraftDefaults, getWaiverDefaults } from '@/lib/sport-defaults/SportDefaultsRegistry'
import { resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { resolveSoccerRosterTemplate } from '@/lib/soccer-roster/SoccerRosterTemplates'
import { validateRedraftLineup } from '@/lib/redraft/lineupValidation'

const SPORTS = ['NFL', 'NCAAF', 'NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER'] as const
// Spellings of one slot across the creation and lineup code.
const ALIAS: Record<string, string> = { FLEX: 'FLX', DST: 'DEF', GKP: 'GK' }
const canon = (slots: Record<string, number>) => Object.fromEntries(Object.entries(slots).map(([k, n]) => [ALIAS[k] ?? k, n]))
const counts = (list: string[]) => list.reduce<Record<string, number>>((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {})

describe('a new redraft league is created on the default build', () => {
  it.each(SPORTS)('%s: creation writes the layout the lineup rules enforce', (sport) => {
    const created = resolveFormatRosterDefaults({ sport, formatId: 'redraft' })
    const rules = getRedraftSportConfig(sport as never) as { starterSlots: string[]; benchSlots: number; irSlots: number }
    expect(canon(created.starterSlots)).toEqual(counts(rules.starterSlots))
    expect([created.benchSlots, created.irSlots]).toEqual([rules.benchSlots, rules.irSlots])
  })

  it.each(['NFL', 'NCAAF'])('%s: no Superflex in the default build', (sport) => {
    const created = resolveFormatRosterDefaults({ sport, formatId: 'redraft' })
    expect(Object.keys(created.starterSlots).filter((k) => /^(SF|SUPER_?FLEX)$/i.test(k))).toEqual([])
  })

  it.each(SPORTS)('%s: one draft round per draftable spot', (sport) => {
    const created = resolveFormatRosterDefaults({ sport, formatId: 'redraft' })
    const starters = Object.values(created.starterSlots).reduce((a, b) => a + b, 0)
    expect(getDraftDefaults(sport as never, 'redraft').rounds_default).toBe(starters + created.benchSlots)
  })

  it.each(SPORTS)('%s: FAAB with a $100 budget and a waiver run', (sport) => {
    const w = getWaiverDefaults(sport as never, 'redraft')
    expect([w.waiver_type, w.FAAB_budget_default]).toEqual(['faab', 100])
    expect((w.processing_days ?? []).length).toBeGreaterThan(0)
  })

  it('NCAAB and soccer match the Settings editor’s redraft templates', () => {
    const n = resolveNcaabRosterTemplate('redraft').slots
    expect(resolveFormatRosterDefaults({ sport: 'NCAAB', formatId: 'redraft' })).toMatchObject({
      starterSlots: { G: n.G, F: n.F, C: n.C, UTIL: n.UTIL }, benchSlots: n.BN, irSlots: n.IL,
    })
    const s = resolveSoccerRosterTemplate('redraft').slots
    expect(resolveFormatRosterDefaults({ sport: 'SOCCER', formatId: 'redraft' })).toMatchObject({
      starterSlots: { GKP: s.GK, DEF: s.DEF, MID: s.MID, FWD: s.FWD }, benchSlots: s.BN, irSlots: s.IR,
    })
  })

  it('soccer lineups accept the feed’s full-word positions, in a GK or GKP slot', () => {
    const pl = (id: string, position: string, slotType: string) => ({ playerId: id, playerName: id, position, slotType })
    const players = [
      pl('gk', 'Goalkeeper', 'GKP'), pl('d1', 'Defender', 'DEF'), pl('d2', 'DEF', 'DEF'), pl('d3', 'CB', 'DEF'),
      pl('m1', 'Midfielder', 'MID'), pl('m2', 'MID', 'MID'), pl('m3', 'Midfielder', 'MID'), pl('m4', 'CM', 'MID'),
      pl('f1', 'Forward', 'FWD'), pl('f2', 'FWD', 'FWD'), pl('f3', 'ST', 'FWD'), pl('x', 'Goalkeeper', 'DEF'),
    ]
    const r = (validateRedraftLineup as (i: unknown) => { issues: Array<{ code: string; playerId?: string }> })({ sport: 'SOCCER', players, week: 1 })
    expect(r.issues.filter((i) => i.code === 'starter_position_ineligible').map((i) => i.playerId)).toEqual(['x'])
  })
})
