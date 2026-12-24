/**
 * A league connected through Yahoo's API stores our player ids, not Yahoo's. Yahoo keys a player
 * `470.p.40896`; no table here holds that, and most league screens drop it, so a connected league had
 * no value or projection for anybody. SYNTHETIC payloads in the parser's own output shape.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  identities: [] as Array<Record<string, unknown>>,
  fail: false,
  sport: 'NFL',
  saved: null as null | { data: unknown },
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerIdentityMap: {
      findMany: vi.fn(async () => {
        if (h.fail) throw new Error('db down')
        return h.identities
      }),
    },
    $queryRaw: vi.fn(async () => []),
    league: { findUnique: vi.fn(async () => ({ sport: h.sport })) },
    leagueTeam: { findFirst: vi.fn(async () => ({ externalId: '470.l.1.t.1', teamName: 'Mine' })) },
    sportsPlayer: {
      findMany: vi.fn(async () => [{ id: 'row1', sleeperId: '4984', externalId: 'sleeper:4984', name: 'Josh Allen', position: 'QB' }]),
    },
    roster: { findMany: vi.fn(async () => []) },
    sportsDataCache: {
      upsert: vi.fn(async (a: { create: { data: unknown } }) => { h.saved = { data: a.create.data } }),
      findUnique: vi.fn(async () => (h.saved ? { ...h.saved, expiresAt: new Date(Date.now() + 60_000) } : null)),
    },
  },
}))
const pending = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', () => ({ fetchYahooPendingTrades: pending }))

import { YahooAdapter } from '@/lib/league-import/adapters/yahoo/YahooAdapter'
import type { YahooImportPayload } from '@/lib/league-import/adapters/yahoo/types'
import { resolveYahooConnectedPlayerIds } from '@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver'
import { sleeperReadablePlayerData } from '@/lib/core-app/rosterIdSpace'
import { scanPendingYahooTrades } from '@/lib/provider-trades/scanPendingYahooTrades'
import { readYahooOfferForReview } from '@/lib/provider-trades/yahooOfferReviewCache'
import { resolveTradePlayers } from '@/lib/decision-os/trade/tradePlayers'

const ALLEN = '470.p.30977'
const DEF = '470.p.100021'
const UNKNOWN = '470.p.99999'

function payload(sport = 'NFL'): YahooImportPayload {
  return {
    sourceInput: '470.l.1',
    resolvedFromLeagueList: true,
    league: { leagueKey: '470.l.1', leagueId: '1', name: 'L', sport, season: 2026, numTeams: 1, draftStatus: null, currentWeek: 1, startWeek: 1, endWeek: 1, isFinished: false },
    settings: null,
    teams: [{
      teamKey: '470.l.1.t.1', teamId: '1', managerId: '1', managerName: 'M', teamName: 'Mine', logoUrl: null,
      wins: 0, losses: 0, ties: 0, rank: 1, pointsFor: 0, pointsAgainst: null, faabBalance: null, waiverPriority: null, clinchedPlayoffs: false,
      rosterPlayerIds: [ALLEN, DEF, UNKNOWN], starterPlayerIds: [ALLEN, DEF], reservePlayerIds: [],
      playerMap: {
        [ALLEN]: { name: 'Josh Allen', position: 'QB', team: 'Buf' },
        [DEF]: { name: 'Philadelphia', position: 'DEF', team: 'Phi' },
        [UNKNOWN]: { name: 'Nobody Filed', position: 'WR', team: 'Buf' },
      },
      rosterFetchStatus: 'fetched',
    }],
    schedule: [], scheduleWeeksExpected: null, scheduleWeeksCovered: 0,
    transactions: [{ transactionId: 't1', type: 'trade', status: 'successful', createdAt: null, teamKeys: ['470.l.1.t.1'], adds: { [ALLEN]: '470.l.1.t.1' }, drops: {} }],
    draftPicks: [{ round: 1, pickNumber: 1, teamKey: '470.l.1.t.1', playerId: ALLEN }],
    previousSeasons: [],
  }
}

beforeEach(() => {
  h.fail = false
  h.sport = 'NFL'
  h.saved = null
  h.identities = [{ canonicalName: 'Josh Allen', currentTeam: 'BUF', position: 'QB', sleeperId: '4984' }]
})

describe('connected Yahoo rosters', () => {
  it('stores our ids for the players and defences it can name, and keeps the rest as Yahoo sent them', async () => {
    const { payload: out, coverage } = await resolveYahooConnectedPlayerIds(payload())
    expect(out.teams[0]).toMatchObject({
      rosterPlayerIds: ['sleeper:4984', 'sleeper:PHI', UNKNOWN],
      starterPlayerIds: ['sleeper:4984', 'sleeper:PHI'],
    })
    expect(out.teams[0]!.playerMap['sleeper:4984']!.name).toBe('Josh Allen')
    expect(out.draftPicks[0]!.playerId).toBe('sleeper:4984')
    expect(coverage).toMatchObject({ provided: 3, resolved: 1, defenses: 1, unmatched: 1 })
  })

  it('is readable by the league screens, which read nothing from Yahoo ids', async () => {
    const readable = async (p: YahooImportPayload) => {
      const n = await YahooAdapter.normalize(p)
      return (sleeperReadablePlayerData('yahoo', { players: n.rosters[0]!.player_ids }, 'NFL') as { players: string[] }).players
    }
    expect(await readable(payload())).toEqual([])
    expect(await readable((await resolveYahooConnectedPlayerIds(payload())).payload)).toEqual(['4984', 'PHI'])
  })

  it('leaves transactions in Yahoo ids: they are stored once, under a key that includes the player id', async () => {
    const { payload: out } = await resolveYahooConnectedPlayerIds(payload())
    expect(out.transactions).toEqual(payload().transactions)
  })

  it('changes nothing for a sport we have no records for, or when the registry cannot be read', async () => {
    const college = payload('NCAAF')
    expect((await resolveYahooConnectedPlayerIds(college)).payload).toBe(college)
    h.fail = true
    const nfl = payload()
    expect((await resolveYahooConnectedPlayerIds(nfl)).payload).toBe(nfl)
  })
})

describe('open Yahoo offers use the ids the rosters store', () => {
  const offer = {
    transactionId: 'o1', type: 'pending_trade', status: 'proposed', createdAt: null,
    teamKeys: ['470.l.1.t.1', '470.l.1.t.2'],
    adds: { [ALLEN]: '470.l.1.t.1', [UNKNOWN]: '470.l.1.t.2' },
    drops: { [ALLEN]: '470.l.1.t.2', [UNKNOWN]: '470.l.1.t.1' },
    players: { [ALLEN]: { name: 'Josh Allen', position: 'QB', team: 'Buf' }, [UNKNOWN]: { name: 'Nobody Filed', position: 'WR', team: 'Buf' } },
  }
  const scan = () => {
    pending.mockResolvedValue({ ok: true, trades: [offer], teamKey: '470.l.1.t.1' })
    return scanPendingYahooTrades({ leagueId: 'L', platformLeagueId: '470.l.1', userId: 'u' })
  }

  it('converts who it can, and the offer can still be opened for review', async () => {
    const { trades } = await scan()
    expect(trades[0]!.assetsReceived[0]).toMatchObject({ playerId: 'sleeper:4984', playerName: 'Josh Allen' })
    expect(trades[0]!.assetsGiven[0]).toMatchObject({ playerId: UNKNOWN, playerName: 'Nobody Filed' })
    const review = await readYahooOfferForReview('L', 'u', 'o1', new Date())
    expect(review?.assetsReceived).toEqual([{ playerId: 'sleeper:4984' }])
  })

  it('converts nothing in a sport we have no records for', async () => {
    h.sport = 'NCAAF'
    expect((await scan()).trades[0]!.assetsReceived[0]!.playerId).toBe(ALLEN)
  })

  it('names a stored id in a trade and links it to its Sleeper player', async () => {
    const found = await resolveTradePlayers(['sleeper:4984'], { space: { provider: 'yahoo' }, sport: 'NFL' })
    expect(found.get('sleeper:4984')).toMatchObject({ ok: true, name: 'Josh Allen', sleeperId: '4984' })
  })
})

describe('one real Yahoo roster against the real registry rows (read 2026-12-23)', () => {
  it('identifies all fifteen players', async () => {
    const rows: Array<[string, string, string, string]> = [
      ['Cairo Santos', 'CHI', 'K', '2020'], ['Brandon Aubrey', 'DAL', 'K', '11533'], ['Jaxon Smith-njigba', 'SEA', 'WR', '9488'],
      ['Jaylen Warren', 'PIT', 'RB', '8228'], ['Jacory Croskey-merritt', 'WAS', 'RB', '12533'], ['Kenneth Walker', 'JAX', 'WR', '4634'],
      ['Cj Daniels', 'LAR', 'WR', '13270'], ['Colston Loveland', 'CHI', 'TE', '12517'], ['Aaron Jones', 'MIN', 'RB', '4199'],
      ['Jayden Daniels', 'WAS', 'QB', '11566'], ['Nico Collins', 'HOU', 'WR', '7569'], ['Kc Concepcion', 'CLE', 'WR', '13298'],
      ['Aj Barner', 'SEA', 'TE', '11603'], ['Josh Jacobs', 'GB', 'RB', '5850'], ['C.j. Stroud', 'HOU', 'QB', '9758'],
      ['Kenneth Walker III', 'KC', 'RB', '8151'],
    ]
    h.identities = rows.map(([canonicalName, currentTeam, position, sleeperId]) => ({ canonicalName, currentTeam, position, sleeperId }))
    const roster: Array<[string, string, string, string, string]> = [
      ['470.p.40896', 'Jayden Daniels', 'QB', 'Was', '11566'], ['470.p.33996', 'Kenneth Walker III', 'RB', 'KC', '8151'],
      ['470.p.34447', 'Jaylen Warren', 'RB', 'Pit', '8228'], ['470.p.40041', 'Jaxon Smith-Njigba', 'WR', 'Sea', '9488'],
      ['470.p.33477', 'Nico Collins', 'WR', 'Hou', '7569'], ['470.p.41001', 'AJ Barner', 'TE', 'Sea', '11603'],
      ['470.p.31856', 'Josh Jacobs', 'RB', 'GB', '5850'], ['470.p.40030', 'C.J. Stroud', 'QB', 'Hou', '9758'],
      ['470.p.30295', 'Aaron Jones Sr.', 'RB', 'Min', '4199'], ['470.p.41795', 'Colston Loveland', 'TE', 'Chi', '12517'],
      ['470.p.42010', 'Jacory Croskey-Merritt', 'RB', 'Was', '12533'], ['470.p.42646', 'KC Concepcion Jr.', 'WR', 'Cle', '13298'],
      ['470.p.40819', 'Brandon Aubrey', 'K', 'Dal', '11533'], ['470.p.28227', 'Cairo Santos', 'K', 'Chi', '2020'],
      ['470.p.100026', 'Seahawks', 'DEF', 'Sea', 'SEA'],
    ]
    const p = payload()
    p.draftPicks = []
    p.teams[0]!.rosterPlayerIds = roster.map(([id]) => id)
    p.teams[0]!.playerMap = Object.fromEntries(roster.map(([id, name, position, team]) => [id, { name, position, team }]))
    const { payload: out } = await resolveYahooConnectedPlayerIds(p)
    expect(out.teams[0]!.rosterPlayerIds).toEqual(roster.map(([, , , , sleeperId]) => `sleeper:${sleeperId}`))
  })
})
