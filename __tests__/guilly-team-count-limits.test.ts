import { describe, it, expect } from 'vitest'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { getDefaultScoringPresetId } from '@/lib/league-creation-preset/scoring-presets'
import { guillotineNeedsDoubleElimination, guillotineTeamCountOptions } from '@/lib/guillotine/teamCountLimits'
import { getTeamCountOptions } from '@/lib/create-league-v2/rules-engine'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'

const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const
const ALL = Array.from({ length: 32 }, (_, i) => i + 4) // 4..35
// A pro sport stops at its real league (owner's rule, 2026-11-22): NFL and NHL 32 teams, NBA and MLB 30.
const REAL_LEAGUE: Record<string, number> = { NFL: 32, NBA: 30, MLB: 30, NHL: 32 }
const offered = (sport: string) => ALL.filter((n) => n <= (REAL_LEAGUE[sport] ?? 35))
// Soccer creation is refused before the team count is read (soccerPipeline gate), so the
// accept/refuse checks below cover the six sports a Guilly league can be created in.
const CREATABLE = SPORTS.filter((s) => s !== 'SOCCER')
/** The live create path: POST /api/leagues validates with validateCreatePayload. */
const createGuilly = (sport: string, teamCount: number) =>
  validateCreatePayload({
    sport,
    teamCount,
    concept: 'guillotine',
    draftType: 'snake',
    scoringPreset: getDefaultScoringPresetId({ sport, leagueType: 'guillotine', idpSelected: false } as never),
    leagueName: 'Guilly size check',
  } as never)

describe('Guilly team counts: 4–27 single elimination, up to 35 with double-elimination weeks', () => {
  it('offers every count from 4 through 35', () => {
    expect(guillotineTeamCountOptions()).toEqual(ALL)
  })

  it.each(SPORTS)('%s: the wizard and the create catalog offer 4 through 35, or through the real league', (sport) => {
    expect(getTeamCountOptions(sport, 'guillotine')).toEqual(offered(sport))
    expect(LEAGUE_CREATE_OPTIONS_CATALOG_V1.teamCountOptionsByConceptSport.guillotine?.[sport]).toEqual(offered(sport))
  })

  it('creates a 4-team NHL Guilly league (the reported bug)', () => {
    expect(createGuilly('NHL', 4).ok).toBe(true)
  })

  it.each(CREATABLE)('%s: creating accepts 4, 27 and its largest size; refuses 3 and one past it', (sport) => {
    const max = REAL_LEAGUE[sport] ?? 35
    for (const teamCount of [4, 27, max]) {
      expect(createGuilly(sport, teamCount).ok, `${sport} ${teamCount} teams`).toBe(true)
    }
    for (const teamCount of [3, max + 1]) {
      expect(createGuilly(sport, teamCount).ok, `${sport} ${teamCount} teams`).toBe(false)
    }
  })

  it('needs double-elimination weeks only past 27 teams', () => {
    expect(guillotineNeedsDoubleElimination(27)).toBe(false)
    expect(guillotineNeedsDoubleElimination(28)).toBe(true)
  })
})
