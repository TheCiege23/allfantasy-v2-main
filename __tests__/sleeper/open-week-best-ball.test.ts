// @vitest-environment node
/**
 * Best ball totals from Sleeper while a week is being played (lib/sleeper/openWeekBestBall.ts), through the writer every
 * screen reads (lib/rankings-engine/sleeper-matchup-cache.ts). The rosters and points are a real Guilly final's, read from
 * Sleeper on 2026-12-27 with six games in progress.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sleeper = vi.hoisted(() => ({ getLeagueMatchups: vi.fn(), getLeagueInfo: vi.fn(), getAllPlayers: vi.fn() }))
const db = vi.hoisted(() => ({ metadata: vi.fn(), groupBy: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() }))
vi.mock('@/lib/sleeper-client', () => sleeper)
vi.mock('@/lib/core-app/leagueWeekMetadata', () => ({ readLeagueWeekMetadata: db.metadata }))
vi.mock('@/lib/prisma', () => {
  const weeklyMatchup = { groupBy: db.groupBy, findMany: db.findMany, updateMany: db.updateMany, deleteMany: db.deleteMany, createMany: db.createMany }
  return { prisma: { weeklyMatchup, $transaction: async (run: (tx: unknown) => unknown) => run({ weeklyMatchup }) } }
})

import { ensureMatchupsCached } from '@/lib/rankings-engine/sleeper-matchup-cache'
import { bestBallWeekPoints } from '@/lib/sleeper/openWeekBestBall'
import { importedBestBallSlots } from '@/lib/guillotine/bestBallOutlook'

const ROSTER = ['FLEX', 'FLEX', 'FLEX', 'FLEX', 'SUPER_FLEX', 'BN', 'BN', 'BN', 'BN', 'BN']
const POSITION: Record<string, string> = {
  '4984': 'QB', '6794': 'WR', '6813': 'RB', '8130': 'TE', '8138': 'RB', '8167': 'WR', '9221': 'RB',
  '9488': 'WR', '12501': 'WR', '12526': 'WR', '6801': 'WR', '8183': 'QB',
}
const PLAYERS = Object.fromEntries(Object.entries(POSITION).map(([id, position]) => [id, { player_id: id, position, fantasy_positions: [position] }]))

/** Sleeper's own answer mid-Sunday: the starter slots are empty, so the team shows 0 while its players have 86. */
const LEADER = {
  roster_id: 7, matchup_id: null, points: 0, starters: ['9221', '0', '0', '0', '0'], starters_points: [0, 0, 0, 0, 0],
  players: ['4984', '6794', '6813', '8130', '8138', '8167', '9221'],
  players_points: { '4984': 32.14, '6794': 11.9, '6813': 13.5, '8130': 5.2, '8138': 13.6, '8167': 10.06, '9221': 0 },
}
const RIVAL = {
  roster_id: 8, matchup_id: null, points: 27.2, starters: ['9488', '0', '0', '0', '0'], starters_points: [27.2, 0, 0, 0, 0],
  players: ['9488', '12501', '12526', '6801', '8183'],
  players_points: { '9488': 27.2, '12501': 16.5, '12526': 21.7, '6801': 7.3, '8183': 0 },
}
const CHOPPED = { roster_id: 5, matchup_id: null, points: 0, starters: [], starters_points: [], players: [], players_points: {} }

const league = (over: Record<string, unknown> = {}) => ({
  league_id: 'S', sport: 'nfl', status: 'in_season', roster_positions: ROSTER, ...over,
  settings: { best_ball: 1, leg: 16, last_scored_leg: 15, ...((over.settings as object) ?? {}) },
})
const saved = () => db.createMany.mock.calls.flatMap((c) => c[0].data as Array<{ week: number; rosterId: string; pointsFor: number; pointsAgainst: number; win: number }>)
const pointsOf = (rosterId: string, week = 16) => saved().find((r) => r.rosterId === rosterId && r.week === week)?.pointsFor

beforeEach(() => {
  vi.clearAllMocks()
  db.metadata.mockResolvedValue([{ season: 2026, status: 'in_season', settings: { leg: '16' }, bestBall: true }])
  // Weeks 15 and 16 are due a refresh; the rest were read a moment ago.
  db.groupBy.mockResolvedValue(Array.from({ length: 16 }, (_, i) => ({
    week: i + 1, _max: { updatedAt: i + 1 >= 15 ? new Date(0) : new Date() }, _sum: { pointsFor: 100 },
  })))
  db.findMany.mockResolvedValue([])
  sleeper.getLeagueInfo.mockResolvedValue(league())
  sleeper.getAllPlayers.mockResolvedValue(PLAYERS)
  sleeper.getLeagueMatchups.mockImplementation(async (_id: string, week: number) => (week >= 15 ? [LEADER, RIVAL, CHOPPED] : []))
})

