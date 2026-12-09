import { describe, expect, it } from 'vitest'
import { getLeagueDefaults } from '@/lib/league-defaults/getLeagueDefaults'
import { nflScoringSeedForCreate } from '@/lib/nfl-scoring/nflScoringSeedForCreate'

describe('NFL Beta Zombie defaults', () => {
  it('uses the rulebook roster, eight draft rounds, and eight-hour picks', () => {
    const defaults = getLeagueDefaults({ sport: 'NFL', format: 'zombie', draftType: 'snake', scoringPreset: 'fb_half_ppr' })
    expect(defaults.managerCount).toBe(20)
    expect(defaults.rosterSettings).toMatchObject({ starter_slots: { FLEX: 4, SUPERFLEX: 1 }, rosterSlots: 5, benchSlots: 3, irSlots: 0, totalRosterSlots: 8 })
    expect(defaults.draftSettings).toMatchObject({ rounds: 8, timerSeconds: 28800 })
  })

  it('applies Beta scoring and preserves an explicit commissioner TE bonus', () => {
    const inputs = { scoringPresetId: 'fb_half_ppr', zombieBetaDefaults: true }
    const seed = nflScoringSeedForCreate(inputs)
    expect(seed.enableTEPremium).toBe(true)
    expect(seed.rules).toMatchObject({
      passing_td: 4, passing_2pt: 2, passing_yards: .04, interception_thrown: -2,
      rushing_td: 6, rushing_2pt: 2, rushing_yards: .1,
      reception: .5, receiving_td: 6, receiving_2pt: 2, receiving_yards: .1,
      te_premium: .5, fumble: -1, fumble_lost: -1,
    })
    expect(nflScoringSeedForCreate({ ...inputs, tePremiumPoints: .75 }).rules.te_premium).toBe(.75)
    expect(nflScoringSeedForCreate({ scoringPresetId: 'fb_half_ppr' }).enableTEPremium).toBe(false)
  })
})