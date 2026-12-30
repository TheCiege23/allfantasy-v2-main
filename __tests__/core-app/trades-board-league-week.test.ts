// @vitest-environment node
/**
 * Each league on the Trades board is measured in its OWN week.
 *
 * 2026-12-30, on the owner's account: one baseball league made early for 2027 stated week 1, the board used that
 * week for every league, and "33 1/3% Active" read "10W LEFT" while its own page said trades closed in week 11.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type LeagueRow = { id: string; sport: string; season: number; settings: Record<string, unknown> }
const h = vi.hoisted(() => ({ leagues: [] as LeagueRow[], tradeWeek: 1 }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/decision-os/trade/completedTradeGrade', () => ({
  completedTradeGraderFor: async () => ({}),
  gradeArchivedTrade: async () => ({ graded: false, reason: 'not under test', basis: null }),
}))
vi.mock('@/lib/prisma', () => {
  const rows: Record<string, (args: { where?: Record<string, unknown> }) => unknown[]> = {
    leagueTeam: (args) =>
      args.where?.claimedByUserId
        ? h.leagues.map((l) => ({
            leagueId: l.id,
            league: {
              ...l,
              name: l.id,
              platform: 'sleeper',
              leagueType: 'dynasty',
              platformLeagueId: `S-${l.id}`,
              logoUrl: null,
              avatarUrl: null,
              userId: 'u1',
              updatedAt: new Date('2026-12-30T00:00:00Z'),
            },
          }))
        : [],
    leagueTradeHistory: () => h.leagues.map((l) => ({ id: `H-${l.id}`, sleeperLeagueId: `S-${l.id}`, sleeperUsername: '111' })),
    leagueTrade: () =>
      h.leagues.map((l) => ({
        transactionId: `T-${l.id}`,
        historyId: `H-${l.id}`,
        season: l.season,
        week: h.tradeWeek,
        tradeDate: new Date('2026-09-10T12:00:00Z'),
        playersGiven: ['4046'],
        playersReceived: ['6794'],
        picksGiven: [],
        picksReceived: [],
        partnerName: null,
        partnerRosterId: null,
        platform: 'sleeper',
        sport: l.sport.toLowerCase(),
      })),
  }
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_t, op) =>
          op === 'findMany'
            ? (args: { where?: Record<string, unknown> }) => Promise.resolve(rows[name]?.(args) ?? [])
            : op === 'findFirst' || op === 'findUnique'
              ? () => Promise.resolve(null)
              : () => Promise.resolve([]),
      },
    )
  return { prisma: new Proxy({}, { get: (_t, name) => (String(name).startsWith('$queryRaw') ? () => Promise.resolve([]) : model(String(name))) }) }
})

import { boardWeeksByLeague, getTradesBoard, sharedBoardWeek } from '@/lib/core-app/tradesBoard'

const league = (id: string, over: Partial<LeagueRow> = {}): LeagueRow => ({ id, sport: 'NFL', season: 2026, settings: {}, ...over })

beforeEach(() => {
  h.tradeWeek = 1
  h.leagues = []
})

describe('boardWeeksByLeague', () => {
  it('lets every league answer for itself, whatever the account-wide week says', () => {
    const weeks = boardWeeksByLeague(
      [
        league('football', { settings: { leg: 17 } }),
        league('hoops', { sport: 'NBA', settings: { leg: 11 } }),
        league('early-baseball', { sport: 'MLB', season: 2027, settings: { current_week: 1 } }),
      ],
      1,
    )
    expect(Object.fromEntries(weeks)).toEqual({ football: 17, hoops: 11, 'early-baseball': 1 })
  })

  it('borrows from leagues of the same sport and season, never from another sport', () => {
    const weeks = boardWeeksByLeague(
      [
        league('a', { settings: { leg: 17 } }),
        league('b', { settings: { leg: 17 } }),
        league('c', { settings: { leg: 16 } }),
        league('silent-football'),
        league('hoops', { sport: 'NBA', settings: { leg: 11 } }),
        league('silent-hoops', { sport: 'NBA' }),
      ],
      3,
    )
    expect(weeks.get('silent-football')).toBe(17)
    expect(weeks.get('silent-hoops')).toBe(11)
  })

  it('uses the account week only when nothing of that sport and season states one', () => {
    const rows = [league('silent'), league('last-year', { season: 2025, settings: { leg: 18 } })]
    expect(boardWeeksByLeague(rows, 5).get('silent')).toBe(5)
    expect(boardWeeksByLeague(rows, null).get('silent')).toBeNull()
  })
})

describe('sharedBoardWeek', () => {
  it('names the week only when every shown league is in it', () => {
    const weeks = new Map<string, number | null>([['a', 17], ['b', 17], ['hoops', 10], ['unknown', null]])
    expect(sharedBoardWeek(['a', 'b'], weeks)).toBe(17)
    expect(sharedBoardWeek(['a', 'hoops'], weeks)).toBeNull()
    expect(sharedBoardWeek(['a', 'unknown'], weeks)).toBeNull()
    expect(sharedBoardWeek([], weeks)).toBeNull()
  })
})

describe('getTradesBoard', () => {
  it('🛑 says CLOSED for a passed deadline even when the account-wide week is 1', async () => {
    h.leagues = [
      league('football', { settings: { leg: 17, trade_deadline_week: 11, regular_season_length: 14 } }),
      league('early-baseball', { sport: 'MLB', season: 2027, settings: { current_week: 1 } }),
    ]
    const board = await getTradesBoard('u1', 1)
    const row = board.windows.find((w) => w.leagueId === 'football')
    expect(row?.weeksLeft).toBe(-6)
    expect(row?.reasoning).toContain('The week 11 deadline has passed.')
    // Football is in week 17 and baseball in week 1: the heading names neither.
    expect(board.currentWeek).toBeNull()
    // A September trade is not "new this week" in week 17.
    expect(row?.freshTrade).toBe(false)
  })

  it('counts an NBA league down in NBA weeks', async () => {
    h.tradeWeek = 11
    h.leagues = [league('hoops', { sport: 'NBA', settings: { leg: 11, trade_deadline_week: 16, regular_season_length: 21 } })]
    const board = await getTradesBoard('u1', 17)
    expect(board.windows[0]?.weeksLeft).toBe(5)
    expect(board.windows[0]?.freshTrade).toBe(true)
    expect(board.currentWeek).toBe(11)
  })
})
