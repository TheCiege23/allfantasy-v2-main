/**
 * The league-health meter watches a Guilly league (guillotine audit, 2026-12-02):
 *   - a stuck chop, a chopped team's unpaid FAAB, and a chopped team still holding players are flagged;
 *   - a chopped team's injured starters are not the league's;
 *   - a best ball league has no missed lineups (the optimizer sets them);
 *   - a Guilly league with trades off is not scored or warned for "zero trades".
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const db = vi.hoisted(() => ({
  events: vi.fn(),
  gSeason: vi.fn(),
  holding: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    guillotineEventLog: { findMany: db.events },
    guillotineSeason: { findFirst: db.gSeason },
    redraftRoster: { count: db.holding },
  },
}))

import { guillotineHealthAlerts, loadGuillotineHealthSignals } from '@/lib/guillotine/guillotineHealthSignals'
import { buildCommissionerHealthSnapshot } from '@/lib/commissioner-hub/commissionerHubHealth'
import { computeActivityScore } from '@/lib/league-health/activityScore'
// The alerts lead the Commissioner Hub in "This week" (2026-12-04), above the managers, not inside the health door.
import { ManagersNeedYou } from '@/components/league-settings/hub/ManagersNeedYou'

describe('the Guilly facts the meter reads', () => {
  beforeEach(() => {
    db.events.mockReset(); db.gSeason.mockReset(); db.holding.mockReset()
  })

  it('🛑 a stuck chop for a week no chop has settled, an unpaid payout, a chopped team holding players', async () => {
    db.events.mockResolvedValue([
      { eventType: 'chop_stuck', metadata: { key: 's:w5', week: 5, escalatedAt: 'x' } }, // settled since: not stuck now
      { eventType: 'chop_stuck', metadata: { key: 's:w7', week: 7 } },
      { eventType: 'faab_split_pending', metadata: { key: 'k' } },
    ])
    db.gSeason.mockResolvedValue({ currentScoringPeriod: 6 })
    db.holding.mockResolvedValue(2)
    const s = await loadGuillotineHealthSignals('L')
    expect(s).toEqual({ stuckChopWeek: 7, pendingFaabPayouts: 1, choppedTeamsHoldingPlayers: 2 })
    expect(db.holding.mock.calls[0]![0]).toEqual({ where: { leagueId: 'L', isEliminated: true, players: { some: { droppedAt: null } } } })
    const alerts = guillotineHealthAlerts('L', s!)
    expect(alerts.map((a) => a.id)).toEqual(['guillotine-chop-stuck', 'guillotine-faab-pending', 'guillotine-chopped-holding'])
    expect(alerts[0]!.text).toBe("Week 7's chop has not run")
    expect(alerts[0]!.href).toBe('/league/L/guillotine-tiebreak')
  })

  it('a league where every chop ran and paid has nothing to flag', async () => {
    db.events.mockResolvedValue([{ eventType: 'chop_stuck', metadata: { week: 4, escalatedAt: 'x' } }])
    db.gSeason.mockResolvedValue({ currentScoringPeriod: 6 })
    db.holding.mockResolvedValue(0)
    expect(guillotineHealthAlerts('L', (await loadGuillotineHealthSignals('L'))!)).toEqual([])
  })

  it('a read that fails is null, never an exception', async () => {
    db.events.mockRejectedValue(new Error('db down'))
    expect(await loadGuillotineHealthSignals('L')).toBeNull()
  })
})

describe('the score itself', () => {
  const NOW = new Date('2026-12-02T12:00:00.000Z')
  const lineup = (status?: string) => ({ players: ['p1'], starters: ['p1'], lineup_sections: { starters: [{ id: 'p1', position: 'QB', ...(status ? { injuryStatus: status } : {}) }], bench: [] } })
  const empty = { players: ['p1'], starters: [], lineup_sections: { starters: [], bench: [{ id: 'p1', position: 'QB' }] } }
  const snap = (over: Record<string, unknown> = {}, rosters: unknown[] = [], eliminated?: Set<string>) =>
    buildCommissionerHealthSnapshot({ now: NOW, eliminatedRosterIds: eliminated, league: { id: 'l', name: 'L', sport: 'NBA', leagueSize: rosters.length, rosters, currentWeek: 8, settings: { currentWeek: 8 }, ...over } } as never)

  it('🛑 a chopped team\'s injured starters are left out', () => {
    const rosters = [{ id: 'a', platformUserId: 'u1', updatedAt: NOW, playerData: lineup() }, { id: 'b', platformUserId: 'u2', updatedAt: NOW, playerData: lineup('Out') }]
    expect(snap({ leagueType: 'guillotine' }, rosters).metrics.injuredStarters).toBe(1)
    expect(snap({ leagueType: 'guillotine' }, rosters, new Set(['b'])).metrics.injuredStarters).toBe(0)
  })

  it('🛑 best ball: no lineup is missed — the optimizer sets them', () => {
    const rosters = [{ id: 'a', platformUserId: 'u1', updatedAt: NOW, playerData: empty }, { id: 'b', platformUserId: 'u2', updatedAt: NOW, playerData: empty }]
    expect(snap({ leagueType: 'guillotine' }, rosters).metrics.missedLineups).toBe(2)
    const bb = snap({ leagueType: 'guillotine', settings: { currentWeek: 8, best_ball: true } }, rosters).metrics
    expect(bb.missedLineups).toBe(0)
    expect(bb.lineupSubmissionRate).toBe(1)
  })

  it('🛑 a Guilly league with trades off is not warned about zero trades, and scores the activity it can have', () => {
    const rosters = [{ id: 'a', platformUserId: 'u1', updatedAt: NOW, playerData: lineup() }, { id: 'b', platformUserId: 'u2', updatedAt: NOW, playerData: lineup() }]
    const off = snap({ leagueType: 'guillotine' }, rosters)
    const on = snap({ leagueType: 'guillotine', settings: { currentWeek: 8, guillotineSettings: { tradesAllowed: true } } }, rosters)
    const all = (s: ReturnType<typeof snap>) => [...s.alerts, ...s.recommendations].join(' | ')
    expect(all(off)).not.toMatch(/trade/i)
    expect(off.engagementScore).toBeGreaterThan(on.engagementScore)
  })

  it('trades left out of the activity score renormalise it; they are not counted as 0', () => {
    const base = { activeManagers: 10, numTeams: 10, totalWaiverClaims: 0 }
    expect(computeActivityScore({ ...base, totalTrades: null })).toBe(Math.round((30 / 50) * 100))
    expect(computeActivityScore({ ...base, totalTrades: 0 })).toBe(Math.round((30 / 70) * 100))
  })
})

describe('the meter shows them', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  it('🛑 a "Needs attention" list with each Guilly problem and where to fix it', async () => {
    const body = {
      source: { kind: 'native' }, format: 'guillotine', managers: [], managersRead: true,
      score: { available: true, score: 70, status: 'healthy', summary: '', confidencePct: 80, activeManagers: null, totalManagers: null, sub: { activity: 70, participation: null, fairness: 70, sustainability: 70 }, history: [] },
      alerts: guillotineHealthAlerts('lg1', { stuckChopWeek: 7, pendingFaabPayouts: 0, choppedTeamsHoldingPlayers: 1 }),
    }
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (String(u).includes('/health-summary') ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 404, json: async () => ({}) })))
    render(<ManagersNeedYou leagueId="lg1" />)
    const stuck = await screen.findByTestId('hub-health-alert-guillotine-chop-stuck')
    expect(stuck.textContent).toContain("Week 7's chop has not run")
    expect(stuck.querySelector('a')?.getAttribute('href')).toBe('/league/lg1/guillotine-tiebreak')
    expect(screen.getByTestId('hub-health-alert-guillotine-chopped-holding')).toBeTruthy()
  })
})
