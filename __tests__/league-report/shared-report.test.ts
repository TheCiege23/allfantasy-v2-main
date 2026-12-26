import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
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
import { missingMessages } from '@/lib/i18n/messages'
import { sharedCounts, sharedReportMessages } from '@/lib/i18n/shared-report-copy'
import type { Finding } from '@/lib/league-report/analyze'
import { findLeagueMember, loadSharedReport, type LeagueReport, type LeagueReportDeps } from '@/lib/league-report/report'
import { sharedReportImagePath, sharedReportPath } from '@/lib/league-report/sharedLink'

const httpError = (status: number) => new (SleeperHttpError as unknown as new (status: number) => Error)(status)

const REPORT: LeagueReport = {
  leagueId: '1000001', leagueName: 'Dynasty Dragons', teams: 12, season: '2026', fromLastSeason: false,
  weeks: { from: 1, to: 15 }, asOf: '2026-12-25T00:00:00Z', level: 'bad', findings: [], missing: [],
}

const league = vi.fn()
const base = {
  now: () => new Date('2026-12-25T12:00:00Z'),
  state: async () => null,
  resolveUser: vi.fn(),
  leagueUsers: vi.fn(),
  league,
  readSaved: vi.fn(),
  readLast: vi.fn(),
  takeReport: vi.fn(),
}
const deps = base as unknown as LeagueReportDeps

beforeEach(() => {
  vi.resetAllMocks()
  base.readSaved.mockResolvedValue(null)
  base.readLast.mockResolvedValue(REPORT)
  base.takeReport.mockReturnValue(true)
  base.resolveUser.mockResolvedValue({ user_id: 'u1', username: 'Guap' })
  base.leagueUsers.mockResolvedValue([{ user_id: 'u1' }, { user_id: 'u2' }])
})

describe('the report behind a shared link', () => {
  it('a robot gets the last report on file and starts nothing', async () => {
    expect(await loadSharedReport('1000001', false, deps)).toEqual({ status: 'ok', report: REPORT })
    expect(league).not.toHaveBeenCalled()
    expect(base.takeReport).not.toHaveBeenCalled()
  })

  it('a robot with nothing on file is told to wait, not that the league is gone', async () => {
    base.readLast.mockResolvedValue(null)
    expect(await loadSharedReport('1000001', false, deps)).toEqual({ status: 'busy' })
  })

  it('a person gets the last report when Sleeper is down or this minute is full', async () => {
    league.mockRejectedValue(httpError(503))
    expect(await loadSharedReport('1000001', true, deps)).toEqual({ status: 'ok', report: REPORT })
    base.takeReport.mockReturnValue(false)
    expect(await loadSharedReport('1000001', true, deps)).toEqual({ status: 'ok', report: REPORT })
  })

  it('a league Sleeper no longer has is gone, even with an old report on file', async () => {
    league.mockRejectedValue(httpError(404))
    expect(await loadSharedReport('1000001', true, deps)).toEqual({ status: 'not_found' })
  })
})

describe('is this username in the league', () => {
  it('answers for a member, spelled the way Sleeper does', async () => {
    expect(await findLeagueMember('1000001', 'guap', deps)).toEqual({ status: 'ok', username: 'Guap' })
  })

  it('tells no such user, not in this league and Sleeper is down apart', async () => {
    base.leagueUsers.mockResolvedValueOnce([{ user_id: 'u2' }])
    expect(await findLeagueMember('1000001', 'guap', deps)).toEqual({ status: 'not_in_league' })
    base.leagueUsers.mockRejectedValueOnce(httpError(500))
    expect(await findLeagueMember('1000001', 'guap', deps)).toEqual({ status: 'unavailable' })
    base.resolveUser.mockResolvedValue(null)
    expect(await findLeagueMember('1000001', 'nobody', deps)).toEqual({ status: 'not_found' })
  })
})

