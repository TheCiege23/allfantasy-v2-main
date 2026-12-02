import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The bye day in scoring (lib/guillotine/byeDay.ts, lib/redraft/scoringEngine.ts): in a bye-day Guilly league, the
 * week after a chop is scored WITHOUT its first day. NBA 2026 weeks run Tuesday to Monday from 20 October, so week 5
 * opens on Tuesday 17 November; with the first chop in week 3, week 4 was a chop week and week 5 opens with a bye day.
 */

const { db, config } = vi.hoisted(() => ({
  db: {
    league: { findFirst: vi.fn(), findUnique: vi.fn() },
    redraftSeason: { findFirst: vi.fn() },
    redraftRosterPlayer: { findMany: vi.fn() },
    playerWeeklyScore: { findUnique: vi.fn() },
    playerDailyScore: { findMany: vi.fn() },
    roster: { findMany: vi.fn() },
    afRosterLineupAssignment: { findMany: vi.fn() },
  },
  config: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: config }))
vi.mock('@/lib/devy/scoringEligibilityEngine', () => ({ leagueUsesDevyEngine: vi.fn(async () => false), calculateOfficialTeamScore: vi.fn() }))
vi.mock('@/lib/c2c/scoringEngine', () => ({ leagueUsesC2CEngine: vi.fn(async () => false), updateC2CMatchupScores: vi.fn() }))
vi.mock('@/lib/events', () => ({ getPlatformEvents: () => ({ emit: vi.fn(async () => undefined) }), EVENT: {} }))
vi.mock('@/lib/sports-evidence/gates', () => ({ isSportsDataEnabled: () => false }))

import { scoreRosterForWeek } from '@/lib/redraft/scoringEngine'
import { clearGuillotineByeDayMemo } from '@/lib/guillotine/byeDayLoad'

const BYE_ON = { guillotine_bye_day: { enabled: true, fromWeek: 1 } }
const WEEK = { pts: 60, reb: 20, ast: 10 }
const BYE_LINE = { pts: 25, reb: 8, ast: 4 }

function arrange(settings: Record<string, unknown>, opts: { dailyRows?: boolean } = {}) {
  db.league.findFirst.mockResolvedValue({ sport: 'NBA', settings, platform: 'sleeper', leagueVariant: null, leagueType: 'guillotine' })
  db.roster.findMany.mockResolvedValue([])
  db.afRosterLineupAssignment.findMany.mockResolvedValue([])
  db.redraftRosterPlayer.findMany.mockResolvedValue([{ playerId: 'p1', position: 'PG', slotType: 'PG', rosterId: 'R', sport: 'NBA', playerName: 'p1', droppedAt: null }])
  db.playerWeeklyScore.findUnique.mockImplementation(async () => ({ playerId: 'p1', sport: 'NBA', stats: WEEK, isFinalized: true }))
  db.playerDailyScore.findMany.mockResolvedValue(
    opts.dailyRows === false
      ? []
      : [
          { playerId: 'p1', sport: 'NBA', scoringDay: new Date('2026-11-17T00:00:00Z'), stats: BYE_LINE },
          { playerId: 'p1', sport: 'NBA', scoringDay: new Date('2026-11-19T00:00:00Z'), stats: { pts: 35, reb: 12, ast: 6 } },
        ],
  )
  config.mockResolvedValue({ eliminationStartWeek: 3, eliminationEndWeek: 24 })
}

const score = () => scoreRosterForWeek({ leagueId: 'L1', rosterId: 'R', week: 5, seasonYear: 2026 })

beforeEach(() => {
  vi.clearAllMocks()
  clearGuillotineByeDayMemo()
})

describe('scoring a week that opens with a bye day', () => {
  it('🛑 the bye day counts for no one: the week is scored on the other days only', async () => {
    arrange({})
    const full = await score()
    // The same player whose week is only the non-bye days.
    db.playerWeeklyScore.findUnique.mockImplementation(async () => ({ playerId: 'p1', sport: 'NBA', stats: { pts: 35, reb: 12, ast: 6 }, isFinalized: true }))
    const without = await score()
    clearGuillotineByeDayMemo()
    arrange(BYE_ON)
    const bye = await score()
    expect(full.points).toBeGreaterThan(without.points)
    expect(bye.points).toBe(without.points)
    expect(bye.statTotals).toMatchObject({ pts: 35, reb: 12, ast: 6 })
  })

  it('[control] the setting off, or a week with no chop before it: the whole week, and no daily read', async () => {
    arrange({})
    const full = await score()
    expect(db.playerDailyScore.findMany).not.toHaveBeenCalled()
    clearGuillotineByeDayMemo()
    arrange(BYE_ON)
    config.mockResolvedValue({ eliminationStartWeek: 5, eliminationEndWeek: 24 })
    expect((await score()).points).toBe(full.points)
  })

  it('a weekly line with no daily lines yet is MISSING, never scored with the bye day in it', async () => {
    arrange(BYE_ON, { dailyRows: false })
    const r = await score()
    expect(r.missingPlayerIds).toEqual(['p1'])
    expect(r.allFinal).toBe(false)
  })
})
