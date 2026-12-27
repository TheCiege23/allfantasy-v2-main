// @vitest-environment node
/**
 * A lineup with a team defense gets a win chance (2026-12-27). The season snapshot has no team defense in it, so that
 * starter was unpriced on every matchup, and one unpriced starter refuses the whole forecast: 194 of 1,175 Sleeper
 * leagues never showed one. The defense is now priced from its own season average, beside the players.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  platform: 'sleeper',
  settings: {} as unknown,
  rates: null as unknown,
  weekGames: new Map<string, { weekGames: number | null }>(),
}))

const PLAYERS = ['101', '102']
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => ({ id: 'lg', sport: 'NFL', season: 2026, platform: h.platform, platformLeagueId: null, leagueType: 'redraft', settings: h.settings }) },
    aFProjectionSnapshot: { findMany: async () => PLAYERS.map((id) => ({ playerId: `key-${id}`, playerName: `Player ${id}`, position: 'WR', adjustmentFactors: { perGameRates: { rec: 5 } } })) },
    fantasyStatLine: { findMany: async () => [] },
    playerGameStat: { findMany: async () => [] },
    sportsPlayer: { findMany: async () => [] },
  },
}))
vi.mock('@/lib/waivers/seasonRatePool', () => ({
  leagueIdColumn: () => 'sleeperId',
  leagueIdOf: (row: { sleeperId?: string } | undefined) => row?.sleeperId ?? null,
  loadIdentityForKeys: async (_db: unknown, _sport: string, keys: string[]) => new Map(keys.map((key) => [key, { sleeperId: key.replace('key-', ''), team: 'KC' }])),
  resolveRosterIdsToKeys: async (_db: unknown, _sport: string, _column: string, ids: string[]) =>
    new Map(ids.filter((id) => PLAYERS.includes(id)).map((id) => [id, `key-${id}`])),
}))
vi.mock('@/lib/af-projections/leagueProjectionSchedule', async (original) => ({ ...(await original<object>()), loadProjectionSchedule: async () => h.weekGames }))
vi.mock('@/lib/af-projections/nflLeagueWeek', async (original) => ({
  ...(await original<object>()),
  loadAfNflWeek: async () => new Map(PLAYERS.map((id) => [id, { weekGames: 1, componentStats: { rec: 10 } }])),
}))
const readRates = vi.fn(async () => {
  if (h.rates instanceof Error) throw h.rates
  return h.rates
})
vi.mock('@/lib/af-projections/nflSpecialistRates', () => ({ loadNflSpecialistRates: () => readRates() }))
vi.mock('@/lib/core-app/unavailableStarters', () => ({ loadUnavailableBySport: async () => new Map() }))

import { loadLeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { loadLeagueRosterWeeks } from '@/lib/af-projections/leagueRosterWeek'
import { summarizeSpecialistGames } from '@/lib/af-projections/nflSpecialistRatesModel'
import { loadSideProjections, NO_LIVE_POINTS, winProbabilityFor } from '@/lib/core-app/matchupProjections'

/** Six points a game: four sacks, half an interception, and one game in two in the bracket worth two. */
const defenseGames = [
  { gp: 1, dst_sack: 5, dst_interception: 1, pts_allow: 10, pts_allow_7_13: 1 },
  { gp: 1, dst_sack: 3, pts_allow: 24, pts_allow_21_27: 1 },
]
const RULES = { rec: 1, sack: 1, int: 2, pts_allow_7_13: 2 }

const board = (rosterIds: string[], rosterOnly = true) =>
  loadLeaguePlayerMetrics({ leagueId: 'lg', week: 16, rosterIds, rosterOnly, limit: rosterIds.length, includeTradeValues: false })
const weekly = async (rosterIds: string[]) => Object.fromEntries((await board(rosterIds))!.rows.map((r) => [r.rosterPlayerId, r.weekly]))

beforeEach(() => {
  h.platform = 'sleeper'
  h.settings = { scoring_settings: RULES }
  h.rates = new Map([['KC', summarizeSpecialistGames(defenseGames)!], ['BUF', summarizeSpecialistGames(defenseGames)!]])
  h.weekGames = new Map([['KC', { weekGames: 1 }], ['BUF', { weekGames: 0 }]])
  readRates.mockClear()
})

describe("a roster's team defense on the league's week board", () => {
  it('is priced in the league scoring, under the id the roster holds, and leaves the players as they were', async () => {
    const without = (await board(PLAYERS))!.rows
    const rows = (await board([...PLAYERS, 'KC']))!.rows
    expect(rows.slice(0, 2)).toEqual(without)
    expect(rows[2]).toMatchObject({ rosterPlayerId: 'KC', availabilityId: 'KC', position: 'DEF', team: 'KC', weekGames: 1, weekly: 6, perGame: 6, rank: 3, positionRank: 1 })
  })

  it('reads an ESPN defense, whose id is the club in numbers', async () => {
    h.platform = 'espn'
    // -16000 minus ESPN's own number for Kansas City.
    expect(await weekly(['101', '-16012'])).toEqual({ '101': 10, '-16012': 6 })
  })

  it('leaves it unpriced on a bye, for a club with no games on file, and in a league with no rule for it', async () => {
    expect(await weekly(['101', 'BUF', 'SF'])).toEqual({ '101': 10 })
    h.settings = { scoring_settings: { rec: 1 } }
    expect(await weekly(['101', 'KC'])).toEqual({ '101': 10 })
  })

  it('a failed read costs the defense its price, never the players', async () => {
    h.rates = new Error('down')
    expect(await weekly(['101', 'KC'])).toEqual({ '101': 10 })
  })

  it('reads nothing for a roster without one, and adds none to a ranked list of the season', async () => {
    await board(PLAYERS)
    expect((await board(['101', 'KC'], false))!.rows.map((r) => r.rosterPlayerId)).toEqual(['101'])
    expect(readRates).not.toHaveBeenCalled()
  })

  it('reaches the side list and the scoreboard, which read the same board', async () => {
    const weeks = await loadLeagueRosterWeeks([{ leagueId: 'lg', season: 2026, week: 16, ids: ['101', 'KC'] }], { fresh: true })
    expect(weeks.get('lg')?.get('KC')).toEqual({ points: 6, team: 'KC', unavailable: false })
  })
})

describe('the matchup', () => {
  const sides = (yours: string[], theirs: string[]) => loadSideProjections({
    leagueId: 'lg', season: 2026, week: 16, yourPlatformUserId: 'you', opponentPlatformUserId: 'them',
    rosters: [{ platformUserId: 'you', playerData: { starters: yours } }, { platformUserId: 'them', playerData: { starters: theirs } }],
  })

  it('🛑 has a win chance when a lineup starts a team defense', async () => {
    const priced = (await sides(['101', 'KC'], ['102', '0']))!
    expect(priced.you).toMatchObject({ unprojected: 0, projectedRemaining: 16 })
    expect(priced.you.lineup[1]).toMatchObject({ playerId: 'KC', projected: 6 })
    const chance = winProbabilityFor(priced, NO_LIVE_POINTS)
    expect(chance).toMatchObject({ available: true, data: { projectedMargin: 6 } })
    expect(chance.available && chance.data.pWin).toBeGreaterThan(0.5)
  })

  it('still refuses when the defense cannot be priced, rather than counting it as nothing', async () => {
    const refused = winProbabilityFor((await sides(['101', 'SF'], ['102', '0']))!, NO_LIVE_POINTS)
    expect(refused).toMatchObject({ available: false, reason: expect.stringContaining('1 starter could not be priced') })
  })
})
