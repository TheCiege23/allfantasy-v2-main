import { describe, expect, it } from 'vitest'
import { inNflChampionshipWeek } from '@/lib/core-app/championshipWeek'

describe('inNflChampionshipWeek', () => {
  it('is NFL week 17, Tuesday to Tuesday, across the new year', () => {
    expect(inNflChampionshipWeek(new Date('2026-12-28T23:00:00Z'))).toBe(false)
    expect(inNflChampionshipWeek(new Date('2026-12-29T12:00:00Z'))).toBe(true)
    expect(inNflChampionshipWeek(new Date('2027-01-03T18:00:00Z'))).toBe(true)
    expect(inNflChampionshipWeek(new Date('2027-01-05T12:00:00Z'))).toBe(false)
  })
  it('is never the middle of a season or the summer', () => {
    expect(inNflChampionshipWeek(new Date('2026-10-20T12:00:00Z'))).toBe(false)
    expect(inNflChampionshipWeek(new Date('2027-06-15T12:00:00Z'))).toBe(false)
  })
})
