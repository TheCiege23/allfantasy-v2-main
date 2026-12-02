// @vitest-environment jsdom
/**
 * Owner, 2026-12-02: the live Chop page ranks a roto league by roto (lib/guillotine/chopPreviewLoad.ts), and a bye day
 * is announced on the day (components/guillotine/GuillySurvivalBoard.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, act } from '@testing-library/react'

vi.mock('server-only', () => ({}))
const { db, m } = vi.hoisted(() => ({
  db: {
    league: { findUnique: vi.fn() },
    redraftSeason: { findFirst: vi.fn() },
    guillotineSeason: { findFirst: vi.fn() },
    guillotineRosterState: { findFirst: vi.fn(), findMany: vi.fn() },
    redraftRoster: { findMany: vi.fn() },
    roster: { findMany: vi.fn() },
    guillotinePeriodScore: { findMany: vi.fn() },
    redraftRosterPlayer: { groupBy: vi.fn() },
  },
  m: { config: vi.fn(), score: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: m.config }))
vi.mock('@/lib/guillotine/GuillotineWeekEvaluator', () => ({ getDraftSlotByRoster: vi.fn(async () => ({})) }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: vi.fn(async () => new Map()) }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ scoreRosterForWeek: m.score }))

import { loadChopPreview } from '@/lib/guillotine/chopPreviewLoad'
import { GuillySurvivalBoard } from '@/components/guillotine/GuillySurvivalBoard'
import { boardFromNativeSummary, type NativeBoardSummary } from '@/lib/guillotine/survivalBoardModel'

// A has more fantasy points; B wins every category but one, so the roto chop takes A.
const STATS: Record<string, Record<string, number>> = {
  'rr-a': { r: 2, hr: 0, rbi: 2, sb: 0, h: 5, ab: 30, w: 0, sv: 0, so: 4, er: 9, outs: 30, p_h: 12, p_bb: 5 },
  'rr-b': { r: 8, hr: 3, rbi: 9, sb: 2, h: 12, ab: 36, w: 2, sv: 1, so: 3, er: 2, outs: 54, p_h: 8, p_bb: 2 },
}
const POINTS: Record<string, number> = { 'rr-a': 90, 'rr-b': 60 }

function arrange(settings: Record<string, unknown>) {
  m.config.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 26, teamsPerChop: 1, tiebreakerOrder: ['season_points'], dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run' })
  db.league.findUnique.mockResolvedValue({ settings, guillotineEndgame: 'last_team_standing', sport: 'MLB' })
  db.redraftSeason.findFirst.mockResolvedValue({ id: 's1', season: 2027, currentWeek: 3 })
  db.guillotineSeason.findFirst.mockResolvedValue({ currentScoringPeriod: 2 })
  db.guillotineRosterState.findFirst.mockResolvedValue({ choppedInPeriod: 2 })
  db.guillotineRosterState.findMany.mockResolvedValue([])
  db.redraftRoster.findMany.mockResolvedValue([{ id: 'rr-a', ownerId: 'ua', teamName: 'Aces' }, { id: 'rr-b', ownerId: 'ub', teamName: 'Bats' }])
  db.roster.findMany.mockResolvedValue([
    { id: 'R-a', platformUserId: 'ua', redraftRosterId: 'rr-a', faabRemaining: 100, waiverPriority: 1 },
    { id: 'R-b', platformUserId: 'ub', redraftRosterId: 'rr-b', faabRemaining: 100, waiverPriority: 2 },
  ])
  db.guillotinePeriodScore.findMany.mockResolvedValue([])
  db.redraftRosterPlayer.groupBy.mockResolvedValue([])
  m.score.mockImplementation(async ({ rosterId }: { rosterId: string }) => ({ points: POINTS[rosterId], benchPoints: 0, statTotals: STATS[rosterId] }))
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('the live chop line in a roto league', () => {
  it('🛑 ranks the period by roto, as the chop will: the team with more fantasy points is the one on the block', async () => {
    arrange({ guillotine_chop_scoring: 'roto' })
    const p = await loadChopPreview('L1')
    if ('error' in p) throw new Error(p.error)
    const by = Object.fromEntries(p.rows.map((t) => [t.rosterId, t.points]))
    expect(by['R-b']).toBeGreaterThan(by['R-a']!)
  })

  it('[control] a points league still ranks fantasy points', async () => {
    arrange({})
    const p = await loadChopPreview('L1')
    if ('error' in p) throw new Error(p.error)
    expect(Object.fromEntries(p.rows.map((t) => [t.rosterId, t.points]))).toEqual({ 'R-a': 90, 'R-b': 60 })
  })
})

const summary = (over: Partial<NativeBoardSummary> = {}): NativeBoardSummary => ({
  weekOrPeriod: 5,
  myRosterId: 'a',
  dangerTiers: [
    { rosterId: 'a', displayName: 'Alpha', tier: 'safe', pointsFromChopZone: 4 },
    { rosterId: 'b', displayName: 'Bravo', tier: 'chop_zone', pointsFromChopZone: 0 },
  ],
  home: { scores: { a: 18, b: 14 } },
  ...over,
})

describe('the Chop page', () => {
  it('a roto league says roto, not score', () => {
    const b = boardFromNativeSummary(summary({ config: { chopScoring: 'roto' } }))
    expect(b.roto).toBe(true)
    render(<GuillySurvivalBoard board={b} />)
    expect(screen.getByText('Lowest roto total is chopped')).toBeTruthy()
  })

  it('🛑 announces the bye day on the day itself, and not the day before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-08T17:00:00Z')) // Tuesday 12:00 ET
    const b = boardFromNativeSummary(summary({ byeDay: { date: '2026-12-08', awardAt: '2026-12-09T12:00:00.000Z' } }))
    await act(async () => { render(<GuillySurvivalBoard board={b} />) })
    expect(screen.getByTestId('gsb-bye-day').textContent).toMatch(/No games count today\..*Wednesday 7:00 AM ET/)
    cleanup()
    vi.setSystemTime(new Date('2026-12-08T03:00:00Z')) // Monday 22:00 ET
    await act(async () => { render(<GuillySurvivalBoard board={b} />) })
    expect(screen.queryByTestId('gsb-bye-day')).toBeNull()
  })
})
