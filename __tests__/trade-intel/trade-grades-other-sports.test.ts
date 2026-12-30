// @vitest-environment node
/**
 * A basketball league's trades name basketball players, and claim no points (2026-12-29).
 *
 * A Sleeper id is only unique inside one sport: 2133 is Davante Adams in the NFL and Anthony Edwards in the
 * NBA. The ledger read every league off the NFL's stat boards, so Edwards was traded as Adams and the trade
 * was "Realized" on Adams's receptions. The boards below hold exactly that trap: every id in the NBA trade
 * also belongs to a football player with points.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  sport: 'nba' as string | undefined,
  afSport: 'NBA' as string | null,
  row: null as null | { data: unknown; expiresAt: Date },
  written: null as null | Record<string, unknown>,
  boardReads: 0,
  playerQueries: [] as unknown[],
  weeksAsked: [] as number[],
}))

const LEAGUE = 'L1'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsDataCache: {
      findUnique: async () => h.row,
      upsert: async (args: { create: { data: Record<string, unknown> } }) => {
        h.written = args.create.data
        return {}
      },
    },
    league: { findFirst: async () => (h.afSport == null ? null : { sport: h.afSport }) },
    sportsPlayer: {
      findMany: async (args: { where: { sport: string } }) => {
        h.playerQueries.push(args.where)
        return args.where.sport === 'NBA' ? [{ sleeperId: '2133', name: 'Anthony Edwards', position: 'SG' }] : []
      },
    },
  },
}))
vi.mock('@/lib/trade-intel/sleeperTradeSync', () => ({
  sleeperGet: async (path: string) => {
    const week = path.match(/\/transactions\/(\d+)$/)
    if (week) {
      h.weeksAsked.push(Number(week[1]))
      if (week[1] !== '4') return []
      return [
        {
          transaction_id: 'T1',
          type: 'trade',
          status: 'complete',
          leg: 4,
          created: Date.UTC(2026, 10, 12),
          adds: { '2133': 1, '4873': 2 },
          drops: { '2133': 2, '4873': 1 },
          roster_ids: [1, 2],
          draft_picks: [],
        },
      ]
    }
    if (path.endsWith('/rosters')) return [{ roster_id: 1, owner_id: 'U1' }, { roster_id: 2, owner_id: 'U2' }]
    if (path.endsWith('/users')) return [{ user_id: 'U1', display_name: 'One' }, { user_id: 'U2', display_name: 'Two' }]
    if (path.endsWith('/drafts') || path.endsWith('/traded_picks')) return []
    if (path === `/league/${LEAGUE}`) return { league_id: LEAGUE, name: 'League', season: '2026', status: 'in_season', sport: h.sport, previous_league_id: null }
    return []
  },
}))
vi.mock('@/lib/league-context/leagueContextService', () => ({
  getLeagueContext: async () => ({ name: 'League', season: '2026', variant: { idp: false, dynasty: true, keeper: false }, scoring: { settings: {} }, houseRules: {} }),
}))
const footballBoard = async () => {
  h.boardReads += 1
  return {
    players: {
      '2133': { name: 'Davante Adams', position: 'WR', stats: { gp: 14, pts: 200 } },
      '4873': { name: 'A Football Player', position: 'TE', stats: { gp: 14, pts: 90 } },
    },
  }
}
vi.mock('@/lib/sports-data/sleeperMarketService', () => ({
  getSeasonStatsBoard: footballBoard,
  getWeekStatsBoard: footballBoard,
  scoreStatLine: (stats: { pts: number }) => ({ points: stats.pts }),
}))

const { getTradeGrades } = await import('@/lib/trade-intel/sleeperTradeGradeService')
const { hasNoSignal } = await import('@/lib/trade-intel/tradeGradeEmail')
const { ledgerHasPoints, ledgerNamesFootballPlayers } = await import('@/lib/trade-intel/ledgerSport')

const namesIn = (grades: Awaited<ReturnType<typeof getTradeGrades>>) =>
  grades!.trades.flatMap((t) => t.sides.flatMap((s) => s.playersIn.map((p) => p.name))).sort()

beforeEach(() => {
  h.sport = 'nba'
  h.afSport = 'NBA'
  h.row = null
  h.written = null
  h.boardReads = 0
  h.playerQueries = []
  h.weeksAsked = []
})

describe('a trade in a basketball league', () => {
  it('🛑 names the basketball player, and leaves one we do not hold as his number, never a football player', async () => {
    const grades = await getTradeGrades(LEAGUE)
    expect(namesIn(grades)).toEqual(['Anthony Edwards', 'Player 4873'])
    expect(h.playerQueries).toEqual([expect.objectContaining({ sport: 'NBA', source: 'sleeper' })])
  })

  it('🛑 credits no points: the football boards are never read', async () => {
    const grades = await getTradeGrades(LEAGUE)
    expect(h.boardReads).toBe(0)
    expect(hasNoSignal(grades!.trades[0]!)).toBe(true)
    expect(grades!.contextNotes.join(' ')).toContain('football leagues so far')
    expect(grades!.contextNotes.join(' ')).not.toContain('17-game')
  })

  it('says whose sport it is, and reads the whole basketball season', async () => {
    const grades = await getTradeGrades(LEAGUE)
    expect(grades!.sport).toBe('nba')
    expect(h.written).toMatchObject({ sport: 'nba' })
    expect(Math.max(...h.weeksAsked)).toBe(25)
  })
})

describe('a football league is unchanged', () => {
  it('names and scores from the football boards, over 18 weeks', async () => {
    h.sport = 'nfl'
    h.afSport = 'NFL'
    const grades = await getTradeGrades(LEAGUE)
    expect(namesIn(grades)).toEqual(['A Football Player', 'Davante Adams'])
    expect(hasNoSignal(grades!.trades[0]!)).toBe(false)
    expect(h.playerQueries).toEqual([])
    expect(Math.max(...h.weeksAsked)).toBe(18)
  })

  it('and so is a league whose sport Sleeper does not state', async () => {
    h.sport = undefined
    h.afSport = 'NFL'
    const grades = await getTradeGrades(LEAGUE)
    expect(grades!.sport).toBe('nfl')
    expect(namesIn(grades)).toContain('Davante Adams')
  })
})

describe('a ledger saved before it carried its sport', () => {
  const OLD = { version: 2, fetchedAt: '2026-12-28T00:00:00.000Z', staleAsOf: null, trades: [], missing: [] }

  it('🛑 is never served for a basketball league, even while it is fresh', async () => {
    h.row = { data: OLD, expiresAt: new Date(Date.now() + 3_600_000) }
    const grades = await getTradeGrades(LEAGUE)
    expect(namesIn(grades)).toContain('Anthony Edwards')
  })

  it('is still served for a football league, with no rebuild', async () => {
    h.afSport = 'NFL'
    h.row = { data: OLD, expiresAt: new Date(Date.now() + 3_600_000) }
    expect(await getTradeGrades(LEAGUE)).toEqual(OLD)
    expect(h.weeksAsked).toEqual([])
  })

  it('and a basketball ledger that does carry it is served as it is', async () => {
    const saved = { ...OLD, sport: 'nba' }
    h.row = { data: saved, expiresAt: new Date(Date.now() + 3_600_000) }
    expect(await getTradeGrades(LEAGUE)).toEqual(saved)
    expect(h.weeksAsked).toEqual([])
  })
})

describe('what a ledger may be used for', () => {
  it('points mean something in football only', () => {
    expect(ledgerHasPoints({}, 'NFL')).toBe(true)
    expect(ledgerHasPoints({}, null)).toBe(true)
    expect(ledgerHasPoints({ sport: 'nfl' }, 'NFL')).toBe(true)
    expect(ledgerHasPoints({ sport: 'nba' }, 'NBA')).toBe(false)
    expect(ledgerHasPoints({}, 'NBA')).toBe(false)
  })

  it('only an unmarked ledger of another sport names the wrong players', () => {
    expect(ledgerNamesFootballPlayers({}, 'NBA')).toBe(true)
    expect(ledgerNamesFootballPlayers({ sport: 'nba' }, 'NBA')).toBe(false)
    expect(ledgerNamesFootballPlayers({}, 'NFL')).toBe(false)
    expect(ledgerNamesFootballPlayers({}, null)).toBe(false)
  })
})
