// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

/**
 * Best ball sets its own lineup, so "2 empty starter slots" is a warning about something nobody can fix.
 * This runs the real feed builder over one league; every engine it asks about other things is quiet.
 */
const db = vi.hoisted(() => ({ lineupRow: null as Record<string, unknown> | null, lineupReads: 0, starters: [] as string[], sport: 'NFL', chartReads: 0, matchupReads: 0 }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userProfile: { findUnique: vi.fn(async () => ({ sleeperUserId: 's1' })) },
    league: {
      findMany: vi.fn(async () => [{
        id: 'L1', name: 'Alpha', platformLeagueId: 'P1', platform: 'sleeper', sport: db.sport, scoring: 'ppr',
        isDynasty: false, leagueSize: 12, status: 'in_season', lifecycleState: 'in_season', userId: 'U1', teams: [],
      }]),
      findUnique: vi.fn(async () => {
        db.lineupReads += 1
        return db.lineupRow
      }),
    },
    roster: { findFirst: vi.fn(async () => null) },
    sportsDataCache: { findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({})) },
  },
}))
vi.mock('@/lib/decision-os/league-pulse', () => ({ buildLeagueHomePulse: () => ({ status: 'healthy' }) }))
vi.mock('@/lib/league-context/leagueContextService', () => ({ getLeagueContext: async () => ({ houseRules: {}, variant: { dynasty: false, keeper: false, superflex: false }, teams: 12, scoring: { format: 'ppr' } }) }))
vi.mock('@/lib/matchup-intel/matchupCenterService', () => ({ getMatchupCenter: async () => { db.matchupReads += 1; return null } }))
vi.mock('@/lib/trade-intel/marketValueService', () => ({ getMarketValues: async () => { db.chartReads += 1; return null }, playerValue: () => null }))
vi.mock('@/lib/league-history/sleeperH2HService', () => ({ getLeagueH2H: async () => null }))
vi.mock('@/lib/draft-intel/sleeperDraftIntelService', () => ({ listLeagueDrafts: async () => [] }))
vi.mock('@/lib/league-trade-engine/tradeService', () => ({ listAfLeagueTrades: async () => [] }))
vi.mock('@/lib/sports-data/playerAssetsService', () => ({ getNflInjuries: async () => null, injuryForName: () => null }))

vi.mock('@/lib/sleeper/liveLeagueFeed', () => ({
  liveLeagueRosters: async () => [{ roster_id: 1, owner_id: 's1', players: ['p1'], starters: db.starters }],
}))

import { getCommandCenter } from '@/lib/dashboard-intel/commandCenterService'

beforeEach(() => {
  db.starters = ['p1', '0', '0']
  db.lineupRow = { bestBallMode: false, leagueVariant: null, leagueType: null, settings: {} }
  db.lineupReads = 0
  db.sport = 'NFL'
  db.chartReads = 0
  db.matchupReads = 0
})

const lineupItems = async () => {
  const payload = await getCommandCenter('U1', { force: true })
  expect(payload).not.toBeNull()
  return payload!.feed.filter((item) => item.id === 'lineup:L1').map((item) => item.title)
}

it('warns about open starter slots in a league where you set the lineup', async () => {
  expect(await lineupItems()).toEqual(['2 empty starter slots'])
})

it.each([
  ['the league column', { bestBallMode: true }],
  ['the provider flag an import keeps in settings', { settings: { best_ball: 1 } }],
])('says nothing about them in best ball, known by %s', async (_name, row) => {
  db.lineupRow = { ...db.lineupRow, ...row }
  expect(await lineupItems()).toEqual([])
})

it('still warns when the league row cannot be read, and reads it only when a slot is open', async () => {
  db.lineupRow = null
  expect(await lineupItems()).toEqual(['2 empty starter slots'])
  db.starters = ['p1', 'p2']
  db.lineupReads = 0
  expect(await lineupItems()).toEqual([])
  expect(db.lineupReads).toBe(0)
})

it('reads the football chart for a football roster only: Sleeper reuses its numbers across sports', async () => {
  await getCommandCenter('U1', { force: true })
  expect(db.chartReads).toBe(1)
  db.sport = 'NBA'
  await getCommandCenter('U1', { force: true })
  expect(db.chartReads).toBe(1)
})

it('reads football’s week of matchups for a football league only', async () => {
  await getCommandCenter('U1', { force: true })
  expect(db.matchupReads).toBe(1)
  db.sport = 'NBA'
  await getCommandCenter('U1', { force: true })
  expect(db.matchupReads).toBe(1)
})
