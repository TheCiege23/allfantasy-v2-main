/**
 * Every sport we offer has a season calendar (2026-12-29).
 *
 * `season.ts` knew the NFL and answered `unknown` for everything else, so in production no Sleeper NBA
 * league had a saved matchup and every one of them refreshed at the offseason pace in midseason.
 */
import { describe, expect, it } from 'vitest'

import {
  lastSeasonWeek,
  resolveCadence,
  resolveMatchupWeekCap,
  resolveSeasonState,
  resolveTransactionWeekWindow,
} from '@/lib/import-os/season'

const at = (date: string) => new Date(`${date}T12:00:00Z`)
const SPORTS = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAB', 'NCAAF', 'SOCCER']

describe('season calendars', () => {
  it.each(SPORTS)('%s has an answer for every day of the year', (sport) => {
    for (let day = 0; day < 366; day += 1) {
      const now = new Date(Date.UTC(2028, 0, 1 + day, 12)) // a leap year, so Feb 29 is covered
      expect(resolveSeasonState({ sport, now }).state, now.toISOString()).not.toBe('unknown')
    }
  })

  it('🛑 the winter sports are in season at the turn of the year, and refresh every 10 minutes', () => {
    for (const sport of ['NBA', 'NHL', 'NCAAB']) {
      for (const day of ['2026-12-29', '2027-01-02']) {
        expect(resolveCadence({ sport, provider: 'sleeper', now: at(day) })).toMatchObject({ state: 'regular_season', cadenceMinutes: 10 })
      }
    }
  })

  it('and out of season when they are', () => {
    expect(resolveSeasonState({ sport: 'NBA', now: at('2026-08-01') }).state).toBe('offseason')
    expect(resolveSeasonState({ sport: 'NHL', now: at('2026-08-01') }).state).toBe('offseason')
    expect(resolveSeasonState({ sport: 'MLB', now: at('2026-12-29') }).state).toBe('offseason')
    expect(resolveSeasonState({ sport: 'NCAAF', now: at('2027-03-01') }).state).toBe('offseason')
  })

  it('a sport we do not know is still unknown, never a guess', () => {
    expect(resolveSeasonState({ sport: 'CRICKET', now: at('2026-12-29') }).state).toBe('unknown')
  })
})

describe('the week a sport is in', () => {
  it('🛑 is its own, never the NFL’s: late December is NBA week 11, not 17', () => {
    const nba = { sport: 'NBA', provider: 'sleeper', now: at('2026-12-29') }
    expect(resolveTransactionWeekWindow(nba)).toEqual([9, 10, 11, 12])
    expect(resolveMatchupWeekCap(nba)).toBe(12)
    expect(resolveMatchupWeekCap({ ...nba, sport: 'NFL' })).toBe(18)
  })

  it('reaches past week 18 for a sport whose season does', () => {
    const march = { sport: 'NBA', provider: 'sleeper', now: at('2027-03-10') }
    expect(resolveMatchupWeekCap(march)).toBeGreaterThan(18)
    expect(Math.max(...resolveTransactionWeekWindow(march)!)).toBeLessThanOrEqual(lastSeasonWeek('NBA'))
  })

  it('is null, "read them all", when we cannot say', () => {
    // Preseason, before the opener, and a sport with no season length on file.
    expect(resolveMatchupWeekCap({ sport: 'NBA', now: at('2026-10-05') })).toBeNull()
    expect(resolveMatchupWeekCap({ sport: 'NCAAB', now: at('2026-12-29') })).toBeNull()
  })

  it('season lengths', () => {
    expect(SPORTS.map((s) => [s, lastSeasonWeek(s)])).toEqual([
      ['NFL', 18], ['NBA', 25], ['NHL', 28], ['MLB', 27], ['NCAAB', 18], ['NCAAF', 18], ['SOCCER', 18],
    ])
  })
})
