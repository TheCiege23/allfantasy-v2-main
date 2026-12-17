/**
 * How a chop's released players can be had (Guilly audit, 2026-12-15). The survivors' alert knew "free agents now"
 * and "the next waiver run"; a live auction and a bye day are neither.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: vi.fn() }))

import { chopClaimRoute } from '@/lib/guillotine/chopClaimRouteLoad'

const AUCTION = { guillotineChopAuction: { enabled: true, minutesPerPlayer: 2, startDelayMinutes: 30 } }
const base = { leagueId: 'L1', sport: 'NBA', season: 2026, settings: {}, week: 8, timing: 'next_waiver_run' }
const now = new Date('2026-12-14T15:00:00Z')
const faab = async () => 'faab'
const noBye = vi.fn(async () => null)

describe('chopClaimRoute', () => {
  it('the live auction comes first, even over an immediate release: its players are held', async () => {
    for (const timing of ['next_waiver_run', 'immediate']) {
      expect(await chopClaimRoute({ ...base, settings: AUCTION, timing }, { waiverType: faab, byeDayKey: noBye, now })).toEqual({ kind: 'auction', startDelayMinutes: 30 })
    }
  })

  it('an auction league off FAAB has no auction, so its players go the usual way', async () => {
    expect(await chopClaimRoute({ ...base, settings: AUCTION }, { waiverType: async () => 'rolling', byeDayKey: noBye, now })).toEqual({ kind: 'waivers' })
    expect(await chopClaimRoute({ ...base, settings: AUCTION, timing: 'immediate' }, { waiverType: async () => 'fcfs', byeDayKey: noBye, now })).toEqual({ kind: 'free_agents' })
  })

  it('a bye day is the week AFTER the chop, and its bids settle the morning after it', async () => {
    const byeDayKey = vi.fn(async () => '2026-12-14')
    expect(await chopClaimRoute(base, { byeDayKey, now })).toEqual({ kind: 'bye_day', awardAt: new Date('2026-12-15T12:00:00Z') })
    expect(byeDayKey).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L1', sport: 'NBA', season: 2026, week: 9 }))
  })

  it('a chop that lands after the hold has lifted waits for the next run', async () => {
    expect(await chopClaimRoute(base, { byeDayKey: async () => '2026-12-14', now: new Date('2026-12-15T12:00:00Z') })).toEqual({ kind: 'waivers' })
  })

  it('reads nothing for a league with neither, and a failed read keeps the old answer', async () => {
    const waiverType = vi.fn(faab)
    expect(await chopClaimRoute(base, { waiverType, byeDayKey: noBye, now })).toEqual({ kind: 'waivers' })
    expect(waiverType).not.toHaveBeenCalled()
    const fails = async () => { throw new Error('down') }
    expect(await chopClaimRoute({ ...base, settings: AUCTION }, { waiverType: fails, byeDayKey: fails, now })).toEqual({ kind: 'waivers' })
  })
})
