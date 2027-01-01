/** Which season a projection run may name (lib/af-projections/targetSeason.ts). A season is the year it begins. */
import { describe, expect, it } from 'vitest'

import { latestSeasonOnCalendar, seasonOfGameDate } from '@/lib/af-projections/targetSeason'

const at = (day: string) => new Date(`${day}T17:00:00Z`)

describe('the season a game belongs to', () => {
  it.each([
    ['NBA', '2026-10-20', 2026], ['NBA', '2027-04-11', 2026], ['NBA', '2027-06-20', 2026], ['NBA', '2027-10-19', 2027],
    ['NHL', '2026-09-29', 2026], ['NHL', '2027-06-15', 2026],
    ['NCAAB', '2026-11-02', 2026], ['NCAAB', '2027-03-06', 2026], ['NCAAB', '2027-04-05', 2026],
    ['MLB', '2027-03-25', 2027], ['MLB', '2027-10-30', 2027],
    ['SOCCER', '2026-08-21', 2026], ['SOCCER', '2027-05-30', 2026],
  ])('%s on %s is %i', (sport, day, season) => {
    expect(seasonOfGameDate(sport, at(day))).toBe(season)
  })

  it('is read in Eastern time, so New Year’s Eve in the evening is still the old year', () => {
    expect(seasonOfGameDate('MLB', new Date('2027-01-01T02:00:00Z'))).toBe(2026)
  })
})

describe('the newest season the calendar allows', () => {
  it.each([
    // Being played: this season, all the way through its playoffs.
    ['NBA', '2026-12-30', 2026], ['NBA', '2027-03-01', 2026], ['NBA', '2027-06-10', 2026],
    ['NHL', '2026-10-18', 2026], ['NHL', '2027-01-05', 2026], ['NHL', '2027-06-10', 2026],
    ['NCAAB', '2026-12-27', 2026], ['NCAAB', '2027-03-17', 2026], ['NCAAB', '2027-04-06', 2026],
    ['MLB', '2026-08-01', 2026], ['MLB', '2026-10-25', 2026],
    ['SOCCER', '2026-08-21', 2026], ['SOCCER', '2027-01-02', 2026], ['SOCCER', '2027-05-30', 2026],
    // Between seasons: the next one.
    ['NBA', '2027-07-15', 2027], ['NHL', '2027-08-01', 2027], ['NCAAB', '2027-05-01', 2027],
    ['MLB', '2026-12-30', 2027], ['MLB', '2027-01-15', 2027], ['SOCCER', '2027-06-20', 2027],
    // Preseason: the one about to start.
    ['NBA', '2027-10-05', 2027], ['NHL', '2027-09-20', 2027], ['NCAAB', '2027-10-20', 2027], ['MLB', '2027-03-01', 2027],
    ['SOCCER', '2027-07-20', 2027],
  ])('%s on %s is %i', (sport, day, season) => {
    expect(latestSeasonOnCalendar(sport, at(day))).toBe(season)
  })

  it('says nothing about football, which follows Sleeper’s own season', () => {
    expect(latestSeasonOnCalendar('NFL', at('2026-12-30'))).toBeNull()
    expect(latestSeasonOnCalendar('NCAAF', at('2026-12-30'))).toBeNull()
  })
})
