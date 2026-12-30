import { describe, expect, it } from 'vitest'
import { lineupSeasonOpen } from '@/lib/season-week/seasonCouldHaveStarted'

const now = new Date('2026-12-29T18:00:00Z')

describe('lineupSeasonOpen — is there a lineup to check yet?', () => {
  it('is closed for a league drafted early for next season', () => {
    expect(lineupSeasonOpen({ sport: 'NFL', season: 2027, platform: 'manual' }, now)).toBe(false)
    expect(lineupSeasonOpen({ sport: 'MLB', season: 2027, platform: 'manual' }, now)).toBe(false)
  })
  it('is open for every season being played now', () => {
    for (const sport of ['NFL', 'NBA', 'NHL', 'NCAAB', 'NCAAF', 'SOCCER']) {
      expect(lineupSeasonOpen({ sport, season: 2026, platform: 'sleeper' }, now), sport).toBe(true)
    }
  })
  it('opens a week before the first game', () => {
    expect(lineupSeasonOpen({ sport: 'NFL', season: 2026 }, new Date('2026-08-20T12:00:00Z'))).toBe(false)
    expect(lineupSeasonOpen({ sport: 'NFL', season: 2026 }, new Date('2026-09-05T12:00:00Z'))).toBe(true)
  })
  it('reads ESPN’s end-year seasons a year back, so its basketball and hockey leagues keep their alerts', () => {
    for (const sport of ['NBA', 'NHL', 'NCAAB', 'SOCCER']) {
      expect(lineupSeasonOpen({ sport, season: 2027, platform: 'espn' }, now), sport).toBe(true)
      expect(lineupSeasonOpen({ sport, season: 2027, platform: 'sleeper' }, now), sport).toBe(false)
    }
    // Football is named for the year it starts everywhere.
    expect(lineupSeasonOpen({ sport: 'NFL', season: 2027, platform: 'espn' }, now)).toBe(false)
  })
  it('keeps alerts when the season or the sport cannot be read', () => {
    expect(lineupSeasonOpen({ sport: 'NFL', season: null }, now)).toBe(true)
    expect(lineupSeasonOpen({ sport: 'CRICKET', season: 2030 }, now)).toBe(true)
    expect(lineupSeasonOpen({ sport: 'NFL', season: 'soon' }, now)).toBe(true)
  })
})
