// @vitest-environment node
/**
 * New Survivor leagues offer snake, auction, offline and auto. Older linear drafts
 * still load through the draft engine. The retired Phase 1 types stay unavailable.
 */
import { describe, expect, it } from 'vitest'
import { DRAFT_TYPES_BY_LEAGUE_FORMAT, normalizeDraftTypeForEngineValidation } from '@/lib/draft-types/draftTypeRegistry'
import { getDraftTypeOptions, isDraftTypeAllowedForType } from '@/lib/create-league-v2/rules-engine'
import { isDraftTypeAllowedForFormat } from '@/lib/league/format-engine'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { SURVIVOR_CANONICAL_DRAFT_TYPE_IDS } from '@/lib/survivor/survivorSettings'
import { CONCEPT_PRESET_CATALOG } from '@/lib/league-concepts/conceptPresetCatalog'

const CREATION_DRAFTS = ['snake', 'auction', 'offline', 'auto']

describe('Survivor draft types', () => {
  it('the wizard offers snake, auction, offline and auto for every Survivor sport', () => {
    for (const sport of ['NBA', 'NHL', 'NFL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'] as const) {
      expect(getDraftTypeOptions('survivor', sport).map((option) => option.id)).toEqual(CREATION_DRAFTS)
    }
    expect(isDraftTypeAllowedForType('offline', 'survivor')).toBe(true)
    expect(isDraftTypeAllowedForType('real_time', 'survivor')).toBe(false)
    expect(isDraftTypeAllowedForType('by_team', 'survivor')).toBe(false)
  })

  it('the engine matrix runs snake, linear and auction; offline and auto validate as snake', () => {
    expect(DRAFT_TYPES_BY_LEAGUE_FORMAT.survivor).toEqual(['snake', 'linear', 'auction'])
    expect(isDraftTypeAllowedForFormat('NBA', 'survivor', 'linear')).toBe(true)
    for (const mode of ['offline', 'auto']) {
      expect(normalizeDraftTypeForEngineValidation(mode)).toBe('snake')
      expect(isDraftTypeAllowedForFormat('NHL', 'survivor', normalizeDraftTypeForEngineValidation(mode))).toBe(true)
    }
  })

  it('creation catalogs offer four modes and the legacy settings still recognize linear', () => {
    expect(LEAGUE_CREATE_OPTIONS_CATALOG_V1.allowedDraftTypesByConcept.survivor).toEqual(CREATION_DRAFTS)
    expect(SURVIVOR_CANONICAL_DRAFT_TYPE_IDS).toContain('linear')
    const survivorPresets = CONCEPT_PRESET_CATALOG.filter((preset) => preset.leagueType === 'survivor')
    expect(survivorPresets.length).toBeGreaterThan(0)
    for (const preset of survivorPresets) expect(preset.draftTypesAllowed).toEqual(CREATION_DRAFTS)
  })
})
