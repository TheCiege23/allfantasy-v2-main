/**
 * Keeper count defaults by sport (owner, 2026-11-30, keeper list item 2): NBA 4 · MLB 8 · NHL 8 · NCAAB 3 · Soccer 4,
 * football unchanged at 3. One table, read by league creation AND the format engine's recommendation — before this,
 * creation gave every sport 3 while the recommendation said 8 for MLB/NHL and 4 elsewhere.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { defaultMaxKeepers, KEEPER_DEFAULT_MAX_KEEPERS } from '@/lib/keeper/keeperSportDefaults'
import { mapKeeperCreationFromWizard } from '@/lib/keeper/mapKeeperCreationFromWizard'
import { resolveKeeperPolicy } from '@/lib/league/keeper-policy'

const SPORTS = { NFL: 3, NCAAF: 3, NBA: 4, MLB: 8, NHL: 8, NCAAB: 3, SOCCER: 4 } as const

describe('keeper count defaults by sport', () => {
  it('the owner’s table, and 3 for a sport it does not name', () => {
    expect(KEEPER_DEFAULT_MAX_KEEPERS).toEqual(SPORTS)
    expect(defaultMaxKeepers('nba')).toBe(4)
    expect(defaultMaxKeepers(null)).toBe(3)
  })

  it('a new keeper league with no count chosen gets its sport’s default', () => {
    for (const [sport, count] of Object.entries(SPORTS)) {
      expect(mapKeeperCreationFromWizard({ draftType: 'snake', sport, settings: {} }).league.keeperCount, sport).toBe(count)
    }
  })

  it('CONTROL: a commissioner’s own number always wins', () => {
    expect(mapKeeperCreationFromWizard({ draftType: 'snake', sport: 'MLB', settings: { keeper_max_keepers: 2 } }).league.keeperCount).toBe(2)
  })

  it('the recommendation agrees with creation for every sport', () => {
    for (const [sport, count] of Object.entries(SPORTS)) {
      expect(resolveKeeperPolicy({ sport, leagueType: 'keeper' }).maxKeepers, sport).toBe(count)
    }
    expect(resolveKeeperPolicy({ sport: 'NBA', leagueType: 'redraft' }).maxKeepers).toBe(0)
  })

  it('league creation passes the sport to the keeper mapper', () => {
    expect(readFileSync('lib/league-creation/canonical/createCanonicalLeagueInTransaction.ts', 'utf8')).toMatch(/mapKeeperCreationFromWizard\(\{\s*draftType: body\.draftType,\s*sport,/)
  })
})
