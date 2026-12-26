import { beforeEach, describe, expect, it, vi } from 'vitest'

const list = vi.hoisted(() => vi.fn())
const build = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-report/report', () => ({ listReportLeagues: list, buildLeagueReport: build }))
const record = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics/recordFunnelEvent', () => ({ recordFunnelEvent: record }))
// Telemetry is not under test; pass the handler through untouched.
vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => (h: unknown) => h }))

import { POST as leagues } from '@/app/api/league-health/leagues/route'
import { POST as report } from '@/app/api/league-health/report/route'

let ipSeq = 0
const call =
  (handler: unknown, path: string) =>
  (body: unknown, ip = `203.0.113.${++ipSeq % 250}`, headers: Record<string, string> = {}): Promise<Response> =>
    (handler as (request: Request) => Promise<Response>)(
      new Request(`https://allfantasy.test${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers },
        body: JSON.stringify(body),
      }),
    )
const postLeagues = call(leagues, '/api/league-health/leagues')
const postReport = call(report, '/api/league-health/report')

const LIST = { status: 'ok', username: 'Guap', season: '2026', leagues: [], leaguesNotShown: 0 }
const PHONE = { cookie: 'af_anon_id=anon-9', 'user-agent': 'Mozilla/5.0 (iPhone)' }
const ROBOT = { 'user-agent': 'Google-Ads-Conversions' }

beforeEach(() => {
  vi.clearAllMocks()
  list.mockResolvedValue(LIST)
  build.mockResolvedValue({ status: 'ok', report: { leagueId: '123456789' } })
})

describe('POST /api/league-health/leagues', () => {
  it('lists the leagues and is never cached', async () => {
    const res = await postLeagues({ username: '@Guap' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, username: 'Guap' })
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(list).toHaveBeenCalledWith('Guap')
  })

  it('refuses a robot’s form and a name that could reach a provider path, before any Sleeper read', async () => {
    expect((await postLeagues({ username: 'guap', website: 'http://spam' })).status).toBe(400)
    expect((await postLeagues({ username: 'guap', form_rendered_at: Date.now() })).status).toBe(400)
    const bad = await postLeagues({ username: '../league/1' })
    expect([bad.status, (await bad.json()).error]).toEqual([400, 'INVALID_USERNAME'])
    expect(list).not.toHaveBeenCalled()
  })

  it('tells "not found" from "Sleeper is down"', async () => {
    list.mockResolvedValueOnce({ status: 'not_found' })
    expect((await postLeagues({ username: 'nobody' })).status).toBe(404)
    list.mockResolvedValueOnce({ status: 'unavailable' })
    expect((await postLeagues({ username: 'guap' })).status).toBe(503)
  })

  it('limits one connection before reading Sleeper', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 14; i += 1) statuses.push((await postLeagues({ username: `user${i}` }, '198.51.100.21')).status)
    expect(statuses.slice(12)).toEqual([429, 429])
    expect(list).toHaveBeenCalledTimes(12)
  })

  it('counts a typed username without the name, and not an opened link or a robot', async () => {
    await postLeagues({ username: 'guap', typed: true, form_rendered_at: Date.now() - 60_000 }, undefined, PHONE)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0]![0]).toMatchObject({ event: 'acquisition.username_submitted', meta: { surface: 'league_health' } })
    expect(JSON.stringify(record.mock.calls[0]![0])).not.toContain('guap')
    await postLeagues({ username: 'guap' }, undefined, PHONE)
    await postLeagues({ username: 'guap', typed: true }, undefined, ROBOT)
    expect(record).toHaveBeenCalledTimes(1)
  })
})

describe('POST /api/league-health/report', () => {
  it('returns the report and counts the view, without saying which league', async () => {
    const res = await postReport({ leagueId: '123456789' }, undefined, PHONE)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0]![0]).toMatchObject({ event: 'acquisition.report_viewed', meta: { surface: 'league_health' } })
    expect(JSON.stringify(record.mock.calls[0]![0])).not.toContain('123456789')
  })

  it('refuses anything that is not a Sleeper league id', async () => {
    for (const leagueId of ['../user/1', 'abc', '', null, '12']) {
      expect((await postReport({ leagueId })).status, String(leagueId)).toBe(400)
    }
    expect(build).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: 'not_found' }, 404, 'NOT_FOUND'],
    [{ status: 'no_season', leagueName: 'Rookies' }, 422, 'NO_SEASON'],
    [{ status: 'not_nfl', leagueName: 'Hoops' }, 422, 'NOT_NFL'],
    [{ status: 'busy' }, 503, 'BUSY'],
    [{ status: 'unavailable' }, 503, 'SLEEPER_UNAVAILABLE'],
  ])('%o answers %i %s, and is not counted as a report seen', async (result, status, error) => {
    build.mockResolvedValueOnce(result)
    const res = await postReport({ leagueId: '123456789' }, undefined, PHONE)
    expect(res.status).toBe(status)
    expect(await res.json()).toMatchObject({ ok: false, error, ...('leagueName' in result ? { leagueName: result.leagueName } : {}) })
    expect(record).not.toHaveBeenCalled()
  })

  it('limits one connection before reading Sleeper', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 42; i += 1) statuses.push((await postReport({ leagueId: `12345678${i}` }, '198.51.100.22')).status)
    expect(statuses.slice(40)).toEqual([429, 429])
    expect(build).toHaveBeenCalledTimes(40)
  })
})
