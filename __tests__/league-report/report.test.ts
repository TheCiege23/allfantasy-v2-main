import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
// The cache layer and database are injected below; this only stops the import reaching for a real one.
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/api-cache/SleeperCacheLayer', () => {
  class SleeperHttpError extends Error {
    constructor(public status: number) {
      super(`Sleeper ${status}`)
    }
  }
  const never = () => {
    throw new Error('a test reached the real Sleeper layer')
  }
  return {
    SleeperHttpError,
    getLeagueInfo: never,
    getLeagueMatchups: never,
    getLeagueRosters: never,
    getLeagueTransactions: never,
    getLeagueUsers: never,
    getSleeperState: never,
    getUserLeagues: never,
    resolveSleeperUser: never,
  }
})

import { SleeperHttpError } from '@/lib/api-cache/SleeperCacheLayer'
import {
  buildLeagueReport,
  listReportLeagues,
  PARTIAL_REPORT_TTL_MS,
  REPORT_TTL_MS,
  type LeagueReportDeps,
} from '@/lib/league-report/report'

type Row = Record<string, unknown>

const IN_SEASON = { season: '2026', previous_season: '2025', season_type: 'regular', week: 16 }
const OFFSEASON = { season: '2027', previous_season: '2026', season_type: 'off', week: 0 }

const league = (id: string, extra: Row = {}): Row => ({
  league_id: id,
  name: `League ${id}`,
  season: '2026',
  sport: 'nfl',
  status: 'in_season',
  total_rosters: 4,
  settings: { type: 2, playoff_week_start: 15 },
  roster_positions: ['QB', 'RB', 'BN'],
  ...extra,
})
const teams = (owners: Array<string | null>): Row[] => owners.map((owner_id, i) => ({ roster_id: i + 1, owner_id }))
const httpError = (status: number) => new (SleeperHttpError as unknown as new (status: number) => Error)(status)

function deps(over: Partial<LeagueReportDeps> = {}): LeagueReportDeps {
  return {
    now: () => new Date('2026-12-25T12:00:00Z'),
    state: async () => IN_SEASON,
    resolveUser: async () => ({ user_id: 'u1', username: 'Guap' }),
    userLeagues: async () => [],
    leagueUsers: async () => [],
    league: async (id) => league(id),
    rosters: async () => teams(['u1', 'u2', 'u3', 'u4']),
    transactions: async () => [],
    matchups: async () => teams(['u1', 'u2', 'u3', 'u4']).map((r) => ({ ...r, starters: ['11', '12'] })),
    readSaved: async () => null,
    save: async () => {},
    takeRoleRead: () => true,
    takeReport: () => true,
    ...over,
  }
}

describe('the leagues to choose from', () => {
  it('puts the leagues they run first, co-commissioners included, and keeps Sleeper’s order otherwise', async () => {
    const result = await listReportLeagues('guap', deps({
      userLeagues: async () => [league('a'), league('b'), league('c')],
      // Sleeper marks a commissioner AND a co-commissioner with the same `is_owner`.
      leagueUsers: async (id) => [{ user_id: 'u1', is_owner: id === 'c' }, { user_id: 'u2', is_owner: true }],
    }))
    expect(result).toMatchObject({ status: 'ok', username: 'Guap', season: '2026', leaguesNotShown: 0 })
    if (result.status !== 'ok') return
    expect(result.leagues.map((l) => [l.leagueId, l.runs])).toEqual([['c', true], ['a', false], ['b', false]])
    expect(result.leagues[0]).toMatchObject({ teams: 4, format: 'dynasty', season: '2026' })
  })

  it('lists a league without the tag when Sleeper will not say who runs it', async () => {
    const result = await listReportLeagues('guap', deps({
      userLeagues: async () => [league('a')],
      leagueUsers: async () => {
        throw httpError(500)
      },
    }))
    expect(result).toMatchObject({ status: 'ok', leagues: [{ leagueId: 'a', runs: null }] })
  })

  it('in the offseason also lists last season’s leagues nobody has renewed yet', async () => {
    const result = await listReportLeagues('guap', deps({
      state: async () => OFFSEASON,
      userLeagues: async (_id, season) =>
        season === '2027'
          ? [league('new', { season: '2027', previous_league_id: 'old' })]
          : [league('old'), league('stale')],
    }))
    // `old` was renewed as `new`; `stale` was not, and is exactly the league this report is for.
    expect(result.status === 'ok' && result.leagues.map((l) => l.leagueId)).toEqual(['new', 'stale'])
  })

  it('tells "no such user" from "Sleeper is down"', async () => {
    expect(await listReportLeagues('x', deps({ resolveUser: async () => null }))).toEqual({ status: 'not_found' })
    const down = async () => {
      throw httpError(503)
    }
    expect(await listReportLeagues('x', deps({ resolveUser: down }))).toEqual({ status: 'unavailable' })
    expect(await listReportLeagues('x', deps({ userLeagues: down }))).toEqual({ status: 'unavailable' })
  })

  it('says someone has no leagues only when both seasons were read', async () => {
    const halfDown = deps({
      userLeagues: async (_id, season) => {
        if (season === '2025') throw httpError(503)
        return []
      },
    })
    expect(await listReportLeagues('x', halfDown)).toEqual({ status: 'unavailable' })
    expect(await listReportLeagues('x', deps())).toMatchObject({ status: 'ok', leagues: [] })
  })
})

