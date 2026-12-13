import { describe, expect, it } from 'vitest'
import { resolveFormatRosterDefaults } from '@/lib/league/roster-defaults'
import { resolveNflRosterTemplate } from '@/lib/nfl-roster/NflRosterTemplates'
import { resolveNcaafRosterTemplate } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import { resolveMlbRosterTemplate } from '@/lib/mlb-roster/MlbRosterTemplates'
import { resolveNhlRosterTemplate } from '@/lib/nhl-roster/NhlRosterTemplates'
import { getLeagueDefaults } from '@/lib/league-defaults/getLeagueDefaults'
import { getZombieSportConfig } from '@/lib/zombie/sportRulesConfig'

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

/*
 * NBA, MLB and NHL: the owner chose the saved templates (2026-12-12). Until then four places disagreed. The
 * create flow listed 8 / 8 / 9 seats (NHL with an `F` slot its lineup engine lacks), the rules page 14 / 16 / 14
 * with FLEX and Superflex spots these leagues never get, and the draft ran the sport's generic 13 / 24 / 17
 * rounds into 14 / 22 / 17 seats.
 */
describe('NBA, MLB and NHL Zombie: one roster everywhere, the saved template', () => {
  const sports = [
    { sport: 'NBA', slots: () => resolveNbaRosterTemplate('zombie').slots, seats: 14 },
    { sport: 'MLB', slots: () => resolveMlbRosterTemplate('zombie').slots, seats: 22 },
    { sport: 'NHL', slots: () => resolveNhlRosterTemplate('zombie').slots, seats: 17 },
  ]

  it.each(sports)('$sport: the create-flow default is the template', ({ sport, slots, seats }) => {
    expect(fromDefaults(sport)).toEqual(layout(slots()))
    expect(resolveFormatRosterDefaults({ sport, formatId: 'zombie' }).rosterSize).toBe(seats)
  })

  it.each(sports)('$sport: a new league drafts one round per seat and saves that roster', ({ sport, slots, seats }) => {
    const d = getLeagueDefaults({ sport, format: 'zombie', draftType: 'snake', managerCount: 12 } as never) as unknown as {
      draftSettings: { rounds: number }
      rosterSettings: { starter_slots: Record<string, number>; benchSlots: number }
    }
    expect(d.draftSettings.rounds).toBe(seats)
    expect(layout({ ...d.rosterSettings.starter_slots, BN: d.rosterSettings.benchSlots })).toEqual(layout(slots()))
  })

  it.each(sports)('$sport: the rules page states the same roster', ({ sport, slots, seats }) => {
    const cfg = getZombieSportConfig(sport)
    const { BN, ...starters } = layout(slots())
    expect({ rosterSize: cfg.rosterSize, starterCount: cfg.starterCount, benchCount: cfg.benchCount, irSlots: cfg.irSlots })
      .toEqual({ rosterSize: seats, starterCount: seats - BN, benchCount: BN, irSlots: 0 })
    const counted: Record<string, number> = {}
    for (const p of cfg.positions) counted[p] = (counted[p] ?? 0) + 1
    expect(counted).toEqual(starters)
  })

  it('NHL no longer offers an F slot, which its lineup engine does not have', () => {
    const d = resolveFormatRosterDefaults({ sport: 'NHL', formatId: 'zombie' })
    expect(d.starterSlots.F).toBeUndefined()
    expect(d.flexDefinitions).toEqual([{ slotName: 'UTIL', allowedPositions: ['C', 'LW', 'RW', 'D'] }])
  })
})
