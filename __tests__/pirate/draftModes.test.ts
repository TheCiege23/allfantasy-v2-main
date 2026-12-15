import { it, expect } from 'vitest'
import { getDraftTypeOptions, getScoringPresetOptionsForSelection } from '@/lib/create-league-v2/rules-engine'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { PIRATE_DEFAULT_TEAM_COUNT } from '@/lib/pirate/creation'

const sports = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const
for (const sport of sports) {
  it('offers and accepts all four Pirate draft modes in ' + sport, () => {
    const modes = getDraftTypeOptions('pirate', sport).map(o => o.id)
    expect(modes.sort()).toEqual(['auction', 'auto', 'offline', 'snake'])
    const scoringPreset = getScoringPresetOptionsForSelection({ leagueType: 'pirate', sport, idpSelected: false })[0].id
    const body = { concept: 'pirate', leagueName: 'Pirate test', ...(sport === 'SOCCER' ? { soccerPipeline: 'mls' } : {}), sport, scoringPreset, teamCount: PIRATE_DEFAULT_TEAM_COUNT[sport] }
    for (const draftType of modes) {
      const result = validateCreatePayload({ ...body, draftType })
      expect(result.ok, JSON.stringify(result)).toBe(true)
      if (sport === 'SOCCER') {
        expect(validateCreatePayload({ ...body, draftType, soccerPipeline: 'euro' }).ok).toBe(true)
      }
    }
    expect(validateCreatePayload({ ...body, draftType: 'team' }).ok).toBe(false)
  })
}
