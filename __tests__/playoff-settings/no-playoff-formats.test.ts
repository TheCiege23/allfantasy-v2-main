/**
 * Guillotine, Survivor and Big Brother have no playoffs (lib/playoff-settings/noPlayoffFormats.ts, 2026-12-02).
 * A playoff start week saved on a guillotine league used to cut its season to that week.
 */
import { describe, expect, it } from 'vitest'

import { leagueHasNoPlayoffs, noPlayoffsPatchRefusal } from '@/lib/playoff-settings/noPlayoffFormats'
import { planSeasonPlayoffStartSync } from '@/lib/schedule-runtime/seasonPlayoffStartSync'

const guilly = { leagueType: 'guillotine', guillotineMode: true, settings: {}, playoffTeams: 6, playoffStartWeek: 15 }
const redraft = { leagueType: 'redraft', settings: {}, playoffTeams: 6, playoffStartWeek: 15 }

describe('leagues with no playoffs', () => {
  it('guillotine has none; a plain redraft league does', () => {
    expect(leagueHasNoPlayoffs(guilly)).toBe(true)
    expect(leagueHasNoPlayoffs({ leagueType: 'survivor', settings: {} })).toBe(true)
    expect(leagueHasNoPlayoffs(redraft)).toBe(false)
  })

  it('refuses a CHANGED playoff field on a guillotine league', () => {
    expect(noPlayoffsPatchRefusal(guilly, { playoffStartWeek: 14 })).toMatch(/no playoffs/)
    expect(noPlayoffsPatchRefusal(guilly, { playoffTeams: 4 })).toMatch(/no playoffs/)
  })

  it('[control] lets a screen re-save the stored values, and leaves other leagues alone', () => {
    expect(noPlayoffsPatchRefusal(guilly, { playoffStartWeek: 15, playoffTeams: 6, name: 'x' })).toBeNull()
    expect(noPlayoffsPatchRefusal(guilly, { name: 'x' })).toBeNull()
    expect(noPlayoffsPatchRefusal(redraft, { playoffStartWeek: 14 })).toBeNull()
  })

  it('a season with no playoff weeks is never shortened by a playoff start week', () => {
    const season = { id: 's1', status: 'active', currentWeek: 0, totalWeeks: 17, playoffStartWeek: 18 }
    expect(planSeasonPlayoffStartSync(season, 15, true)).toEqual({ kind: 'none' })
  })
})
