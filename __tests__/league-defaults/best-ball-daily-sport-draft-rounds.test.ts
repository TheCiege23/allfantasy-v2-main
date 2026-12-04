/**
 * Best ball NBA / NHL / MLB: the draft must fill every seat a team plays from (starters + bench) and
 * nothing it cannot (IL / IR / NA / taxi). The roster a best ball league is actually given is the
 * sport's `best_ball` template — `createDefaultLeagueRosterConfig(leagueId, sport, 'best_ball')`
 * installs it at bootstrap — so the expected count is computed from that template here, by the same
 * rule the draft room applies (lib/draft/draftSettingsPolicy.computeDraftRoundsFromSlots), not typed
 * in. Before the fix these sports fell to the generic registry: 13 / 17 / 24 rounds.
 */
import { describe, expect, it } from 'vitest'
import { getLeagueDefaults } from '@/lib/league-defaults/getLeagueDefaults'
import { computeDraftRoundsFromSlots } from '@/lib/draft/draftSettingsPolicy'
import { NBA_SLOT_MAP, resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import { NHL_SLOT_MAP, resolveNhlRosterTemplate } from '@/lib/nhl-roster/NhlRosterTemplates'
import { MLB_SLOT_MAP, resolveMlbRosterTemplate } from '@/lib/mlb-roster/MlbRosterTemplates'
import { NCAAB_SLOT_MAP, resolveNcaabRosterTemplate } from '@/lib/ncaab-roster/NcaabRosterTemplates'
import { SOCCER_SLOT_MAP, resolveSoccerRosterTemplate } from '@/lib/soccer-roster/SoccerRosterTemplates'
import { NFL_SLOT_MAP, resolveNflRosterTemplate } from '@/lib/nfl-roster/NflRosterTemplates'
import { NCAAF_SLOT_MAP, resolveNcaafRosterTemplate } from '@/lib/ncaaf-roster/NcaafRosterTemplates'

/** The template as the draft room sees it: one row per slot, bench/reserve by the slot's category. */
function draftRoomRounds(slots: Record<string, number>, map: ReadonlyMap<string, { category: string }>): number {
  const rows = Object.entries(slots).map(([slotName, count]) => {
    const category = map.get(slotName)?.category
    return {
      slotName,
      starterCount: category === 'bench' || category === 'reserve' ? 0 : count,
      benchCount: category === 'bench' ? count : 0,
      reserveCount: category === 'reserve' ? count : 0,
      taxiCount: 0,
      devyCount: 0,
    }
  })
  return computeDraftRoundsFromSlots(rows, false).rounds
}

const CASES = [
  ['NBA', resolveNbaRosterTemplate('best_ball'), NBA_SLOT_MAP, 17],
  ['NHL', resolveNhlRosterTemplate('best_ball'), NHL_SLOT_MAP, 22],
  ['MLB', resolveMlbRosterTemplate('best_ball'), MLB_SLOT_MAP, 33],
  // NCAAB drafted 13 into 17 seats and SOCCER 15 into 20 before 2026-12-03 (registry default).
  ['NCAAB', resolveNcaabRosterTemplate('best_ball'), NCAAB_SLOT_MAP, 17],
  ['SOCCER', resolveSoccerRosterTemplate('best_ball'), SOCCER_SLOT_MAP, 20],
] as const

describe('best ball draft rounds — the sports without a best ball contract', () => {
  for (const [sport, template, map, measured] of CASES) {
    it(`${sport}: the best ball template is the one installed, and its playable seats are ${measured}`, () => {
      expect(template.key).toBe('best_ball')
      expect(draftRoomRounds(template.slots, map)).toBe(measured)
    })

    it(`${sport}: a best ball league drafts exactly its starters + bench (${measured} rounds)`, () => {
      for (const draftType of ['snake', 'linear', 'auction'] as const) {
        const defaults = getLeagueDefaults({ sport, format: 'best_ball', draftType, managerCount: 12, scoringPreset: '' })
        expect(defaults.draftSettings.rounds).toBe(draftRoomRounds(template.slots, map))
      }
    })
  }

  it('[control] redraft in those sports keeps its own length (13 / 17 / 24)', () => {
    const rounds = (['NBA', 'NHL', 'MLB'] as const).map(
      (sport) => getLeagueDefaults({ sport, format: 'redraft', draftType: 'snake', managerCount: 12, scoringPreset: '' }).draftSettings.rounds,
    )
    expect(rounds).toEqual([13, 17, 24])
  })

  it('NFL and NCAAF: the contract rounds equal the installed template playable seats', () => {
    // NFL's template held 21 seats (BN 12) against an 18-round draft: three seats nothing could fill.
    expect(draftRoomRounds(resolveNflRosterTemplate('best_ball').slots, NFL_SLOT_MAP)).toBe(18)
    expect(draftRoomRounds(resolveNcaafRosterTemplate('best_ball').slots, NCAAF_SLOT_MAP)).toBe(16)
  })

  it('[control] NFL and NCAAF best ball draft lengths are unchanged (18 / 16)', () => {
    expect(getLeagueDefaults({ sport: 'NFL', format: 'best_ball', draftType: 'snake', managerCount: 12, scoringPreset: '' }).draftSettings.rounds).toBe(18)
    expect(getLeagueDefaults({ sport: 'NCAAF', format: 'best_ball', draftType: 'snake', managerCount: 12, scoringPreset: '' }).draftSettings.rounds).toBe(16)
  })
})
