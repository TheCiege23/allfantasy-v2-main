import { describe, expect, it } from 'vitest'
import { headerScoringLabel } from '@/lib/league/native/headerScoringLabel'

describe('the scoring word in a league header', () => {
  it('never shows a football reception label outside football', () => {
    expect(headerScoringLabel('NBA', 'PPR')).toBe('Points')
    expect(headerScoringLabel('SOCCER', 'Half PPR')).toBe('Points')
    expect(headerScoringLabel('NHL', 'half_ppr')).toBe('Points')
  })
  it('keeps football labels and every other label as saved', () => {
    expect(headerScoringLabel('NFL', 'Half PPR')).toBe('Half PPR')
    expect(headerScoringLabel('NCAAF', 'PPR')).toBe('PPR')
    expect(headerScoringLabel('MLB', 'standard')).toBe('standard')
    expect(headerScoringLabel('NBA', 'points')).toBe('points')
    expect(headerScoringLabel('NBA', '')).toBeNull()
  })

  it('never prints a host\'s own code', () => {
    expect(headerScoringLabel('NHL', 'HEAD_TO_HEAD_POINTS_BASED')).toBe('Points')
    expect(headerScoringLabel('NBA', 'HEAD_TO_HEAD_ROTI_SINGLE_WIN')).toBe('Categories')
    expect(headerScoringLabel('NFL', 'SOME_NEW_CODE')).toBeNull()
  })
})
