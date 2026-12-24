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

  it('stays with the team until the commissioner changes the personality: no season cut-off', () => {
    const formerManagerHistory = { lineupWeeks: 4, preferredStarters: ['p'], waiverClaims: 2, medianBid: 9, completedTrades: 0, preferredTradePositions: [] }
    const settings = { season: 2027, af_managed_lineups: { r1: { since: 'start', byUserId: 'c', autopilot: { style: 'dynasty_owner', since: 'start', byUserId: 'c', takeoverSeason: 2026, formerManagerHistory } } } }
    expect(readManagedLineups(settings).r1?.autopilot).toEqual({ style: 'dynasty_owner', since: 'start', byUserId: 'c', formerManagerHistory })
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
