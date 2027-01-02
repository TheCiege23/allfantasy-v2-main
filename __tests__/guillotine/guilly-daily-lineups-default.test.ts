/**
 * Owner, 2026-12-02: a Chopped NBA/NHL/MLB/NCAAB league starts in DAILY lineups, like a redraft one, so a manager can
 * swap in the players who have a game that night (lib/redraft/lineupModeSwitch.ts `defaultsToDailyLineups`).
 */
import { describe, expect, it } from 'vitest'
import { defaultsToDailyLineups } from '@/lib/redraft/lineupModeSwitch'

describe('daily lineups by default', () => {
  it('🛑 a new Guilly league in a daily sport starts daily', () => {
    for (const sport of ['NBA', 'NHL', 'MLB', 'NCAAB']) {
      expect(defaultsToDailyLineups({ sport, leagueType: 'guillotine', scoringMode: 'points' })).toBe(true)
    }
  })

  it('[control] never for football, never for a Guilly league on categories (it has none), and other formats are unchanged', () => {
    expect(defaultsToDailyLineups({ sport: 'NFL', leagueType: 'guillotine', scoringMode: 'points' })).toBe(false)
    expect(defaultsToDailyLineups({ sport: 'NBA', leagueType: 'guillotine', scoringMode: 'h2h_category' })).toBe(false)
    expect(defaultsToDailyLineups({ sport: 'NBA', leagueType: 'redraft', scoringMode: 'points' })).toBe(true)
    expect(defaultsToDailyLineups({ sport: 'NBA', leagueType: 'dynasty', scoringMode: 'points' })).toBe(false)
  })
})
