/**
 * Review's Survivor season preview (components/create-league-v2/SurvivorSeasonPreview.tsx) shows the
 * planned season, and says nothing when the season cannot be planned: Review's "Needs attention" box
 * already gives that reason once, with a Fix button (Simplify, 2026-12-03).
 */
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_V2_STATE } from '@/lib/create-league-v2/state'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { SurvivorSeasonPreview } from '@/components/create-league-v2/SurvivorSeasonPreview'

const nflSurvivor = { ...DEFAULT_V2_STATE, leagueType: 'survivor' as const, sport: 'NFL' as const, teamCount: 12, survivorTribeCount: 4, draftScheduleLater: true }

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('SurvivorSeasonPreview', () => {
  it('shows the planned season when it fits', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-01T17:00:00Z') })
    const { container } = render(<SurvivorSeasonPreview state={nflSurvivor as never} />)
    expect(container.textContent).toContain('Planned NFL Survivor season')
  })

  it('says nothing when the season cannot be planned, leaving the one message to Needs attention', () => {
    // 12 December 2026: new NFL leagues join 2027, whose schedule is not on file.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-12T17:00:00Z') })
    const { container } = render(<SurvivorSeasonPreview state={nflSurvivor as never} />)
    expect(container.innerHTML).toBe('')
    const issues = analyzeCreateLeagueCompletion(nflSurvivor as never).filter((issue) => issue.code === 'survivor_unavailable')
    expect(issues).toEqual([{
      code: 'survivor_unavailable',
      message: 'Available once the 2027 NFL schedule is confirmed.',
    }])
  })
})
