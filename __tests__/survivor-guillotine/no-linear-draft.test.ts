/**
 * Survivor Guilly has no linear draft either (owner, 2026-12-02: "F. yes"). It is a redraft SHELL
 * (`leagueType: 'redraft'`, `leagueVariant: 'survivor_guillotine'`), so the settings tab read its type and
 * offered redraft's linear — the wizard, the create API and the settings tab must all leave it out.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { getFallbackLeagueCreateOptionsCatalog, isAllowedDraftTypeFromCatalog } from '@/lib/league-creation/options-catalog'
import { getDraftTypeOptions } from '@/lib/create-league-v2/rules-engine'
import { draftFormatKeyForLeague, getSettingsTabDraftTypesForFormat, isDraftTypeAllowedOnSettingsTab } from '@/lib/draft-types/draftTypeRegistry'

const SG_LEAGUE = { leagueType: 'redraft', leagueVariant: 'survivor_guillotine' }

describe('Survivor Guilly: every redraft draft type except linear', () => {
  it.each(['NFL', 'NBA'] as const)('%s wizard: snake, auction, offline, auto — never linear', (sport) => {
    const ids = getDraftTypeOptions('survivor_guillotine', sport).map((o) => o.id)
    expect(ids).not.toContain('linear')
    expect(ids).toEqual(expect.arrayContaining(['snake', 'auction', 'offline', 'auto']))
  })

  it('the create API refuses linear', () => {
    const catalog = getFallbackLeagueCreateOptionsCatalog()
    expect(isAllowedDraftTypeFromCatalog(catalog, 'survivor_guillotine', 'linear')).toBe(false)
    expect(isAllowedDraftTypeFromCatalog(catalog, 'survivor_guillotine', 'snake')).toBe(true)
  })

  it('🛑 the settings tab reads the league as Survivor Guilly, not as the redraft shell it is stored as', () => {
    expect(draftFormatKeyForLeague(SG_LEAGUE)).toBe('survivor_guillotine')
    expect(getSettingsTabDraftTypesForFormat(draftFormatKeyForLeague(SG_LEAGUE))).not.toContain('linear')
    expect(isDraftTypeAllowedOnSettingsTab(draftFormatKeyForLeague(SG_LEAGUE), 'linear')).toBe(false)
    expect(isDraftTypeAllowedOnSettingsTab(draftFormatKeyForLeague(SG_LEAGUE), 'auction')).toBe(true)
  })

  it('a plain redraft league keeps linear', () => {
    expect(isDraftTypeAllowedOnSettingsTab(draftFormatKeyForLeague({ leagueType: 'redraft', leagueVariant: null }), 'linear')).toBe(true)
  })
})
