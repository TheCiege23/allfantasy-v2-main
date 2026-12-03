/**
 * Server paths for "What you need tonight": the survival outlook counts today's games (Eastern date) only for a
 * daily-lineup league, and `loadTonightNeed` (the lineup screen's `?view=tonight`) assembles the Chop page's
 * summary parts and returns the same card — or null, without reading the outlook, outside a daily-lineup league.
 * Prisma is mocked; nothing calls a provider.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  games: [] as Array<Record<string, unknown>>,
  daily: true,
  settings: {} as Record<string, unknown>,
  viewer: 'R1' as string | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ sport: 'NBA', season: 2026, settings: h.settings })) },
    roster: {
      findMany: vi.fn(async () => [
        { id: 'R1', platformUserId: 'u1', redraftRosterId: 'rr1' },
        { id: 'R2', platformUserId: 'u2', redraftRosterId: 'rr2' },
      ]),
    },
    redraftSeason: { findFirst: vi.fn(async () => ({ id: 'S', season: 2026, currentWeek: 6 })) },
    redraftRoster: { findMany: vi.fn(async () => [{ id: 'rr1', ownerId: 'o1' }, { id: 'rr2', ownerId: 'o2' }]) },
    redraftRosterPlayer: {
      findMany: vi.fn(async () => [
        { rosterId: 'rr1', playerId: 'p1', team: 'BOS', slotType: 'starter', position: 'PG' },
        { rosterId: 'rr1', playerId: 'p2', team: 'LAL', slotType: 'starter', position: 'C' },
        { rosterId: 'rr2', playerId: 'p3', team: 'LAL', slotType: 'starter', position: 'SF' },
      ]),
    },
  },
}))
vi.mock('@/lib/redraft/weekGames', () => ({ readWeekGames: vi.fn(async () => h.games) }))
vi.mock('@/lib/redraft/weekLineupSlots', () => ({ loadWeekLineups: vi.fn(async () => new Map()), weekSlotType: (p: { slotType: string }) => p.slotType }))
vi.mock('@/lib/scoring-runtime/canonicalNflRedraftScoringRuntime', () => ({ isNflRedraftScoringStarterSlot: (s: string) => s === 'starter' }))
vi.mock('@/lib/season-week/dailySportSeasonStarts', () => ({ resolveDailySportWeekWindow: () => ({ start: new Date(0), end: new Date(1) }) }))
vi.mock('@/lib/af-projections/leagueProjectionSchedule', () => ({ projectionTeamKey: (_s: string, t: string | null) => (t ? t.toUpperCase() : null) }))
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({
  loadLeaguePlayerMetrics: vi.fn(async () => ({
    season: 2026,
    unit: 'fantasy points',
    rows: [
      { rosterPlayerId: 'p1', team: 'BOS', weekly: 60 },
      { rosterPlayerId: 'p2', team: 'LAL', weekly: 40 },
      { rosterPlayerId: 'p3', team: 'LAL', weekly: 30 },
    ],
  })),
}))
vi.mock('@/lib/guillotine/byeDayLoad', () => ({ guillotineByeDayKey: vi.fn(async () => null) }))
vi.mock('@/lib/redraft/dailyLineups', () => ({ isDailyLineupScoringEnabled: () => h.daily }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({
  getGuillotineConfig: vi.fn(async () => ({ sport: 'NBA', eliminationStartWeek: 1, eliminationEndWeek: 20, teamsPerChop: 1 })),
}))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({
  findViewerRosterId: vi.fn(async () => h.viewer),
  resolveGuillotineLiveWeek: vi.fn(async () => 6),
  resolveGuillotineCalendarWeek: vi.fn(async () => 6),
}))

import { loadSurvivalOutlook } from '@/lib/guillotine/survivalOutlookLoad'
import { loadTonightNeed } from '@/lib/guillotine/tonightNeedLoad'

// 3 pm Eastern on Thursday 2026-12-03.
const NOW = new Date('2026-12-03T20:00:00Z')
const game = (home: string, away: string, status: string, startIso: string) => ({ homeTeam: home, awayTeam: away, status, startTime: new Date(startIso), source: 'x', fetchedAt: NOW, season: 2026, week: 6 })

beforeEach(() => {
  h.daily = true
  h.settings = {}
  h.viewer = 'R1'
  h.games = [
    game('BOS', 'NYK', 'final', '2026-12-02T00:30:00Z'), // Tue night Eastern, final
    game('BOS', 'MIA', 'scheduled', '2026-12-04T00:30:00Z'), // 7:30 pm Eastern TONIGHT (UTC date is tomorrow)
    game('LAL', 'PHX', 'scheduled', '2026-12-05T03:00:00Z'), // Friday night Eastern
    game('LAL', 'DEN', 'scheduled', '2026-12-07T03:00:00Z'), // Sunday night Eastern
  ]
})

describe('survival outlook: tonight', () => {
  it("🛑 counts tonight by the EASTERN date — a 7:30 pm tip whose UTC date is tomorrow is tonight's game", async () => {
    const o = await loadSurvivalOutlook('L', 6, NOW, { tonight: true })
    // R1: p1 (BOS: 2 games, 1 left, tonight; 60/2 = 30 tonight) and p2 (LAL: 2 left, none tonight).
    expect(o?.R1).toMatchObject({ playersLeft: 2, playersTonight: 1, gamesTonight: 1, tonightProjection: 30 })
    expect(o?.R2).toMatchObject({ playersTonight: 0, gamesTonight: 0, tonightProjection: 0 })
  })

  it('a weekly-lineup league, or a caller that did not ask, gets the outlook exactly as before', async () => {
    expect(await loadSurvivalOutlook('L', 6, NOW)).toEqual({
      R1: { playersLeft: 2, starters: 2, gamesLeft: 3, remainingProjection: 70, partial: false },
      R2: { playersLeft: 1, starters: 1, gamesLeft: 2, remainingProjection: 30, partial: false },
    })
    h.daily = false
    expect((await loadSurvivalOutlook('L', 6, NOW, { tonight: true }))?.R1).not.toHaveProperty('playersTonight')
  })
})

describe('loadTonightNeed (?view=tonight)', () => {
  const watch = {
    week: 6,
    chopCount: 1,
    chopLine: 50,
    dangerTiers: [
      { rosterId: 'R1', displayName: 'Mine', tier: 'safe' as const, pointsFromChopZone: 10 },
      { rosterId: 'R2', displayName: 'Rival', tier: 'chop_zone' as const, pointsFromChopZone: 0 },
    ],
    scores: { R1: 60, R2: 50 },
    seasonPoints: {},
  }
  const deps = {
    loadWatch: vi.fn(async () => watch),
    loadPlan: vi.fn(async () => ({ week: 6, chopCount: 1 })),
    loadField: vi.fn(async () => []),
    now: NOW,
  }

  it('builds the card from the same parts the Chop page holds', async () => {
    const n = await loadTonightNeed('L', 'u1', deps)
    // Rival finishes 50 + 30 = 80, so Mine needs 20 more and is projected to add 70; 1 player tonight (proj 30).
    expect(n).toMatchObject({ state: 'on_pace', required: 20, projectedAdd: 70, playersTonight: 1, tonightProjection: 30, chasing: { name: 'Rival' } })
  })

  it('null, without reading the outlook, outside a daily-lineup league or in a roto chop', async () => {
    const loadOutlook = vi.fn(async () => null)
    h.daily = false
    expect(await loadTonightNeed('L', 'u1', { ...deps, loadOutlook })).toBeNull()
    h.daily = true
    h.settings = { guillotine_chop_scoring: 'roto' }
    expect(await loadTonightNeed('L', 'u1', { ...deps, loadOutlook })).toBeNull()
    expect(loadOutlook).not.toHaveBeenCalled()
  })

  it('null for a member with no team, and on a night nobody plays', async () => {
    h.viewer = null
    expect(await loadTonightNeed('L', 'u1', deps)).toBeNull()
    h.viewer = 'R1'
    h.games = h.games.filter((g) => g.awayTeam !== 'MIA')
    expect(await loadTonightNeed('L', 'u1', deps)).toBeNull()
  })
})