describe('one league’s report', () => {
  it('reads each finished week once and saves the result for the next reader', async () => {
    const transactions = vi.fn(async () => [])
    const save = vi.fn(async () => {})
    const result = await buildLeagueReport('9', deps({ transactions, save }))
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.report).toMatchObject({ leagueId: '9', leagueName: 'League 9', teams: 4, season: '2026', fromLastSeason: false })
    expect(result.report.findings.length).toBeGreaterThan(0)
    const weeks = transactions.mock.calls.map((call) => (call as unknown[])[1])
    expect(new Set(weeks).size).toBe(weeks.length)
    expect(save).toHaveBeenCalledWith(result.report, REPORT_TTL_MS)
  })

  it('returns a saved report without reading Sleeper or spending this minute’s share', async () => {
    const saved = { leagueId: '9', leagueName: 'Saved' }
    const fail = () => {
      throw new Error('read')
    }
    const result = await buildLeagueReport('9', deps({ readSaved: async () => saved as never, league: fail as never, takeReport: fail as never }))
    expect(result).toEqual({ status: 'ok', report: saved })
  })

  it('keeps a report with a check Sleeper did not answer for minutes, not hours, and says which', async () => {
    const save = vi.fn(async () => {})
    const result = await buildLeagueReport('9', deps({
      save,
      matchups: async () => {
        throw httpError(500)
      },
    }))
    expect(result.status === 'ok' && result.report.missing).toContainEqual({ key: 'lineups', reason: 'not_loaded' })
    expect((save.mock.calls[0] as unknown[])[1]).toBe(PARTIAL_REPORT_TTL_MS)
  })

  it('before a new season starts, reads the season it carries on from and says so', async () => {
    const result = await buildLeagueReport('new', deps({
      state: async () => OFFSEASON,
      league: async (id) =>
        id === 'new'
          ? league('new', { season: '2027', status: 'pre_draft', previous_league_id: 'old', name: 'Renewed' })
          : league('old', { status: 'complete' }),
      // One manager did not come back.
      rosters: async (id) => (id === 'new' ? teams(['u1', 'u2', 'u3', null]) : teams(['u1', 'u2', 'u3', 'u4'])),
    }))
    expect(result).toMatchObject({ status: 'ok', report: { leagueId: 'new', leagueName: 'Renewed', season: '2026', fromLastSeason: true } })
    if (result.status !== 'ok') return
    const found = [...result.report.findings]
    expect(found.some((f) => f.key === 'open_teams' || f.key === 'returning')).toBe(true)
  })

  it('answers each dead end in its own way', async () => {
    const newLeague = async () => league('9', { status: 'pre_draft', season: '2027' })
    expect(await buildLeagueReport('9', deps({ state: async () => OFFSEASON, league: newLeague }))).toEqual({ status: 'no_season', leagueName: 'League 9' })
    expect(await buildLeagueReport('9', deps({ league: async () => league('9', { sport: 'nba' }) }))).toEqual({ status: 'not_nfl', leagueName: 'League 9' })
    expect(await buildLeagueReport('9', deps({ league: async () => null }))).toEqual({ status: 'not_found' })
    const failing = (status: number) => async () => {
      throw httpError(status)
    }
    expect(await buildLeagueReport('9', deps({ league: failing(404) }))).toEqual({ status: 'not_found' })
    expect(await buildLeagueReport('9', deps({ league: failing(500) }))).toEqual({ status: 'unavailable' })
    expect(await buildLeagueReport('9', deps({ takeReport: () => false }))).toEqual({ status: 'busy' })
  })

  it('never carries a manager’s name or id: the report is public', async () => {
    const result = await buildLeagueReport('9', deps({
      rosters: async () => teams(['owner-one', 'owner-two', 'owner-three', 'owner-four']).map((r) => ({ ...r, metadata: { team_name: 'Shame FC' } })),
    }))
    expect(result.status).toBe('ok')
    expect(JSON.stringify(result)).not.toMatch(/owner-|Shame/)
  })
})
