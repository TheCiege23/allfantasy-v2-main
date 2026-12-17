/**
 * When a chopped team's players can be picked up, as the app SAYS it (2026-12-16, audit finding 4.5).
 *
 * A first-come league has no waiver run and holds no dropped player, so a chopped roster is free agents the moment the
 * chop is final. Its chop alert, the commissioner's preview and the Chop page all said "at the next waiver run".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const waivers = vi.hoisted(() => vi.fn())
vi.mock('@/lib/waiver-wire/settings-service', () => ({ getEffectiveLeagueWaiverSettings: waivers }))

import { isFirstComeLeague, leagueReleaseTiming } from '@/lib/guillotine/releaseTiming'

const ask = (over: Record<string, unknown> = {}) => leagueReleaseTiming({ leagueId: 'L1', timing: 'next_waiver_run', settings: {}, week: 4, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  waivers.mockResolvedValue({ normalizedWaiverType: 'faab' })
})

describe('leagueReleaseTiming', () => {
  it('🛑 is immediate in a first-come league, whatever the setting says', async () => {
    waivers.mockResolvedValue({ normalizedWaiverType: 'fcfs' })
    expect(await ask()).toBe('immediate')
    expect(await isFirstComeLeague('L1')).toBe(true)
  })

  it('[control] a FAAB or rolling league keeps its setting', async () => {
    expect(await ask()).toBe('next_waiver_run')
    waivers.mockResolvedValue({ normalizedWaiverType: 'rolling' })
    expect(await ask()).toBe('next_waiver_run')
  })

  it('"free agents from week N" still makes it immediate, without reading the waiver settings', async () => {
    const settings = { guillotineFreeAgencyFromWeek: 4 }
    expect(await ask({ settings })).toBe('immediate')
    expect(await ask({ settings, week: 3 })).toBe('next_waiver_run')
    waivers.mockClear()
    expect(await ask({ timing: 'immediate' })).toBe('immediate')
    expect(waivers).not.toHaveBeenCalled()
  })

  it('waiver settings that cannot be read change nothing', async () => {
    waivers.mockRejectedValue(new Error('down'))
    expect(await ask()).toBe('next_waiver_run')
  })
})
