/**
 * Position premiums — "TE Premium" for every sport, owner's decision 2026-11-30 (one per sport). Before: outside
 * football the only points preset was "Points (classic)". Now NHL, NBA, NCAAB, MLB and soccer each offer one, stored
 * on the league as `positionPremium` and applied by the ONE league scorer every surface shares.
 */
import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { applyPositionPremium, POSITION_PREMIUM_PRESETS, readPositionPremium } from '@/lib/scoring/positionPremium'
import { buildScoringFromPresetId, listScoringPresetOptions } from '@/lib/league-creation-preset/scoring-presets'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'

const premiumOf = (id: string) => POSITION_PREMIUM_PRESETS.find((p) => p.id === id)!.premium

describe('the league scorer applies the premium', () => {
  it('NHL Defense Premium: a defenseman’s goal is worth 1.5x a forward’s; his hits are not boosted', () => {
    const plain = buildLeagueStatScorer({ sport: 'NHL', settings: {} })!
    const premium = buildLeagueStatScorer({ sport: 'NHL', settings: { positionPremium: premiumOf('nhl_d_premium') } })!
    const goal = { g: 1 }
    expect(premium(goal, 'D')).toBeCloseTo(plain(goal, 'D') * 1.5)
    expect(premium(goal, 'C')).toBe(plain(goal, 'C'))
    expect(premium({ hits: 3 }, 'D')).toBe(plain({ hits: 3 }, 'D'))
  })

  it('NBA Big Man Premium: a center’s rebounds and blocks, not his points', () => {
    const plain = buildLeagueStatScorer({ sport: 'NBA', settings: {} })!
    const premium = buildLeagueStatScorer({ sport: 'NBA', settings: { positionPremium: premiumOf('nba_big_premium') } })!
    expect(premium({ reb: 10 }, 'C')).toBeCloseTo(plain({ reb: 10 }, 'C') * 1.5)
    expect(premium({ pts: 20 }, 'C')).toBe(plain({ pts: 20 }, 'C'))
    expect(premium({ reb: 10 }, 'PG')).toBe(plain({ reb: 10 }, 'PG'))
  })

  it('CONTROL: a league with no premium scores exactly as before', () => {
    const a = buildLeagueStatScorer({ sport: 'NHL', settings: {} })!
    const b = buildLeagueStatScorer({ sport: 'NHL', settings: { positionPremium: { positions: [], stats: ['g'], multiplier: 2 } } })!
    expect(b({ g: 2, a: 1 }, 'D')).toBe(a({ g: 2, a: 1 }, 'D'))
  })
})

describe('positions are matched in the sport’s own words', () => {
  it('soccer’s spelled-out "Defender" and "Goalkeeper" qualify; a midfielder does not', () => {
    const p = premiumOf('soc_def_premium')
    expect(applyPositionPremium('SOCCER', p, { clean_sheet_def: 1 }, 'Defender')).toEqual({ clean_sheet_def: 1.5 })
    expect(applyPositionPremium('SOCCER', p, { saves: 4 }, 'Goalkeeper')).toEqual({ saves: 6 })
    expect(applyPositionPremium('SOCCER', p, { clean_sheet_def: 1 }, 'Midfielder')).toEqual({ clean_sheet_def: 1 })
  })
  it('a multi-position player counts when any of his positions is a premium one (NBA "C/PF")', () => {
    expect(applyPositionPremium('NBA', premiumOf('nba_big_premium'), { blk: 2 }, 'C/PF')).toEqual({ blk: 3 })
  })
  it('a malformed setting is ignored, never guessed at', () => {
    expect(readPositionPremium({ positionPremium: { positions: ['D'], stats: ['g'], multiplier: 'big' } })).toBeNull()
    expect(readPositionPremium({ positionPremium: { positions: ['D'], stats: ['g'], multiplier: 50 } })).toBeNull()
  })
})

describe('league creation offers one per sport and saves it on the league', () => {
  it.each([
    ['NHL', 'nhl_d_premium'], ['NBA', 'nba_big_premium'], ['NCAAB', 'ncaab_big_premium'], ['MLB', 'mlb_c_premium'], ['SOCCER', 'soc_def_premium'],
  ] as const)('%s offers %s in redraft, dynasty and keeper, and building it stores the premium', (sport, id) => {
    for (const concept of ['redraft', 'dynasty', 'keeper']) {
      expect(LEAGUE_CREATE_OPTIONS_CATALOG_V1.allowedScoringPresetsByConceptSport[concept]?.[sport]).toContain(id)
    }
    const ctx = { leagueType: 'dynasty' as never, sport: sport as never, idpSelected: false }
    expect(listScoringPresetOptions(ctx).map((o) => o.id)).toContain(id)
    expect(buildScoringFromPresetId(id, ctx).scoringSettings).toMatchObject({ scoringMode: 'points', positionPremium: premiumOf(id) })
  })
})
