import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The MLB pitcher starts maximum (owner, 2026-12-02: "A. yes add it") — a Fantrax-style points league with weekly
 * roster locks caps how many games its starting pitchers may START in a week; starts past it score nothing for
 * pitching, relief appearances always count, and the day that reaches the cap counts in full (lib/redraft/gamesLimits.ts).
 * A start is the provider's own `POS: 'S'` on the pitching line (lib/scoring-runtime/mlbStatNormalization.ts).
 */

const { db } = vi.hoisted(() => ({
  db: {
    league: { findFirst: vi.fn(), findUnique: vi.fn() },
    redraftSeason: { findFirst: vi.fn() },
    redraftRosterPlayer: { findMany: vi.fn() },
    playerWeeklyScore: { findUnique: vi.fn() },
    playerDailyScore: { findMany: vi.fn() },
    roster: { findMany: vi.fn() },
    afRosterLineupAssignment: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/devy/scoringEligibilityEngine', () => ({ leagueUsesDevyEngine: vi.fn(async () => false), calculateOfficialTeamScore: vi.fn() }))
vi.mock('@/lib/c2c/scoringEngine', () => ({ leagueUsesC2CEngine: vi.fn(async () => false), updateC2CMatchupScores: vi.fn() }))
vi.mock('@/lib/events', () => ({ getPlatformEvents: () => ({ emit: vi.fn(async () => undefined) }), EVENT: {} }))
vi.mock('@/lib/sports-evidence/gates', () => ({ isSportsDataEnabled: () => false }))

import { normalizeMlbGameStats } from '@/lib/scoring-runtime/mlbStatNormalization'
import { applyGamesLimits, parseGamesLimits, pitcherStartsOverCap, weeklyLineupCompatibleLimits } from '@/lib/redraft/gamesLimits'
import { scoreRosterForWeek } from '@/lib/redraft/scoringEngine'

describe('a start, from the provider line', () => {
  it('POS S is a start, POS R a relief appearance; a batting line carries neither', () => {
    expect(normalizeMlbGameStats({ group: 'pitching', stats: { POS: 'S', IP: 6, K: 7, ER: 2 } }).stats).toMatchObject({ gs: 1, so: 7, qs: 1 })
    expect(normalizeMlbGameStats({ group: 'pitching', stats: { POS: 'R', IP: 1, K: 2 } }).stats).toMatchObject({ gs: 0 })
    expect(normalizeMlbGameStats({ group: 'batting', stats: { POS: 'S', AB: 4, H: 2 } }).stats).not.toHaveProperty('gs')
  })
})

describe('the setting', () => {
  it('MLB only, a whole number of starts from 1 to 20', () => {
    expect(parseGamesLimits({ pitcherStartsMax: 7 }, 'MLB', {})).toEqual({ ok: true, value: { pitcherStartsMax: 7 } })
    expect(parseGamesLimits({ pitcherStartsMax: 0 }, 'MLB', {}).ok).toBe(false)
    expect(parseGamesLimits({ pitcherStartsMax: 21 }, 'MLB', {}).ok).toBe(false)
    expect(parseGamesLimits({ pitcherStartsMax: 7 }, 'NBA', {}).ok).toBe(false)
  })

  it('🛑 it alone works with weekly lineups; the innings and games rules still need daily', () => {
    expect(weeklyLineupCompatibleLimits({ pitcherStartsMax: 7 })).toBe(true)
    expect(weeklyLineupCompatibleLimits({ pitcherStartsMax: 7, inningsMax: 60 })).toBe(false)
    expect(weeklyLineupCompatibleLimits(null)).toBe(false)
  })
})

describe('the rule', () => {
  const day = (d: string, gs: number) => ({ day: d, stats: { gs, so: 5 } })
  it('🛑 the day that reaches the cap counts in full; later starts drop; relief days never drop', () => {
    // Cap 2. Mon: one start (1). Wed: two starts (reaches 3 — the whole day counts). Fri: a start (dropped) and a relief day (kept).
    const lines = [day('2026-05-04', 1), day('2026-05-06', 1), day('2026-05-06', 1), day('2026-05-08', 1), day('2026-05-08', 0)]
    const r = pitcherStartsOverCap(lines, 2)
    expect([...r.drop]).toEqual([3])
    expect(r.used).toBe(3)
    expect(r.maxReached).toBe(true)
  })

  it('daily lineups: a start past the cap loses its pitching, and a two-way player keeps his batting', () => {
    const e = (d: string, playerId: string, stats: Record<string, number>) => ({ day: d, playerId, slot: 'SP', positions: ['SP'], gamesPlayed: 1, stats })
    const out = applyGamesLimits({
      sport: 'MLB', limits: { pitcherStartsMax: 1 }, scoringMode: 'points', seats: new Map(), prior: [],
      week: [e('2026-05-04', 'a', { gs: 1, so: 8, ip: 6 }), e('2026-05-06', 'b', { gs: 1, so: 9, ip: 7, h: 1, ab: 3 })],
    })
    expect(out.stats[0]).toEqual({ gs: 1, so: 8, ip: 6 })
    expect(out.stats[1]).toEqual({ h: 1, ab: 3 })
    expect(out.summary.starts).toEqual({ used: 1, max: 1, maxReached: true })
  })
})

describe('🛑 weekly lineups (Fantrax-style weekly roster locks)', () => {
  const WEEKLY: Record<string, Record<string, number>> = {
    p1: { gs: 2, so: 14, ip: 12, w: 1 },
    p2: { gs: 2, so: 11, ip: 11, w: 1 },
  }
  const DAILY = [
    { playerId: 'p1', sport: 'MLB', scoringDay: new Date('2026-05-04T00:00:00Z'), stats: { gs: 1, so: 7, ip: 6, w: 1 } },
    { playerId: 'p2', sport: 'MLB', scoringDay: new Date('2026-05-06T00:00:00Z'), stats: { gs: 1, so: 5, ip: 5 } },
    { playerId: 'p1', sport: 'MLB', scoringDay: new Date('2026-05-09T00:00:00Z'), stats: { gs: 1, so: 7, ip: 6 } },
    { playerId: 'p2', sport: 'MLB', scoringDay: new Date('2026-05-10T00:00:00Z'), stats: { gs: 1, so: 6, ip: 6, w: 1 } },
  ]
  function arrange(settings: Record<string, unknown>, daily = DAILY) {
    db.league.findFirst.mockResolvedValue({ sport: 'MLB', settings, platform: 'manual', leagueVariant: null, leagueType: 'redraft' })
    db.league.findUnique.mockResolvedValue({ sport: 'MLB', settings })
    db.roster.findMany.mockResolvedValue([])
    db.afRosterLineupAssignment.findMany.mockResolvedValue([])
    db.redraftRosterPlayer.findMany.mockResolvedValue(['p1', 'p2'].map((id) => ({ playerId: id, position: 'SP', slotType: 'SP', rosterId: 'R', sport: 'MLB', playerName: id, droppedAt: null })))
    db.playerWeeklyScore.findUnique.mockImplementation(async ({ where }: { where: { playerId_week_season_sport: { playerId: string } } }) => ({
      playerId: where.playerId_week_season_sport.playerId, sport: 'MLB', stats: WEEKLY[where.playerId_week_season_sport.playerId], isFinalized: true,
    }))
    db.playerDailyScore.findMany.mockResolvedValue(daily)
  }
  const score = () => scoreRosterForWeek({ leagueId: 'L1', rosterId: 'R', week: 6, seasonYear: 2026 })
  beforeEach(() => vi.clearAllMocks())

  it('cap 3: the fourth start (p2, Sunday) is taken out of p2\'s week; everything else counts', async () => {
    arrange({ games_limits: { pitcherStartsMax: 3 } })
    const r = await score()
    expect(r.statTotals).toMatchObject({ gs: 3, so: 19, ip: 17, w: 1 })
  })

  it('[control] no cap: all four starts count, and no daily read', async () => {
    arrange({})
    const r = await score()
    expect(r.statTotals).toMatchObject({ gs: 4, so: 25, ip: 23, w: 2 })
    expect(db.playerDailyScore.findMany).not.toHaveBeenCalled()
  })

  it('a pitcher who started with no day lines yet is MISSING, never scored over the cap', async () => {
    arrange({ games_limits: { pitcherStartsMax: 3 } }, DAILY.filter((d) => d.playerId === 'p1'))
    const r = await score()
    expect(r.missingPlayerIds).toEqual(['p2'])
  })
})
