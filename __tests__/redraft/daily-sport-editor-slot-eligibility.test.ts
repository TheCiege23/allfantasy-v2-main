/**
 * 2026-12-15: lineup eligibility for NBA / NHL / MLB came only from the DEFAULT layout's flex slots, so a slot
 * the roster editor offers but the default layout does not use (NBA SUPER_UTIL, NHL SKT, MLB DH…) accepted
 * nobody. A returning Guilly team in a UTIL x4 + SUPER_UTIL league came out of its re-entry draft starting
 * four of five. MLB SP / RP seats took only their own code while the pool lists pitchers as plain P.
 * These run the real eligibility, the real validator and the real re-entry lineup planner.
 */
import { describe, expect, it } from 'vitest'
import { allowedPositionsForSlot, validateRedraftLineup } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { planReentryLineup } from '@/lib/guillotine/reentryAutoLineup'
import { NBA_ROSTER_SLOTS } from '@/lib/nba-roster/NbaRosterTemplates'
import { NHL_ROSTER_SLOTS } from '@/lib/nhl-roster/NhlRosterTemplates'
import { MLB_ROSTER_SLOTS } from '@/lib/mlb-roster/MlbRosterTemplates'

const ALL_NBA = ['PG', 'SG', 'SF', 'PF', 'C']
/** A seat's eligibility without the seat's own name, which is kept only so nothing accepted before is refused. */
const playable = (sport: string, slot: string) => allowedPositionsForSlot(sport, slot).filter((p) => p !== slot)

describe('a roster-editor slot is answerable by the lineup rules', () => {
  it('NBA: Super Utility and the four position flexes take the players the editor says they take', () => {
    expect(allowedPositionsForSlot('NBA', 'SUPER_UTIL')).toEqual(expect.arrayContaining(ALL_NBA))
    expect(playable('NBA', 'FLEX_PG_SG')).toEqual(['PG', 'SG'])
    expect(playable('NBA', 'FLEX_SF_PF')).toEqual(['SF', 'PF'])
    expect(playable('NBA', 'FLEX_G_F')).toEqual(['PG', 'SG', 'SF', 'PF'])
    expect(playable('NBA', 'FLEX_F_C')).toEqual(['SF', 'PF', 'C'])
  })

  it('NHL: Winger, Skater and the three flexes', () => {
    expect(playable('NHL', 'W')).toEqual(['LW', 'RW'])
    expect(playable('NHL', 'SKT')).toEqual(['C', 'LW', 'RW', 'D'])
    expect(playable('NHL', 'FLEX_CW')).toEqual(['C', 'LW', 'RW'])
    expect(playable('NHL', 'FLEX_LW_RW')).toEqual(['LW', 'RW'])
    expect(playable('NHL', 'FLEX_FD')).toEqual(['C', 'LW', 'RW', 'D'])
  })

  it('MLB: Hitter, DH and the split outfield seats', () => {
    expect(allowedPositionsForSlot('MLB', 'H')).toEqual(expect.arrayContaining(['C', '1B', 'SS', 'OF', 'DH']))
    expect(allowedPositionsForSlot('MLB', 'DH')).toEqual(expect.arrayContaining(['C', '1B', 'SS', 'OF', 'DH']))
    expect(allowedPositionsForSlot('MLB', 'LF')).toEqual(['LF', 'OF'])
    expect(allowedPositionsForSlot('MLB', 'CF')).toEqual(['CF', 'OF'])
    expect(allowedPositionsForSlot('MLB', 'RF')).toEqual(['RF', 'OF'])
    expect(allowedPositionsForSlot('MLB', 'H')).not.toContain('SP')
  })

  it('MLB: a pitcher listed only as P fits a starter or a reliever seat', () => {
    expect(allowedPositionsForSlot('MLB', 'SP')).toEqual(['SP', 'P'])
    expect(allowedPositionsForSlot('MLB', 'RP')).toEqual(['RP', 'P'])
    expect(allowedPositionsForSlot('MLB', 'P')).toEqual(['SP', 'RP', 'P'])
  })

  it('no playable editor slot in the three sports is left accepting nobody but its own name', () => {
    for (const [sport, slots] of [['NBA', NBA_ROSTER_SLOTS], ['NHL', NHL_ROSTER_SLOTS], ['MLB', MLB_ROSTER_SLOTS]] as const) {
      for (const slot of slots) {
        if (slot.category !== 'offense' && slot.category !== 'flex') continue
        const allowed = allowedPositionsForSlot(sport, slot.key)
        for (const position of slot.eligiblePositions) {
          expect(allowed, `${sport} ${slot.key} should take ${position}`).toContain(position)
        }
      }
    }
  })

  it('football: the position-pair flexes and the grouped defender seats', () => {
    for (const sport of ['NFL', 'NCAAF']) {
      expect(allowedPositionsForSlot(sport, 'FLEX_WR_RB')).toEqual(['WR', 'RB'])
      expect(allowedPositionsForSlot(sport, 'FLEX_WR_TE')).toEqual(['WR', 'TE'])
      expect(allowedPositionsForSlot(sport, 'DL')).toEqual(expect.arrayContaining(['DE', 'DT', 'DL']))
      expect(allowedPositionsForSlot(sport, 'LB')).toEqual(expect.arrayContaining(['LB', 'ILB', 'OLB']))
      expect(allowedPositionsForSlot(sport, 'DB')).toEqual(expect.arrayContaining(['CB', 'S', 'DB']))
      expect(allowedPositionsForSlot(sport, 'IDP_FLEX')).toEqual(expect.arrayContaining(['DE', 'DT', 'LB', 'OLB', 'CB', 'S']))
      // Control: the existing flex seats are untouched, and no offensive player fits a defender seat.
      expect(allowedPositionsForSlot(sport, 'FLEX')).toEqual(['RB', 'WR', 'TE'])
      expect(allowedPositionsForSlot(sport, 'SUPERFLEX')).toEqual(['QB', 'RB', 'WR', 'TE'])
      expect(allowedPositionsForSlot(sport, 'IDP_FLEX')).not.toContain('WR')
      expect(allowedPositionsForSlot(sport, 'FLEX_WR_RB')).not.toContain('TE')
    }
  })

  it('still refuses a player in a seat he cannot play', () => {
    // Control: the eligibility added here is not "everyone fits everywhere".
    expect(allowedPositionsForSlot('NBA', 'PG')).toEqual(['PG'])
    expect(allowedPositionsForSlot('NBA', 'FLEX_PG_SG')).not.toContain('C')
    expect(allowedPositionsForSlot('NHL', 'W')).not.toContain('D')
    expect(allowedPositionsForSlot('NHL', 'SKT')).not.toContain('G')
    expect(allowedPositionsForSlot('MLB', 'SP')).not.toContain('C')
    expect(allowedPositionsForSlot('MLB', 'H')).not.toContain('P')
  })
})

