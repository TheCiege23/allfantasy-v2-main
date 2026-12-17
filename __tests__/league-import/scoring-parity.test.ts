import { describe, expect, it } from 'vitest'
import { compareScoringWeights, hasScoringParity, MATERIAL_WEIGHT_DELTA } from '@/lib/league-import/scoringParity'

// Values observed 2026-12-14: Sleeper's raw league JSON vs the staging `leagues.settings` jsonb.
const SLEEPER_AFC = { rush_yd: 0.10000000149011612, rec_yd: 0.10000000149011612, idp_int_ret_yd: 0.10000000149011612, idp_fum_ret_yd: 0.10000000149011612, rec: 1 }
const STORED_AFC = { rush_yd: 0.1000000014901161, rec_yd: 0.1000000014901161, idp_int_ret_yd: 0.1000000014901161, idp_fum_ret_yd: 0.1000000014901161, rec: 1 }

describe('scoring weight parity', () => {
  it('treats the AFC Dreaming 1e-17 differences as representation, not a mismatch', () => {
    const r = compareScoringWeights(SLEEPER_AFC, STORED_AFC)
    expect(r.representation.map(d => d.key)).toEqual(['idp_fum_ret_yd', 'idp_int_ret_yd', 'rec_yd', 'rush_yd'])
    expect(r.representation.every(d => d.delta < 1e-16)).toBe(true)
    expect(r.matched).toEqual(['rec'])
    expect(hasScoringParity(r)).toBe(true)
  })

  it('also treats float32 rounding of an intended 0.1 as representation', () => {
    expect(hasScoringParity(compareScoringWeights({ rush_yd: 0.1 }, { rush_yd: Math.fround(0.1) }))).toBe(true)
  })

  it('flags a difference that can move a season score by a hundredth', () => {
    const r = compareScoringWeights({ rush_yd: 0.1 }, { rush_yd: 0.1 + MATERIAL_WEIGHT_DELTA })
    expect(r.material.map(d => d.key)).toEqual(['rush_yd'])
    expect(hasScoringParity(r)).toBe(false)
    // and a real misconfiguration, 0.1 vs 0.04 per yard
    expect(compareScoringWeights({ rec_yd: 0.1 }, { rec_yd: 0.04 }).material).toHaveLength(1)
  })

  it('never reads a missing key as zero', () => {
    const r = compareScoringWeights({ rec: 1, pass_td: 4 }, { rec: 1 })
    expect(r.missing).toEqual(['pass_td'])
    expect(hasScoringParity(r)).toBe(false)
    expect(compareScoringWeights({ rec: 0 }, {}).missing).toEqual(['rec'])
  })

  it('reports extra and non-numeric keys instead of dropping them', () => {
    const r = compareScoringWeights({ rec: '1', fum: 'x' }, { rec: 1, fum: -2, bonus: 3 })
    expect(r.matched).toEqual(['rec'])
    expect(r.invalid).toEqual(['fum'])
    expect(r.extra).toEqual(['bonus'])
  })
})