describe('a best ball week Sleeper has not closed', () => {
  it('scores each team on its best lineup, so the leader is not shown on the chop line with 0', async () => {
    await ensureMatchupsCached('S', 16, 2026)
    expect(pointsOf('7')).toBe(81.2)
    expect(pointsOf('8')).toBe(72.7)
    expect(pointsOf('5')).toBe(0)
  })

  it('leaves a week Sleeper has closed exactly as Sleeper reports it', async () => {
    await ensureMatchupsCached('S', 16, 2026)
    expect(pointsOf('7', 15)).toBe(0)
    expect(pointsOf('8', 15)).toBe(27.2)
  })

  it('trusts Sleeper again as soon as it closes the week, and for a finished league', async () => {
    sleeper.getLeagueInfo.mockResolvedValueOnce(league({ settings: { last_scored_leg: 16 } }))
    await ensureMatchupsCached('S', 16, 2026)
    expect(pointsOf('8')).toBe(27.2)
    db.createMany.mockClear()
    sleeper.getLeagueInfo.mockResolvedValueOnce(league({ status: 'complete', settings: { last_scored_leg: undefined } }))
    await ensureMatchupsCached('S', 16, 2026)
    expect(pointsOf('8')).toBe(27.2)
  })

  it('compares a head-to-head pair on the same scores, and a score set by hand still wins', async () => {
    sleeper.getLeagueMatchups.mockImplementation(async (_id: string, week: number) =>
      week === 16 ? [{ ...LEADER, matchup_id: 1 }, { ...RIVAL, matchup_id: 1 }] : [])
    await ensureMatchupsCached('S', 16, 2026)
    expect(saved()).toEqual([
      expect.objectContaining({ rosterId: '7', pointsFor: 81.2, pointsAgainst: 72.7, win: 1 }),
      expect.objectContaining({ rosterId: '8', pointsFor: 72.7, pointsAgainst: 81.2, win: 0 }),
    ])
    db.createMany.mockClear()
    sleeper.getLeagueMatchups.mockImplementation(async (_id: string, week: number) =>
      week === 16 ? [{ ...LEADER, matchup_id: 1, custom_points: 50 }, { ...RIVAL, matchup_id: 1 }] : [])
    await ensureMatchupsCached('S', 16, 2026)
    expect(saved()[0]).toMatchObject({ rosterId: '7', pointsFor: 50, win: 0 })
  })

  it('keeps the scores already saved when Sleeper cannot be read, rather than dropping teams to a partial score', async () => {
    sleeper.getLeagueInfo.mockResolvedValueOnce(null)
    await expect(ensureMatchupsCached('S', 16, 2026)).rejects.toThrow('could not be read')
    sleeper.getAllPlayers.mockResolvedValueOnce({})
    await expect(ensureMatchupsCached('S', 16, 2026)).rejects.toThrow('could not be read')
    expect(db.deleteMany).not.toHaveBeenCalled()
    expect(db.createMany).not.toHaveBeenCalled()
  })

  it('CONTROL: a league with set lineups keeps Sleeper\'s number and costs no extra request', async () => {
    db.metadata.mockResolvedValue([{ season: 2026, status: 'in_season', settings: { leg: '16' }, bestBall: false }])
    await ensureMatchupsCached('S', 16, 2026)
    expect(pointsOf('7')).toBe(0)
    expect(pointsOf('8')).toBe(27.2)
    expect(sleeper.getLeagueInfo).not.toHaveBeenCalled()
    expect(sleeper.getAllPlayers).not.toHaveBeenCalled()
  })
})

describe('bestBallWeekPoints', () => {
  const slots = importedBestBallSlots({ roster_positions: ['QB', 'RB', 'DL', 'BN'] }, 'NFL')!

  it('fills only legal seats: a second quarterback stays out of the running back slot', () => {
    const team = { points: 0, players: ['q1', 'q2', 'r'], players_points: { q1: 30, q2: 25, r: 4 } }
    expect(bestBallWeekPoints(team, slots, (id) => (id === 'r' ? 'RB' : 'QB'))).toBe(34)
  })

  it('seats a player who holds two positions in either one, as Sleeper does', () => {
    const team = { points: 0, players: ['e'], players_points: { e: 9.5 } }
    expect(bestBallWeekPoints(team, slots, () => 'LB/DL')).toBe(9.5)
    expect(bestBallWeekPoints(team, slots, () => 'LB')).toBe(0)
  })

  it('never goes below what Sleeper shows, for a player whose position is unknown', () => {
    expect(bestBallWeekPoints({ points: 12, players: ['x'], players_points: { x: 12 } }, slots, () => null)).toBe(12)
  })
})
