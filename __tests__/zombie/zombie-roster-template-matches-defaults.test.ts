import { describe, expect, it } from 'vitest'
import { resolveFormatRosterDefaults } from '@/lib/league/roster-defaults'
import { resolveNflRosterTemplate } from '@/lib/nfl-roster/NflRosterTemplates'
import { resolveNcaafRosterTemplate } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'

/**
 * A new Zombie league gets two roster layouts: the format defaults (draft rounds, rosterSettings) and the roster
 * engine's `zombie` template, which bootstrap SAVES as the league's layout (applyDefault*RosterOnCreate) and
 * which the lineup and draft then read. Until 2026-12-12 the NFL template was an 11-seat QB/RB/WR/TE roster
 * against an 8-round draft for 4 FLEX + 1 Superflex + 3 bench — the rules doc's roster.
 */
function layout(slots: Record<string, number>) {
  return Object.fromEntries(Object.entries(slots).filter(([, n]) => n > 0))
}
function fromDefaults(sport: string) {
  const d = resolveFormatRosterDefaults({ sport, formatId: 'zombie' })
  return layout({ ...d.starterSlots, BN: d.benchSlots })
}

describe('the saved Zombie roster is the rules roster', () => {
  it('NFL: 4 FLEX, 1 Superflex, 3 bench', () => {
    expect(layout(resolveNflRosterTemplate('zombie').slots)).toEqual({ FLEX: 4, SUPERFLEX: 1, BN: 3 })
    expect(layout(resolveNflRosterTemplate('zombie').slots)).toEqual(fromDefaults('NFL'))
  })

  it('NCAAF matches its defaults too', () => {
    expect(layout(resolveNcaafRosterTemplate('zombie').slots)).toEqual(fromDefaults('NCAAF'))
  })

  it('NCAAB already matched, and still does', () => {
    expect(layout(resolveNcaabRosterTemplate('zombie').slots)).toEqual(fromDefaults('NCAAB'))
  })

  it('NFL seats equal the 8 draft rounds', () => {
    const seats = Object.values(resolveNflRosterTemplate('zombie').slots).reduce((a, b) => a + b, 0)
    expect(seats).toBe(8)
    expect(resolveFormatRosterDefaults({ sport: 'NFL', formatId: 'zombie' }).rosterSize).toBe(8)
  })
})
