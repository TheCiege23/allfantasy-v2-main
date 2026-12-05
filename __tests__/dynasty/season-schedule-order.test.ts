/**
 * A new schedule each season (dynasty walkthrough, 2026-12-01). `generateSchedule` has no randomness and next
 * season's teams were handed to it in the same order every year, so every season repeated the same opponents in
 * the same weeks. lib/redraft/offseason/seasonScheduleOrder.ts.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { seasonScheduleOrder } from '@/lib/redraft/offseason/seasonScheduleOrder'
import { generateSchedule } from '@/lib/redraft/scheduleEngine'

const teams = Array.from({ length: 10 }, (_, i) => ({ id: `r${String(i + 1).padStart(2, '0')}` }))
const weekOne = (season: number) =>
  generateSchedule(seasonScheduleOrder(teams, 'L1', season), 14, 15, 'NFL')
    .filter((s) => s.week === 1 && s.type === 'regular')
    .map((s) => [s.home, s.away].sort().join('-'))
    .sort()

describe('the schedule order', () => {
  it('the same season twice is the same order (a retried rollover builds the same schedule)', () => {
    expect(seasonScheduleOrder(teams, 'L1', 2027)).toEqual(seasonScheduleOrder(teams, 'L1', 2027))
  })

  it('every team, once', () => {
    expect([...seasonScheduleOrder(teams, 'L1', 2027)].sort((a, b) => a.id.localeCompare(b.id))).toEqual(teams)
  })

  it('seasons differ: of five seasons, no two open with the same week-one games', () => {
    const openers = [2027, 2028, 2029, 2030, 2031].map((s) => weekOne(s).join(','))
    expect(new Set(openers).size).toBe(5)
    // The old order (unshuffled) is what every season used to get.
    expect(openers).not.toContain(generateSchedule(teams, 14, 15, 'NFL').filter((s) => s.week === 1).map((s) => [s.home, s.away].sort().join('-')).sort().join(','))
  })

  it('next season\'s shell builds its schedule from this order', () => {
    const src = readFileSync('lib/redraft/offseason/ensureNextRedraftSeasonShell.ts', 'utf8')
    // The writer is shared with a season refitted before it is played (writeSeasonRoundRobin); \r? for a CRLF checkout.
    expect(src).toMatch(/generateSchedule\(\r?\n\s*\/\/[^\n]*\r?\n\s*seasonScheduleOrder\(p\.rosters\.map\(\(r\) => \(\{ id: r\.id \}\)\), p\.leagueId, p\.seasonYear\),/)
    expect(src).toMatch(/await writeSeasonRoundRobin\(tx, \{\r?\n\s*leagueId,\r?\n\s*seasonId: rs\.id,\r?\n\s*seasonYear: nextSeasonYear,/)
  })
})
