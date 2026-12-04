/**
 * What a commissioner reads when Survivor cannot plan a season because its schedule is not on file
 * (lib/survivor/survivorFullSeasonPlan.ts). It replaced "The NFL 2027 season calendar has not been
 * verified yet." (Simplify, 2026-12-03).
 */
import { describe, expect, it } from 'vitest'
import {
  buildSurvivorFullSeasonPlan,
  survivorScheduleMissingMessage,
  survivorSeasonDatesOnFile,
} from '@/lib/survivor/survivorFullSeasonPlan'

describe('Survivor schedule-missing message', () => {
  it('names the season the way fans do: two years for NBA and NHL, one for NFL and MLB', () => {
    expect(survivorScheduleMissingMessage('NBA', 2027)).toBe("We don't have the 2027-28 NBA schedule yet, so Survivor can't plan its weeks until we add it.")
    expect(survivorScheduleMissingMessage('NHL', 2099)).toContain('the 2099-00 NHL schedule')
    expect(survivorScheduleMissingMessage('NFL', 2027)).toContain('the 2027 NFL schedule')
    expect(survivorScheduleMissingMessage('MLB', 2028)).toContain('the 2028 MLB schedule')
  })

  it('is what the season planner refuses with, and only for a season that is not on file', () => {
    expect(survivorSeasonDatesOnFile('NFL', 2026)).toBe(true)
    expect(survivorSeasonDatesOnFile('NFL', 2099)).toBe(false)
    expect(() => buildSurvivorFullSeasonPlan({ sport: 'NFL', season: 2099, castSize: 12 })).toThrow(survivorScheduleMissingMessage('NFL', 2099))
    expect(() => buildSurvivorFullSeasonPlan({ sport: 'NFL', season: 2026, castSize: 12, now: new Date('2026-09-01T12:00:00Z') })).not.toThrow()
  })
})
