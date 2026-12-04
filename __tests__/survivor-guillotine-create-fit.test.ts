import { describe, expect, it } from 'vitest'
import { buildSGSchedule, defaultSGConfig, parseSGLiveConfig } from '@/lib/survivor-guillotine/config'
import {
  fitSGConfigForCreate,
  resolveSGCreateConfig,
  sgCreateTeamCounts,
  SG_CREATE_DEFAULT_TEAMS,
} from '@/lib/survivor-guillotine/createFit'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'

const finalists = (config: NonNullable<ReturnType<typeof fitSGConfigForCreate>>) => {
  const { periods, errors } = buildSGSchedule(config)
  expect(errors).toEqual([])
  return periods[periods.length - 1]!.teamsEntering
}

describe('Survivor Guilly create fit', () => {
  it('fits the default 22-team season to the unchanged default rules', () => {
    expect(SG_CREATE_DEFAULT_TEAMS).toBe(22)
    expect(fitSGConfigForCreate('NFL', 22)).toEqual(defaultSGConfig('NFL'))
    expect(fitSGConfigForCreate('NBA', 22)).toEqual(defaultSGConfig('NBA'))
  })

  it('offers every count 8–32 for NFL and NHL and 8–30 for NBA and MLB, each finishing with three finalists', () => {
    expect(sgCreateTeamCounts('NFL')).toEqual(Array.from({ length: 25 }, (_, i) => i + 8))
    expect(sgCreateTeamCounts('NBA')).toEqual(Array.from({ length: 23 }, (_, i) => i + 8))
    // MLB and NHL since 2026-12-02 (owner: "do 1"), capped at their club counts like NBA.
    expect(sgCreateTeamCounts('MLB')).toEqual(Array.from({ length: 23 }, (_, i) => i + 8))
    expect(sgCreateTeamCounts('NHL')).toEqual(Array.from({ length: 25 }, (_, i) => i + 8))
    for (const sport of ['NFL', 'NBA', 'MLB', 'NHL'] as const) {
      for (const teamCount of sgCreateTeamCounts(sport)) {
        const config = fitSGConfigForCreate(sport, teamCount)!
        expect(config.teamCount).toBe(teamCount)
        expect(finalists(config)).toBe(3)
      }
    }
  })

  it('saves rules the setup page can load and re-save unchanged', () => {
    for (const teamCount of [8, 12, 19, 22, 27, 32]) {
      const config = fitSGConfigForCreate('NFL', teamCount, 3)!
      expect(() => parseSGLiveConfig(JSON.parse(JSON.stringify(config)))).not.toThrow()
    }
  })

  it('grows the Gauntlet for a big league and starts a small one later', () => {
    const big = fitSGConfigForCreate('NFL', 30)!
    expect(big.gauntletPeriods).toBe(11)
    expect(big.periodOverrides).toEqual({})
    const small = fitSGConfigForCreate('NFL', 12)!
    expect(small.gauntletPeriods).toBe(0)
    expect(Object.values(small.periodOverrides).every((mode) => mode === 'off')).toBe(true)
    expect(Object.keys(small.periodOverrides).map(Number)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('refuses a size no schedule can finish', () => {
    expect(fitSGConfigForCreate('NFL', 2)).toBeNull()
    expect(fitSGConfigForCreate('NFL', 22.5)).toBeNull()
  })
})

describe('Survivor Guilly create request', () => {
  const body = { concept: 'survivor_guillotine', sport: 'NFL', teamCount: 22, conceptSetup: {} }

  it('is a redraft shell tagged survivor_guillotine', () => {
    expect(normalizeConceptToFormat('survivor_guillotine')).toEqual({ formatId: 'redraft', aliasTags: ['survivor_guillotine'] })
    expect(normalizeConceptToFormat('SURVIVOR_GUILLOTINE')?.aliasTags).toEqual(['survivor_guillotine'])
  })

  it('leaves every other concept alone', () => {
    expect(resolveSGCreateConfig({ ...body, concept: 'guillotine' })).toEqual({ kind: 'not_sg' })
    expect(resolveSGCreateConfig({ ...body, concept: 'redraft' })).toEqual({ kind: 'not_sg' })
  })

  it('resolves rules with the chosen tribe count', () => {
    const result = resolveSGCreateConfig({ ...body, conceptSetup: { survivorGuillotineTribeCount: 4 } })
    expect(result.kind).toBe('ok')
    if (result.kind === 'ok') expect(result.config.tribeCount).toBe(4)
    const fallback = resolveSGCreateConfig(body)
    expect(fallback.kind === 'ok' && fallback.config.tribeCount).toBe(2)
  })

  it('refuses before any write: wrong sport, size or tribe count', () => {
    // Every sport the app has now runs Survivor Guilly; anything else is refused before any write.
    expect(resolveSGCreateConfig({ ...body, sport: 'CRICKET' })).toMatchObject({ kind: 'invalid', path: 'sport' })
    expect(resolveSGCreateConfig({ ...body, teamCount: 7 })).toMatchObject({ kind: 'invalid', path: 'teamCount' })
    expect(resolveSGCreateConfig({ ...body, teamCount: 33 })).toMatchObject({ kind: 'invalid', path: 'teamCount' })
    expect(resolveSGCreateConfig({ ...body, sport: 'NBA', teamCount: 31 })).toMatchObject({ kind: 'invalid', path: 'teamCount' })
    expect(resolveSGCreateConfig({ ...body, conceptSetup: { survivorGuillotineTribeCount: 5 } }))
      .toMatchObject({ kind: 'invalid', path: 'conceptSetup.survivorGuillotineTribeCount' })
  })

  it('is listed in the create catalog with the same sports and sizes the server accepts', () => {
    const catalog = LEAGUE_CREATE_OPTIONS_CATALOG_V1
    expect(catalog.concepts.some((concept) => concept.id === 'survivor_guillotine')).toBe(true)
    const sports = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER', 'NCAAF'] as const
    expect(catalog.allowedSportsByConcept.survivor_guillotine).toEqual([...sports])
    const points: Record<string, string[]> = {
      NFL: ['fb_half_ppr', 'fb_ppr', 'fb_espn_ppr', 'fb_sleeper_ppr', 'fb_standard'], NBA: ['nba_points'], MLB: ['mlb_points'],
      NHL: ['nhl_points'], NCAAB: ['ncaab_points'], SOCCER: ['soc_points'], NCAAF: ['ncaaf_half_ppr'],
    }
    for (const sport of sports) {
      expect(catalog.teamCountOptionsByConceptSport.survivor_guillotine?.[sport]).toEqual(sgCreateTeamCounts(sport))
      // Points only: a weekly chop needs one total.
      expect(catalog.allowedScoringPresetsByConceptSport.survivor_guillotine?.[sport]).toEqual(points[sport])
    }
    for (const sport of sports) {
      for (const teamCount of catalog.teamCountOptionsByConceptSport.survivor_guillotine![sport]!) {
        expect(resolveSGCreateConfig({ ...body, sport, teamCount }).kind).toBe('ok')
      }
    }
  })
})

describe('Survivor Guilly in MLB and NHL (owner, 2026-12-02: "do 1")', () => {
  it('🛑 a 22-team baseball or hockey league gets the full format: tribes, a three-period Gauntlet, a three-period merge', () => {
    for (const sport of ['MLB', 'NHL'] as const) {
      const config = fitSGConfigForCreate(sport, 22)!
      expect(config).toEqual(defaultSGConfig(sport))
      const modes = buildSGSchedule(config).periods.map((p) => p.mode)
      expect(modes.filter((m) => m === 'gauntlet')).toHaveLength(3)
      expect(modes.filter((m) => m === 'merged')).toHaveLength(3)
      expect(modes.at(-1)).toBe('final_three')
      expect(() => parseSGLiveConfig(JSON.parse(JSON.stringify(config)))).not.toThrow()
    }
  })

  it('capped player-games scoring stays a basketball rule', () => {
    expect(buildSGSchedule({ ...defaultSGConfig('MLB'), nbaScoring: 'capped_games' }).errors).toContain('Capped player-games scoring is for NBA leagues.')
    expect(buildSGSchedule({ ...defaultSGConfig('NBA'), nbaScoring: 'capped_games' }).errors).toEqual([])
  })
})

describe('Survivor Guilly in NCAAB, Soccer and NCAAF (owner, 2026-12-02: "do all 3")', () => {
  const body = { concept: 'survivor_guillotine', sport: 'NFL', teamCount: 22, conceptSetup: {} }
  it('🛑 college basketball and soccer get the full 17-period format at every size 8–32', () => {
    for (const sport of ['NCAAB', 'SOCCER'] as const) {
      expect(sgCreateTeamCounts(sport)).toEqual(Array.from({ length: 25 }, (_, i) => i + 8))
      expect(fitSGConfigForCreate(sport, 22)).toEqual(defaultSGConfig(sport))
      const modes = buildSGSchedule(defaultSGConfig(sport)).periods.map((p) => p.mode)
      expect([modes.length, modes.filter((m) => m === 'gauntlet').length, modes.filter((m) => m === 'merged').length]).toEqual([17, 3, 3])
    }
  })

  it('🛑 college football runs a 14-period season: 8–28 teams, a 22-team league is 4 tribal, 6 Gauntlet, 3 merged', () => {
    expect(sgCreateTeamCounts('NCAAF')).toEqual(Array.from({ length: 21 }, (_, i) => i + 8))
    const config = fitSGConfigForCreate('NCAAF', 22)!
    expect(config).toEqual(defaultSGConfig('NCAAF'))
    const modes = buildSGSchedule(config).periods.map((p) => p.mode)
    expect(modes).toHaveLength(14)
    expect(modes.filter((m) => m === 'match_play' || m === 'tribe_champion')).toHaveLength(4)
    expect(modes.filter((m) => m === 'gauntlet')).toHaveLength(6)
    expect(modes.filter((m) => m === 'merged')).toHaveLength(3)
    expect(modes.at(-1)).toBe('final_three')
    expect(() => parseSGLiveConfig(JSON.parse(JSON.stringify(config)))).not.toThrow()
  })

  it('a college football season cannot run past week 15, and a too-big league is told the real ceiling', () => {
    expect(buildSGSchedule({ ...defaultSGConfig('NCAAF'), championshipPeriod: 16 }).errors).toContain('College football scoring periods must finish within the 15-week season.')
    expect(resolveSGCreateConfig({ ...body, sport: 'NCAAF', teamCount: 30 })).toMatchObject({ kind: 'invalid', path: 'teamCount', message: 'Survivor Guilly needs 8–28 managers for NCAAF.' })
  })
})
