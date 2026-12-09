import { describe, expect, it, vi } from 'vitest'
import { loadFormerManagerHistory, summarizeFormerManagerHistory } from '@/lib/inactive-manager/loadFormerManagerHistory'
import { formerLineupProjection, readFormerManagerHistory } from '@/lib/inactive-manager/formerManagerProfile'
import { readManagedLineups } from '@/lib/inactive-manager/inactiveManagerMode'
import { autopilotFaabBid } from '@/lib/inactive-manager/autopilotWaivers'

vi.mock('server-only', () => ({}))

describe('former manager profile', () => {
  it('counts distinct lineup weeks and trades and caps the lineup preference', () => {
    const history = readFormerManagerHistory(summarizeFormerManagerHistory({
      lineups: [{ week: 7, starterIds: ['starter', 'starter'] }, { week: 7, starterIds: ['edit'] }, { week: 6, starterIds: ['starter', 'edit'] }],
      claims: [{ faabBid: 0 }, { faabBid: 20 }, { faabBid: null }],
      trades: [['rp', 'rp'], ['RP'], ['SP']],
    }))
    expect(history).toEqual({ lineupWeeks: 2, preferredStarters: ['starter'], waiverClaims: 3, medianBid: 10,
      completedTrades: 3, preferredTradePositions: ['RP'] })
    expect(formerLineupProjection(history, 'starter', 10)).toBe(10.25)
    expect(formerLineupProjection(history, 'starter', 80)).toBe(80.5)
    expect(formerLineupProjection(history, 'starter', null)).toBeNull()
  })

  it('expires an orphan takeover when the league rolls over', () => {
    const settings = { af_managed_lineups: {
      orphan: { since: 'start', byUserId: 'commissioner', autopilot: { style: 'win_now', since: 'start', byUserId: 'commissioner', takeoverSeason: 2026 } },
      continuing: { since: 'start', byUserId: 'commissioner', autopilot: { style: 'win_now', since: 'start', byUserId: 'commissioner' } },
    } }
    expect(Object.keys(readManagedLineups(settings, 2026))).toEqual(['orphan', 'continuing'])
    expect(Object.keys(readManagedLineups(settings, 2027))).toEqual(['continuing'])
  })

  it('requires attributed history and respects the league bid and remaining budget', async () => {
    expect(summarizeFormerManagerHistory({ lineups: [{ week: 7, starterIds: ['p'] }], claims: [{ faabBid: 8 }], trades: [['RP']] })).toBeNull()
    await expect(loadFormerManagerHistory({ id: 'league', season: 2026, platform: 'allfantasy', sport: 'MLB' }, { id: 'team', platformUserId: 'open-slot-team' })).resolves.toBeNull()
    const args = { style: 'win_now' as const, faab: true, budget: 100, remaining: 17, minBid: 2, allowZero: false, formerMedianBid: 60 }
    expect(autopilotFaabBid(args)).toBe(15)
    expect(autopilotFaabBid({ ...args, remaining: 1 })).toBe('unaffordable')
    expect(autopilotFaabBid({ ...args, minimumOnly: true })).toBe(2)
  })
})
