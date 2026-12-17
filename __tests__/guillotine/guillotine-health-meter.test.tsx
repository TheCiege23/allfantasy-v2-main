/**
 * The league-health meter watches a Guilly league (guillotine audit, 2026-12-02):
 *   - a stuck chop, a chopped team's unpaid FAAB, and a chopped team still holding players are flagged;
 *   - only this season's records count, and a tie waiting for the commissioner's pick comes first (2026-12-16);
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
  season: vi.fn(),
  league: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    guillotineEventLog: { findMany: db.events },
    guillotineSeason: { findFirst: db.gSeason },
    redraftRoster: { count: db.holding },
    redraftSeason: { findFirst: db.season },
    league: { findUnique: db.league },
  },
}))

import { guillotineHealthAlerts, loadGuillotineHealthSignals } from '@/lib/guillotine/guillotineHealthSignals'
import { buildCommissionerHealthSnapshot } from '@/lib/commissioner-hub/commissionerHubHealth'
import { computeActivityScore } from '@/lib/league-health/activityScore'
import { LeagueHealthCard } from '@/components/league-settings/hub/LeagueHealthCard'

describe('the Guilly facts the meter reads', () => {
  beforeEach(() => {
    db.events.mockReset(); db.gSeason.mockReset(); db.holding.mockReset()
    db.season.mockReset().mockResolvedValue({ id: 'S26', season: 2026 })
    db.league.mockReset().mockResolvedValue({ settings: {} })
  })

  it("🛑 last season's stuck chop says nothing about this one", async () => {
    db.events.mockResolvedValue([{ eventType: 'chop_stuck', metadata: { seasonId: 'S25', week: 9, escalatedAt: 'x' } }])
    db.gSeason.mockResolvedValue({ currentScoringPeriod: 2 })
    db.holding.mockResolvedValue(0)
    expect((await loadGuillotineHealthSignals('L'))?.stuckChopWeek).toBeNull()
    db.events.mockResolvedValue([{ eventType: 'chop_stuck', metadata: { seasonId: 'S26', week: 9 } }])
    expect((await loadGuillotineHealthSignals('L'))?.stuckChopWeek).toBe(9) // control
  })

  it('🛑 a tie waiting for the commissioner comes first, with the time it closes, and goes once the window does', async () => {
    db.events.mockResolvedValue([])
    db.gSeason.mockResolvedValue({ currentScoringPeriod: 5 })
    db.holding.mockResolvedValue(1)
    db.league.mockResolvedValue({ settings: { guillotine_commissioner_tiebreaks: { '2026:6': { tiedRosterIds: ['a', 'b'], needed: 1, requestedAt: '2026-11-15T12:00:00.000Z' } } } })
    const open = await loadGuillotineHealthSignals('L', new Date('2026-11-15T13:00:00.000Z'))
    const alerts = guillotineHealthAlerts('L', open!)
    expect(alerts.map((a) => a.id)).toEqual(['guillotine-tiebreak-waiting', 'guillotine-chopped-holding'])
    expect(alerts[0]).toMatchObject({
      text: "Week 6's chop is tied. You pick who goes.",
      detail: 'The chop is waiting for you. Pick by Sunday at 7 PM ET, or your league’s next tiebreak rule decides.',
      href: '/league/L/guillotine-tiebreak',
    })
    expect((await loadGuillotineHealthSignals('L', new Date('2026-11-16T01:00:00.000Z')))?.tiebreak).toBeNull()
  })

  it('🛑 a stuck chop for a week no chop has settled, an unpaid payout, a chopped team holding players', async () => {
    db.events.mockResolvedValue([
      { eventType: 'chop_stuck', metadata: { key: 's:w5', seasonId: 'S26', week: 5, escalatedAt: 'x' } }, // settled since: not stuck now
      { eventType: 'chop_stuck', metadata: { key: 's:w7', seasonId: 'S26', week: 7 } },
      { eventType: 'faab_split_pending', metadata: { key: 'k' } },
    ])
    db.gSeason.mockResolvedValue({ currentScoringPeriod: 6 })
    db.holding.mockResolvedValue(2)
    const s = await loadGuillotineHealthSignals('L')
    expect(s).toEqual({ tiebreak: null, stuckChopWeek: 7, pendingFaabPayouts: 1, choppedTeamsHoldingPlayers: 2 })
    expect(db.holding.mock.calls[0]![0]).toEqual({ where: { leagueId: 'L', seasonId: 'S26', isEliminated: true, players: { some: { droppedAt: null } } } })
    const alerts = guillotineHealthAlerts('L', s!)
    expect(alerts.map((a) => a.id)).toEqual(['guillotine-chop-stuck', 'guillotine-faab-pending', 'guillotine-chopped-holding'])
    expect(alerts[0]!.text).toBe("Week 7's chop has not run")
    expect(alerts[0]!.href).toBe('/league/L/guillotine-tiebreak')
  })

  it('a league where every chop ran and paid has nothing to flag', async () => {
    db.events.mockResolvedValue([{ eventType: 'chop_stuck', metadata: { seasonId: 'S26', week: 4, escalatedAt: 'x' } }])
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
    buildCommissionerHealthSnapshot({ now: NOW, eliminatedRosterIds: eliminated, league: { id: 'l', name: 'L', platform: 'allfantasy', status: 'in_season', sport: 'NBA', leagueSize: rosters.length, rosters, currentWeek: 8, settings: { currentWeek: 8 }, ...over } } as never)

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
    expect(bb.lineupSubmissionRate).toBeNull()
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
    render(<LeagueHealthCard leagueId="lg1" />)
    const stuck = await screen.findByTestId('hub-health-alert-guillotine-chop-stuck')
    expect(stuck.textContent).toContain("Week 7's chop has not run")
    expect(stuck.querySelector('a')?.getAttribute('href')).toBe('/league/lg1/guillotine-tiebreak')
    expect(screen.getByTestId('hub-health-alert-guillotine-chopped-holding')).toBeTruthy()
    // A chop waiting on the commissioner is not "nobody needs you".
    expect(screen.getByTestId('hub-health-headline').textContent).toBe('No managers to check on')
  })
})
