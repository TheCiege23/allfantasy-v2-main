import { afterEach, describe, expect, it, vi } from 'vitest'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { isAllowedDraftTypeFromCatalog } from '@/lib/league-creation/options-catalog'
import { getDefaultTeamCount, getDraftTypeOptions, getIdpDraftTypeOptions } from '@/lib/create-league-v2/rules-engine'
import { validateCreatePayload, normalizeDraftTypeForEngine } from '@/lib/league-creation/canonical/validateCreateLeague'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import type { LeagueTypeId } from '@/lib/league-creation-wizard/types'

describe('every active creation choice reaches the preset engine', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('accepts each offered sport, format, and draft choice', () => {
    // Survivor's season-fit check reads the clock, so the calendar must not decide this test (2026-11-24:
    // by late November no NFL Survivor cast fits the remaining season, and it went red on main with no
    // code change). Midsummer is when every sport's Survivor fits: NFL before its opener, MLB with half
    // its season left. Early September already loses MLB.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-01T16:00:00Z') })
    const catalog = LEAGUE_CREATE_OPTIONS_CATALOG_V1
    const failures: string[] = []
    let checked = 0
    // King of the Hill is a twist on Redraft or Keeper: the form lists the base's draft types and sends the base.
    const choices = catalog.concepts.flatMap((concept) => concept.id === 'king_of_the_hill'
      ? (['redraft', 'keeper'] as const).map((base) => ({
          id: concept.id, listedAs: base as string, name: `${concept.id} on ${base}`, extra: { conceptSetup: { kingOfTheHill: { baseFormat: base } } },
        }))
      : [{ id: concept.id, listedAs: concept.id as string, name: concept.id as string, extra: {} }])
    for (const concept of choices) {
      const isIdp = concept.id === 'idp'
      for (const sport of catalog.allowedSportsByConcept[concept.id] ?? []) {
        const options = isIdp ? getIdpDraftTypeOptions() : getDraftTypeOptions(concept.listedAs as LeagueTypeId, sport)
        const teamCount = getDefaultTeamCount(sport, isIdp ? 'redraft' : concept.listedAs as LeagueTypeId, sport === 'SOCCER' ? 'euro' : null)
        const scoringPreset = catalog.allowedScoringPresetsByConceptSport[concept.id]?.[sport]?.[0]
        if (!scoringPreset || options.length === 0) {
          failures.push(`${concept.name}/${sport}: missing scoring preset or draft choices`)
          continue
        }
        for (const draft of options) {
          checked++
          const label = `${concept.name}/${sport}/${draft.id}`
          if (!isAllowedDraftTypeFromCatalog(catalog, concept.id, draft.id)) {
            failures.push(`${label}: rejected by API catalog`)
            continue
          }
          const result = validateCreatePayload({
            concept: concept.id, sport, teamCount, scoringPreset, draftType: draft.id,
            leagueName: 'Creation Matrix', ...(sport === 'SOCCER' ? { soccerPipeline: 'euro' } : {}), ...concept.extra,
          })
          if (!result.ok) {
            failures.push(`${label}: ${result.error}`)
            continue
          }
          try {
            runPresetEngine({ ...result.data, draftType: normalizeDraftTypeForEngine(result.data.draftType), commissionerId: 'matrix-user' })
          } catch (error) {
            failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100)
    expect(choices.filter((c) => c.id === 'king_of_the_hill')).toHaveLength(2)
    expect(failures).toEqual([])
  })
})