describe('what the league is told', () => {
  // The worst league there is: one manager behind every bad number.
  const BAD = [
    { key: 'quiet', level: 'bad', teams: 12, quiet: 1, fromWeek: 10, toWeek: 14 },
    { key: 'open_teams', level: 'bad', teams: 12, open: 1 },
    { key: 'lineups', level: 'bad', teams: 12, shortTeams: 1, shortLineups: 6, lineups: 60, fromWeek: 10, toWeek: 14 },
    { key: 'trades', level: 'watch', teams: 12, trades: 0, tradingTeams: 0 },
    { key: 'returning', level: 'watch', previous: 12, returned: 11, previousSeason: '2025' },
  ] as unknown as Finding[]
  const said = (lang: 'en' | 'es', findings = BAD, teams = 12) => sharedCounts({ findings, teams }, lang).map((c) => `${c.title} ${c.detail ?? ''}`).join('\n')

  it('says who did, never who did not', () => {
    const en = said('en')
    expect(en).toContain('11 of 12 teams are still making moves')
    expect(en).toContain('11 of 12 teams set a full lineup every week')
    expect(en).toContain('11 of 12 managers came back from 2025')
    expect(en).not.toMatch(/quiet|inactive|missed|empty|\bshort\b|\b1 of 12|\b1 team|left|didn.t|attention/i)
    const es = said('es')
    expect(es).toContain('11 de 12 equipos siguen activos')
    expect(es).not.toMatch(/inactiv|callad|vac[ií]|falt|\b1 de 12|\b1 equipo\b/i)
  })

  it('leads with the fullest count and ends with an open spot', () => {
    const counts = sharedCounts({ findings: BAD, teams: 12 }, 'en')
    expect(counts.at(-1)?.key).toMatch(/open_teams|trades/)
    expect(counts[0]?.bar).toBeCloseTo(11 / 12)
  })

  it('reads naturally when everyone did, and for one', () => {
    const all = [
      { key: 'quiet', level: 'good', teams: 12, quiet: 0, fromWeek: 14, toWeek: 14 },
      { key: 'trades', level: 'good', teams: 12, trades: 1, tradingTeams: 2 },
    ] as unknown as Finding[]
    expect(said('en', all)).toContain('Every team is still making moves A claim, pickup or trade in week 14.')
    expect(said('en', all)).toContain('2 of 12 teams made a trade 1 trade this season.')
  })

  it('never says "every team" about the few an elimination league has left', () => {
    // A real one, week 15: 18 teams, 3 still in it.
    const left = (quiet: number, shortTeams: number) =>
      [
        { key: 'quiet', level: 'good', teams: 3, quiet, fromWeek: 11, toWeek: 15 },
        { key: 'lineups', level: 'good', teams: 8, shortTeams, shortLineups: shortTeams, lineups: 25, fromWeek: 11, toWeek: 15 },
      ] as unknown as Finding[]
    expect(said('en', left(0, 0), 18)).toBe(
      'All 3 teams still playing are making moves A claim, pickup or trade in weeks 11–15.\nAll 8 teams that played set a full lineup In weeks 11–15.',
    )
    expect(said('en', left(1, 1), 18)).toContain('2 of the 3 teams still playing are making moves')
    expect(said('en', left(1, 1), 18)).toContain('7 of the 8 teams that played set a full lineup every week')
    expect(said('es', left(0, 0), 18)).toContain('Los 3 equipos que siguen en juego están activos')
    expect(said('es', left(1, 1), 18)).toContain('2 de los 3 equipos que siguen en juego están activos')
  })

  it('has every word in Spanish', () => {
    expect(missingMessages(sharedReportMessages, 'es')).toEqual([])
  })
})

describe('the link', () => {
  it('names the league and nothing else', () => {
    expect(sharedReportPath('1000001')).toBe('/league-health/1000001')
    expect(sharedReportPath('1000001', 'es')).toBe('/league-health/1000001?lang=es')
    expect(sharedReportImagePath('1000001', 'en', '2026-12-25T00:00:00Z')).toBe('/league-health/1000001/card?v=2026-12-25')
  })
})
