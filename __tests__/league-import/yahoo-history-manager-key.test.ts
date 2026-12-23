/**
 * @vitest-environment node
 *
 * A finished Yahoo season is saved one row per team, keyed by the team's manager. While that key
 * was Yahoo's hidden-guid placeholder, every team of a season shared it: ten upserts onto one row,
 * so a season kept the LAST team's record and lost the other nine. Drives the real
 * `syncYahooHistoricalBackfillAfterImport`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  payload: null as unknown,
  standings: [] as Array<{ season: number; rows: Array<{ rosterId: string }> }>,
  snapshots: [] as Array<{ teamId: string; rosterPlayers: Array<{ ownerId: string; ownerName: string; rosterId: string }> }>,
}))

vi.mock('@/lib/prisma', () => {
  const op = (record?: (args: any) => void) => (args: any) => {
    record?.(args)
    return Promise.resolve({})
  }
  return {
    prisma: {
      league: { findUnique: vi.fn(async () => ({ id: 'L', platform: 'yahoo', platformLeagueId: '470.l.1361311' })) },
      rosterSnapshot: { create: op((args) => h.snapshots.push(args.data)), deleteMany: op() },
      matchupFact: { create: op(), deleteMany: op() },
      draftFact: { create: op(), deleteMany: op() },
      $transaction: async (ops: Array<Promise<unknown>>) => Promise.all(ops),
    },
  }
})
vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', () => ({
  fetchYahooLeagueForImport: vi.fn(async () => h.payload),
}))
vi.mock('@/lib/dynasty-import/normalize-historical', () => ({
  persistDynastySeason: vi.fn(async () => {}),
  persistStandings: vi.fn(async (_leagueId: string, season: number, rows: Array<{ rosterId: string }>) => {
    h.standings.push({ season, rows })
  }),
}))
vi.mock('@/lib/league-import/bulkWarehouseFactPersistence', () => ({ persistSeasonStandingFacts: vi.fn(async () => {}) }))
vi.mock('@/lib/league-import/persistProviderTransactionFacts', () => ({ persistProviderTransactionFacts: vi.fn(async () => 0) }))
vi.mock('@/lib/league-import/refreshHistoricalDerivedData', () => ({
  refreshHistoricalDerivedData: vi.fn(async () => ({ graph: { refreshed: true }, hallOfFame: { refreshed: true } })),
}))

import { syncYahooHistoricalBackfillAfterImport } from '@/lib/league-import/yahoo/YahooHistoricalBackfillService'

const KEY = '461.l.777'
const T = (n: number) => `${KEY}.t.${n}`

/** A finished season as the fixed fetch service returns it: no guid for a hidden manager. */
function season(guidOf: (n: number) => string | null) {
  return {
    league: { leagueKey: KEY, leagueId: '777', name: 'Gridiron', sport: 'NFL', season: 2025, numTeams: 4, isFinished: true },
    settings: null,
    teams: [1, 2, 3, 4].map((n) => ({
      teamKey: T(n),
      teamId: String(n),
      // Yahoo's league-local manager number: "1" to "4" in every league there is.
      managerId: String(n),
      managerGuid: guidOf(n),
      managerName: `Manager ${n}`,
      teamName: `Team ${n}`,
      wins: 10 - n,
      losses: n,
      ties: 0,
      rank: n,
      pointsFor: 100 - n,
      pointsAgainst: 90,
      rosterPlayerIds: [`sleeper:${n}00`],
      starterPlayerIds: [`sleeper:${n}00`],
      reservePlayerIds: [],
      playerMap: { [`sleeper:${n}00`]: { name: `Player ${n}`, position: 'QB', team: 'BUF' } },
      rosterFetchStatus: 'fetched',
    })),
    schedule: [],
    transactions: [],
    draftPicks: [],
    previousSeasons: [],
  }
}

beforeEach(() => {
  h.standings = []
  h.snapshots = []
})

describe('a finished Yahoo season keeps one standings row per team', () => {
  it('🛑 keys each team by itself when Yahoo hides every guid, so no team overwrites another', async () => {
    h.payload = season(() => null)

    const summary = await syncYahooHistoricalBackfillAfterImport({ leagueId: 'L', userId: 'u1' })

    expect(summary.error).toBeUndefined()
    expect(h.standings).toHaveLength(1)
    const ids = h.standings[0]!.rows.map((row) => row.rosterId)
    expect(ids).toEqual([T(1), T(2), T(3), T(4)])
    expect(new Set(ids).size).toBe(4)
  })

  it('never uses Yahoo’s league-local manager number as the key', async () => {
    h.payload = season(() => null)

    await syncYahooHistoricalBackfillAfterImport({ leagueId: 'L', userId: 'u1' })

    for (const row of h.standings[0]!.rows) expect(['1', '2', '3', '4']).not.toContain(row.rosterId)
    for (const snapshot of h.snapshots) expect(['1', '2', '3', '4']).not.toContain(snapshot.rosterPlayers[0]!.ownerId)
  })

  it('keys a team by a real guid, which is the same person in every season', async () => {
    h.payload = season((n) => (n === 2 ? 'REALGUID' : null))

    await syncYahooHistoricalBackfillAfterImport({ leagueId: 'L', userId: 'u1' })

    expect(h.standings[0]!.rows.map((row) => row.rosterId)).toEqual([T(1), 'REALGUID', T(3), T(4)])
  })

  it('stamps the season-end roster with the same manager key as the standings', async () => {
    h.payload = season((n) => (n === 2 ? 'REALGUID' : null))

    await syncYahooHistoricalBackfillAfterImport({ leagueId: 'L', userId: 'u1' })

    expect(h.snapshots.map((snapshot) => snapshot.rosterPlayers[0]!.ownerId)).toEqual([T(1), 'REALGUID', T(3), T(4)])
    expect(h.snapshots.map((snapshot) => snapshot.rosterPlayers[0]!.rosterId)).toEqual([T(1), T(2), T(3), T(4)])
  })
})
