/**
 * Guillotine is offered only where a season can run.
 *
 * The wizard, server create gate, and rules catalog must agree on the enabled sports.
 * MLB runs the daily-sport finalizer with its complete RI slate. All seven sports since 2026-12-02 (owner: "make
 * sure this works for all 7 sports"): NCAAF is week-keyed and NCAAB / SOCCER date-windowed in the finalizer.
 */
import { describe, expect, it } from 'vitest'

import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { getAllowedSportsFromCatalog } from '@/lib/league-creation/options-catalog'
import { getAllowedSportsForType, isSportAllowedForType } from '@/lib/create-league-v2/rules-engine'
import { getConceptById } from '@/lib/league-rules/conceptCatalog'
import { canRunSeasonForSport } from '@/lib/sport-scope'

describe('guillotine sports', () => {
  const ALL_SEVEN = ['MLB', 'NBA', 'NCAAB', 'NCAAF', 'NFL', 'NHL', 'SOCCER']

  it('the server create gate enables guillotine in all seven sports', () => {
    const allowed = getAllowedSportsFromCatalog(LEAGUE_CREATE_OPTIONS_CATALOG_V1, 'guillotine')
    expect([...allowed].sort()).toEqual(ALL_SEVEN)
  })

  it('the wizard offers guillotine in all seven sports', () => {
    for (const sport of ALL_SEVEN) expect(isSportAllowedForType(sport as never, 'guillotine'), sport).toBe(true)
    expect([...getAllowedSportsForType('guillotine')].sort()).toEqual(ALL_SEVEN)
  })

  it('🛑 every sport guillotine is offered in can run a season — so it can never regress silently', () => {
    const allowed = getAllowedSportsFromCatalog(LEAGUE_CREATE_OPTIONS_CATALOG_V1, 'guillotine')
    expect(allowed.filter((sport) => !canRunSeasonForSport(sport))).toEqual([])
  })

  it('the rules catalog lists the same sports as the create gate', () => {
    const catalog = getConceptById('guillotine')!
    expect([...catalog.supportedSports].sort()).toEqual(
      [...getAllowedSportsFromCatalog(LEAGUE_CREATE_OPTIONS_CATALOG_V1, 'guillotine')].sort(),
    )
  })

  it('redraft is untouched in NCAAF and MLB (only guillotine changed)', () => {
    expect(isSportAllowedForType('NCAAF', 'redraft')).toBe(true)
    expect(isSportAllowedForType('MLB', 'redraft')).toBe(true)
  })
})