describe('the league that hit it: four UTIL and one Super Utility', () => {
  const settings = { roster: { config: { sections: [{ key: 'primary', slots: { UTIL: 4, SUPER_UTIL: 1, BN: 4, IL: 1 } }] } } }
  const rosterConfig = resolveRedraftRosterConfig('NBA', settings)

  it('reads five starting seats', () => {
    expect(rosterConfig.starterCapacities.get('UTIL')).toBe(4)
    expect(rosterConfig.starterCapacities.get('SUPER_UTIL')).toBe(1)
  })

  it('the re-entry lineup fills all five seats from the first five picks', () => {
    const picks = ['C', 'PG', 'PF', 'SG', 'SF', 'PG', 'PF', 'C', 'SF']
    const rows = picks.map((position, i) => ({
      id: `pick-${i + 1}`,
      position,
      slotType: 'BENCH',
      isLocked: false,
      addedAt: new Date(Date.UTC(2026, 11, 15, 18, 30, i)),
    }))
    const plan = planReentryLineup('NBA', rosterConfig.starterCapacities, rows)
    const seated = [...plan.entries()].filter(([, slot]) => slot !== 'BENCH')
    expect(seated.map(([id]) => id).sort()).toEqual(['pick-1', 'pick-2', 'pick-3', 'pick-4', 'pick-5'])
    expect(seated.filter(([, slot]) => slot === 'UTIL')).toHaveLength(4)
    expect(seated.filter(([, slot]) => slot === 'SUPER_UTIL')).toHaveLength(1)
  })

  it('a player in the Super Utility seat is a legal starter', () => {
    const p = (id: string, position: string, slotType: string) => ({ playerId: id, playerName: id, position, slotType })
    const issues = ((validateRedraftLineup as any)({
      sport: 'NBA',
      week: 9,
      rosterConfig,
      players: [p('a', 'C', 'UTIL'), p('b', 'PG', 'UTIL'), p('c', 'PF', 'UTIL'), p('d', 'SG', 'UTIL'), p('e', 'SF', 'SUPER_UTIL')],
    }).issues as Array<{ code: string; playerId?: string; slotType?: string }>)
    expect(issues.filter((i) => i.code === 'starter_position_ineligible')).toEqual([])
    expect(issues.filter((i) => i.code === 'missing_starter_slot')).toEqual([])
  })
})
