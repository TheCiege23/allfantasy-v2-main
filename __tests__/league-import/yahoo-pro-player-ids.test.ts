/**
 * Yahoo basketball, baseball and hockey: who a player is, decided when the league is read.
 *
 * Yahoo keys a player `466.p.5432` and no table of ours holds that key, so without this step a league arrives as a
 * list of names with no projection, value, injury or news for anybody. SYNTHETIC payloads in the parser's own output
 * shape, against registry rows spelled the way production spells them (club names in full capitals).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  identities: [] as Array<Record<string, unknown>>,
  asked: [] as Array<Record<string, unknown>>,
  fail: false,
  sport: 'NBA',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerIdentityMap: {
      findMany: vi.fn(async (args: { where: Record<string, unknown> }) => {
        h.asked.push(args.where)
        if (h.fail) throw new Error('db down')
        return h.identities
      }),
    },
    league: { findUnique: vi.fn(async () => ({ sport: h.sport })) },
    leagueTeam: { findFirst: vi.fn(async () => ({ externalId: '466.l.1.t.1', teamName: 'Mine' })) },
    sportsPlayer: { findMany: vi.fn(async () => []) },
    roster: { findMany: vi.fn(async () => []) },
    sportsDataCache: { upsert: vi.fn(async (a: { create: { data: unknown } }) => void saved.push(a.create.data)) },
  },
}))
const saved: unknown[] = []
const pending = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', () => ({ fetchYahooPendingTrades: pending }))

import { YahooAdapter } from '@/lib/league-import/adapters/yahoo/YahooAdapter'
import type { YahooImportPayload } from '@/lib/league-import/adapters/yahoo/types'
import { resolveYahooConnectedPlayerIds } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver'
import { planYahooProPlayerIds, type YahooProIdentityRow } from '@/lib/league-import/yahoo/yahooProPlayerIds'
import { yahooProSport } from '@/lib/league-import/yahoo/yahooProSports'
import { yahooRosterPlayerId } from '@/lib/league-import/yahoo/yahooRosterPlayerId'
import {
  declaredRollingInsightsId,
  declaredRollingInsightsIds,
  toDeclaredRollingInsightsId,
} from '@/lib/player-identity/declaredRollingInsightsId'
import { scanPendingYahooTrades } from '@/lib/provider-trades/scanPendingYahooTrades'

const row = (rollingInsightsId: string, canonicalName: string, currentTeam: string, position: string): YahooProIdentityRow => ({
  id: `row-${rollingInsightsId}`, canonicalName, currentTeam, position, rollingInsightsId,
})
const ref = (id: string, name: string, team: string, position: string) => ({ id, name, team, position })

beforeEach(() => {
  h.fail = false
  h.sport = 'NBA'
  h.asked = []
  h.identities = []
  saved.length = 0
})

describe('matching a Yahoo player to our record of him', () => {
  it.each([
    ['NBA', ref('466.p.5432', 'Jayson Tatum', 'BOS', 'SF,PF'), row('812', 'Jayson Tatum', 'BOSTON CELTICS', 'SF')],
    // Accents and a suffix one side leaves out.
    ['NBA', ref('466.p.6014', 'Luka Doncic', 'LAL', 'PG'), row('77', 'Luka Dončić', 'LOS ANGELES LAKERS', 'G')],
    ['NBA', ref('466.p.6200', 'Jaren Jackson Jr.', 'MEM', 'PF,C'), row('90', 'Jaren Jackson', 'MEMPHIS GRIZZLIES', 'PF')],
    // A pitcher is `P` in our registry, never `SP` or `RP`.
    ['MLB', ref('458.p.9124', 'Tarik Skubal', 'DET', 'SP'), row('3301', 'Tarik Skubal', 'DETROIT TIGERS', 'P')],
    ['MLB', ref('458.p.7578', 'Aaron Judge', 'NYY', 'OF'), row('41', 'Aaron Judge', 'NEW YORK YANKEES', 'RF')],
    ['NHL', ref('465.p.3637', 'Leo Carlsson', 'ANA', 'C'), row('204', 'Leo Carlsson', 'ANAHEIM DUCKS', 'C')],
  ] as const)('%s: %j', (sport, yahoo, ours) => {
    const { ids, coverage } = planYahooProPlayerIds(sport, [yahoo], [ours])
    expect([...ids]).toEqual([[yahoo.id, `rolling_insights:${ours.rollingInsightsId}`]])
    expect(coverage).toEqual({ provided: 1, resolved: 1, unmatched: 0, ambiguous: 0 })
  })

  it.each([
    ['a namesake on another club', 'MLB', ref('458.p.1', 'Luis Garcia', 'HOU', 'SP'), [row('1', 'Luis Garcia', 'WASHINGTON NATIONALS', '2B')], 'unmatched'],
    ['a goalie and a skater of one name', 'NHL', ref('465.p.1', 'Sebastian Aho', 'CAR', 'G'), [row('1', 'Sebastian Aho', 'CAROLINA HURRICANES', 'C')], 'unmatched'],
    ['two men who both fit', 'MLB', ref('458.p.1', 'Max Muncy', 'LAD', '3B'), [row('1', 'Max Muncy', 'LOS ANGELES DODGERS', '3B'), row('2', 'Max Muncy', 'LOS ANGELES DODGERS', 'SS')], 'ambiguous'],
    // Yahoo lists him twice. Giving both his whole projection would count him twice.
    ['half of a two-way player', 'MLB', ref('458.p.1', 'Shohei Ohtani (Batter)', 'LAD', 'Util'), [row('1', 'Shohei Ohtani', 'LOS ANGELES DODGERS', 'DH')], 'unmatched'],
    ['a player with no club', 'NBA', ref('466.p.1', 'Free Agent', '', 'PG'), [row('1', 'Free Agent', 'BOSTON CELTICS', 'PG')], 'unmatched'],
  ] as const)('leaves %s alone, and counts him', (_what, sport, yahoo, ours, why) => {
    const { ids, coverage } = planYahooProPlayerIds(sport, [yahoo], ours)
    expect(ids.size).toBe(0)
    expect(coverage).toMatchObject({ provided: 1, resolved: 0, [why]: 1 })
  })

  it('never gives one record to two Yahoo players', () => {
    const { ids } = planYahooProPlayerIds(
      'NBA',
      [ref('466.p.1', 'Jalen Williams', 'OKC', 'SG'), ref('466.p.2', 'Jalen Williams', 'OKC', 'PF')],
      [row('5', 'Jalen Williams', 'OKLAHOMA CITY THUNDER', 'SF')],
    )
    expect(ids.size).toBe(0)
  })
})

describe('the id a roster stores', () => {
  it('says whose number it is, and reads back only in that spelling', () => {
    expect(toDeclaredRollingInsightsId(' 812 ')).toBe('rolling_insights:812')
    expect(declaredRollingInsightsId('rolling_insights:812')).toBe('812')
    // A bare number is Yahoo's, ESPN's or Sleeper's for somebody else.
    for (const other of ['812', 'name:Someone Long:C:BOS', 'sleeper:812', '466.p.812', 'rolling_insights:', 'rolling_insights: ', 812, null, undefined]) {
      expect(declaredRollingInsightsId(other)).toBeNull()
    }
    expect([...declaredRollingInsightsIds(['rolling_insights:1', '466.p.2', null, 'rolling_insights:3'])]).toEqual([
      ['1', 'rolling_insights:1'],
      ['3', 'rolling_insights:3'],
    ])
  })

  it('is spelled per sport: Sleeper ids in football, ours in the others, nothing elsewhere', () => {
    const player = { sleeperId: '4984', rollingInsightsId: '812' }
    expect(yahooRosterPlayerId('NFL', player)).toBe('sleeper:4984')
    expect(yahooRosterPlayerId('nba', player)).toBe('rolling_insights:812')
    expect(yahooRosterPlayerId('NBA', { sleeperId: '4984' })).toBeNull()
    expect(yahooRosterPlayerId('NFL', { rollingInsightsId: '812' })).toBeNull()
    expect(yahooRosterPlayerId('NCAAB', player)).toBeNull()
    expect(yahooRosterPlayerId(null, player)).toBeNull()
  })

  it('covers the three sports and no other', () => {
    expect(['NBA', 'nhl', ' MLB ', 'NFL', 'NCAAB', 'SOCCER', '', null, undefined].map((s) => yahooProSport(s))).toEqual([
      'NBA', 'NHL', 'MLB', null, null, null, null, null, null,
    ])
  })
})

const TATUM = '466.p.5432'
const WHITE = '466.p.5700'
const STASH = '466.p.6900'
const UNKNOWN = '466.p.9999'

function payload(sport = 'NBA'): YahooImportPayload {
  return {
    sourceInput: '466.l.1',
    resolvedFromLeagueList: true,
    league: { leagueKey: '466.l.1', leagueId: '1', name: 'L', sport, season: 2026, numTeams: 1, draftStatus: null, currentWeek: 9, startWeek: 1, endWeek: 20, isFinished: false },
    settings: null,
    teams: [{
      teamKey: '466.l.1.t.1', teamId: '1', managerId: '1', managerName: 'M', teamName: 'Mine', logoUrl: null,
      wins: 0, losses: 0, ties: 0, rank: 1, pointsFor: 0, pointsAgainst: null, faabBalance: null, waiverPriority: null, clinchedPlayoffs: false,
      rosterPlayerIds: [TATUM, WHITE, STASH, UNKNOWN],
      starterPlayerIds: [TATUM, UNKNOWN],
      starterSlotById: { [TATUM]: 'SF', [UNKNOWN]: 'Util' },
      reservePlayerIds: [WHITE, STASH],
      minorsPlayerIds: [STASH],
      playerMap: {
        [TATUM]: { name: 'Jayson Tatum', position: 'SF,PF', team: 'BOS', eligiblePositions: ['SF', 'PF', 'F', 'Util'] },
        [WHITE]: { name: 'Derrick White', position: 'PG,SG', team: 'BOS' },
        [STASH]: { name: 'Jordan Walsh', position: 'SF', team: 'BOS' },
        [UNKNOWN]: { name: 'Nobody Filed', position: 'C', team: 'BOS' },
      },
      rosterFetchStatus: 'fetched',
    }],
    schedule: [], scheduleWeeksExpected: null, scheduleWeeksCovered: 0,
    transactions: [{ transactionId: 't1', type: 'trade', status: 'successful', createdAt: null, teamKeys: ['466.l.1.t.1'], adds: { [TATUM]: '466.l.1.t.1' }, drops: {} }],
    draftPicks: [{ round: 1, pickNumber: 1, teamKey: '466.l.1.t.1', playerId: TATUM }],
    previousSeasons: [],
  }
}

const CELTICS = [
  row('812', 'Jayson Tatum', 'BOSTON CELTICS', 'SF'),
  row('813', 'Derrick White', 'BOSTON CELTICS', 'SG'),
  row('814', 'Jordan Walsh', 'BOSTON CELTICS', 'G'),
]

describe('a connected basketball, baseball or hockey league', () => {
  it('stores our ids everywhere a roster names a player, and Yahoo’s for whoever it cannot name', async () => {
    h.identities = CELTICS
    const { payload: out, coverage } = await resolveYahooConnectedPlayerIds(payload())
    expect(out.teams[0]).toMatchObject({
      rosterPlayerIds: ['rolling_insights:812', 'rolling_insights:813', 'rolling_insights:814', UNKNOWN],
      starterPlayerIds: ['rolling_insights:812', UNKNOWN],
      starterSlotById: { 'rolling_insights:812': 'SF', [UNKNOWN]: 'Util' },
      reservePlayerIds: ['rolling_insights:813', 'rolling_insights:814'],
      minorsPlayerIds: ['rolling_insights:814'],
    })
    // His name, position and club come along, so he is still a person on every screen.
    expect(out.teams[0]!.playerMap[UNKNOWN]).toMatchObject({ name: 'Nobody Filed', team: 'BOS' })
    expect(out.teams[0]!.playerMap['rolling_insights:812']).toMatchObject({ name: 'Jayson Tatum' })
    expect(out.draftPicks[0]!.playerId).toBe('rolling_insights:812')
    expect(coverage).toEqual({ provided: 4, resolved: 3, unmatched: 1, ambiguous: 0 })
    // Rolling Insights numbers each sport separately, so the read is never across sports.
    expect(h.asked).toEqual([{ sport: 'NBA', rollingInsightsId: { not: null } }])
  })

  it('leaves transactions in Yahoo ids: they are stored once, under a key that includes the player id', async () => {
    h.identities = CELTICS
    expect((await resolveYahooConnectedPlayerIds(payload())).payload.transactions).toEqual(payload().transactions)
  })

  it('imports the league as Yahoo sent it when our records cannot be read', async () => {
    h.identities = CELTICS
    h.fail = true
    const p = payload()
    expect(await resolveYahooConnectedPlayerIds(p)).toEqual({ payload: p, coverage: null })
  })

  it('does not touch a sport it has no records to match against', async () => {
    h.identities = CELTICS
    const p = payload('NCAAB')
    expect((await resolveYahooConnectedPlayerIds(p)).payload).toBe(p)
    expect(h.asked).toEqual([])
  })

  it('keeps each starter’s slot, so a screen never has to guess one', async () => {
    h.identities = CELTICS
    const normalized = await YahooAdapter.normalize((await resolveYahooConnectedPlayerIds(payload())).payload)
    expect(normalized.rosters[0]).toMatchObject({
      starter_ids: ['rolling_insights:812', UNKNOWN],
      starter_slot_by_id: { 'rolling_insights:812': 'SF', [UNKNOWN]: 'Util' },
    })
    const football = payload('NFL')
    delete football.teams[0]!.starterSlotById
    expect((await YahooAdapter.normalize(football)).rosters[0]).not.toHaveProperty('starter_slot_by_id')
  })
})

describe('an open offer in one of those leagues', () => {
  const offer = {
    transactionId: 'o1', type: 'pending_trade', status: 'proposed', createdAt: null,
    teamKeys: ['466.l.1.t.1', '466.l.1.t.2'],
    adds: { [TATUM]: '466.l.1.t.1', [UNKNOWN]: '466.l.1.t.2' },
    drops: { [TATUM]: '466.l.1.t.2', [UNKNOWN]: '466.l.1.t.1' },
    players: { [TATUM]: { name: 'Jayson Tatum', position: 'SF', team: 'BOS' }, [UNKNOWN]: { name: 'Nobody Filed', position: 'C', team: 'BOS' } },
  }

  it('names players by the ids the rosters store, and can still be opened for review', async () => {
    h.identities = CELTICS
    pending.mockResolvedValue({ ok: true, trades: [offer], teamKey: '466.l.1.t.1' })
    const { trades } = await scanPendingYahooTrades({ leagueId: 'L', platformLeagueId: '466.l.1', userId: 'u' })
    expect(trades[0]!.assetsReceived[0]).toMatchObject({ playerId: 'rolling_insights:812', playerName: 'Jayson Tatum' })
    expect(trades[0]!.assetsGiven[0]).toMatchObject({ playerId: UNKNOWN, playerName: 'Nobody Filed' })
    // The review page only opens an offer whose every id it recognises.
    expect(JSON.stringify(saved)).toContain('rolling_insights:812')
  })
})
