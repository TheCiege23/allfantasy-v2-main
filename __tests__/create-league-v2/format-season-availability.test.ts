/**
 * Formats that need a full season are greyed out in the create flow, with when they come back,
 * instead of refusing at the end (owner's decision 2026-12-03). Only the rules that already refuse
 * a create decide it — today Survivor's full-season plan.
 */
import { describe, expect, it } from 'vitest'
import { getFormatSeasonAvailability } from '@/lib/create-league-v2/rules-engine'

const at = (iso: string) => new Date(iso)

describe('getFormatSeasonAvailability', () => {
  it('offers Survivor early in a verified season', () => {
    expect(getFormatSeasonAvailability('NFL', 'survivor', at('2026-09-01T17:00:00Z'))).toEqual({ available: true })
    expect(getFormatSeasonAvailability('NBA', 'survivor', at('2026-10-15T17:00:00Z'))).toEqual({ available: true })
  })

  it('still offers Survivor while the smallest cast fits', () => {
    // NFL, 23 November 2026: about seven weeks left, enough for a 12-person cast at two votes a week.
    expect(getFormatSeasonAvailability('NFL', 'survivor', at('2026-11-23T17:00:00Z'))).toEqual({ available: true })
  })

  it('greys Survivor out when no cast can finish the season, and says which season it is back for', () => {
    // NBA, 1 March 2027: six weeks of the 2026-27 season left, too few votes for any cast. New leagues
    // move to 2027 on 8 March, but the 2027-28 calendar is not verified, so there is no date to promise.
    expect(getFormatSeasonAvailability('NBA', 'survivor', at('2027-03-01T17:00:00Z')))
      .toEqual({ available: false, backOn: null, backForSeason: 2027 })
    // MLB, 15 August 2027: too late for 2027, and the 2028 calendar is not verified.
    expect(getFormatSeasonAvailability('MLB', 'survivor', at('2027-08-15T17:00:00Z')))
      .toEqual({ available: false, backOn: null, backForSeason: 2028 })
  })

  it('names the season new leagues already join when that season is not verified yet', () => {
    // NFL, 10 December 2027: new leagues join 2028, whose calendar is not on file. Back FOR 2028.
    expect(getFormatSeasonAvailability('NFL', 'survivor', at('2027-12-10T17:00:00Z')))
      .toEqual({ available: false, backOn: null, backForSeason: 2028 })
  })

  it('offers football Survivor all winter for 2027, whose dates are on file', () => {
    for (const sport of ['NFL', 'NCAAF'] as const) {
      expect(getFormatSeasonAvailability(sport, 'survivor', at('2026-12-30T17:00:00Z'))).toEqual({ available: true })
      expect(getFormatSeasonAvailability(sport, 'survivor', at('2027-08-20T17:00:00Z'))).toEqual({ available: true })
    }
  })

  it('never greys a format that has no season-length rule', () => {
    for (const leagueType of ['redraft', 'dynasty', 'keeper', 'best_ball', 'guillotine', 'big_brother', 'zombie'] as const) {
      expect(getFormatSeasonAvailability('NFL', leagueType, at('2026-12-20T17:00:00Z'))).toEqual({ available: true })
    }
  })

  it('opens college-football Survivor before the verified season and waits for the next calendar after it closes', () => {
    expect(getFormatSeasonAvailability('NCAAF', 'survivor', at('2026-08-23T12:00:00Z'))).toEqual({ available: true })
    expect(getFormatSeasonAvailability('NCAAF', 'survivor', at('2027-12-20T17:00:00Z')))
      .toEqual({ available: false, backOn: null, backForSeason: 2028 })
  })
})
