/**
 * From 2026-12-07 a new league created within about five weeks of its regular-season end starts the
 * NEXT season (owner's decision 2026-12-03: a football Redraft created Dec 3 played five weeks).
 * Leagues created before that day keep the old answer, because dynastySeasonClock and
 * dynastyYearGuard re-derive an existing league's first season from `createdAt`.
 */
import { describe, expect, it } from 'vitest'
import { LATE_SEASON_RULE_FROM, nextSeasonOpensOn, resolveLeagueCreationSeason } from '@/lib/season-week/leagueCreationSeason'

const at = (iso: string) => new Date(iso)

describe('late-season leagues start next season', () => {
  it.each([
    // NFL: from 1 December (Eastern).
    ['NFL', '2027-11-30T17:00:00Z', 2027],
    ['NFL', '2027-12-01T05:00:00Z', 2028], // 00:00 Eastern on 1 December
    ['NFL', '2027-12-01T04:59:59Z', 2027], // still 30 November in New York
    ['NFL', '2028-01-04T17:00:00Z', 2028],
    // College football: from 1 November.
    ['NCAAF', '2027-10-31T17:00:00Z', 2027],
    ['NCAAF', '2027-11-01T17:00:00Z', 2028],
    // NBA / NHL: from 8 March.
    ['NBA', '2027-03-07T17:00:00Z', 2026],
    ['NBA', '2027-03-08T17:00:00Z', 2027],
    ['NHL', '2027-03-08T17:00:00Z', 2027],
    ['NBA', '2027-10-20T17:00:00Z', 2027],
    // Soccer: from 19 April.
    ['SOCCER', '2027-04-18T17:00:00Z', 2026],
    ['SOCCER', '2027-04-19T17:00:00Z', 2027],
  ])('%s created at %s is season %i', (sport, instant, season) => {
    expect(resolveLeagueCreationSeason(sport, at(instant))).toBe(season)
  })

  it('leaves every league created before the rule start on the rule it was created under', () => {
    expect(LATE_SEASON_RULE_FROM).toBe('2026-12-07')
    // An NFL league created in December before the start date: the old calendar-year answer.
    expect(resolveLeagueCreationSeason('NFL', at('2025-12-10T17:00:00Z'))).toBe(2025)
    expect(resolveLeagueCreationSeason('NFL', at('2026-12-06T17:00:00Z'))).toBe(2026)
    // The first day under the new rule.
    expect(resolveLeagueCreationSeason('NFL', at('2026-12-07T17:00:00Z'))).toBe(2027)
    // Old NBA cutoff (through March) for a 2026 March creation.
    expect(resolveLeagueCreationSeason('NBA', at('2026-03-20T17:00:00Z'))).toBe(2025)
    // Old MLB cutoff (the published end date) for 2026.
    expect(resolveLeagueCreationSeason('MLB', at('2026-09-10T17:00:00Z'))).toBe(2026)
  })
})

describe('nextSeasonOpensOn', () => {
  it('names the day new leagues move to the next season', () => {
    expect(nextSeasonOpensOn('NFL', at('2027-10-15T17:00:00Z'))).toBe('2027-12-01')
    expect(nextSeasonOpensOn('NBA', at('2027-01-15T17:00:00Z'))).toBe('2027-03-08')
    expect(nextSeasonOpensOn('NBA', at('2027-11-15T17:00:00Z'))).toBe('2028-03-08')
    expect(nextSeasonOpensOn('MLB', at('2027-07-01T17:00:00Z'))).toBe('2027-08-22')
  })

  it('is null for a sport with no rollover, and never skips a season', () => {
    expect(nextSeasonOpensOn('CURLING', at('2027-10-15T17:00:00Z'))).toBeNull()
    // Before the rule start the NFL's December rollover is not in force yet, and the next one would
    // jump TWO seasons (2026 → 2028), which is not a "comes back" date.
    expect(nextSeasonOpensOn('NFL', at('2026-12-04T17:00:00Z'))).toBeNull()
  })
})
