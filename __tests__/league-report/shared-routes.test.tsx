import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const load = vi.hoisted(() => vi.fn())
const member = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-report/report', () => ({ loadSharedReport: load, findLeagueMember: member }))
const record = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics/recordFunnelEvent', () => ({ recordFunnelEvent: record }))
vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => (h: unknown) => h }))
const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/landing/get-home-initial-session', () => ({ getHomeInitialSession: async () => null }))

import { POST as claim } from '@/app/api/league-health/claim/route'
import { GET as card } from '@/app/league-health/[leagueId]/card/route'
import { generateMetadata } from '@/app/league-health/[leagueId]/page'

const REPORT = {
  leagueId: '1000001', leagueName: 'Dynasty 🐉 Dragons', teams: 12, season: '2026', fromLastSeason: false,
  weeks: { from: 1, to: 15 }, asOf: '2026-12-25T00:00:00Z', level: 'bad',
  findings: [{ key: 'quiet', level: 'bad', teams: 12, quiet: 1, fromWeek: 10, toWeek: 14 }],
  missing: [],
}

let ipSeq = 0
const ask = (body: unknown, ip = `203.0.113.${++ipSeq % 250}`): Promise<Response> =>
  (claim as unknown as (r: Request) => Promise<Response>)(
    new Request('https://allfantasy.test/api/league-health/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, cookie: 'af_anon_id=anon-9', 'user-agent': 'Mozilla/5.0 (iPhone)' },
      body: JSON.stringify(body),
    }),
  )
const picture = (leagueId: string, query = '') =>
  card(new Request(`https://allfantasy.test/league-health/${leagueId}/card${query}`), { params: Promise.resolve({ leagueId }) })
const metadata = (leagueId: string, lang?: string) =>
  generateMetadata({ params: Promise.resolve({ leagueId }), searchParams: Promise.resolve(lang ? { lang } : {}) })

beforeEach(() => {
  vi.clearAllMocks()
  request.headers = new Headers({ 'user-agent': 'Mozilla/5.0 (iPhone)' })
  load.mockResolvedValue({ status: 'ok', report: REPORT })
  member.mockResolvedValue({ status: 'ok', username: 'Pat' })
})

describe('POST /api/league-health/claim', () => {
  it('says yes for a member, and counts the typed name without keeping it', async () => {
    const res = await ask({ leagueId: '1000001', username: '@pat' })
    expect([res.status, await res.json()]).toEqual([200, { ok: true, username: 'Pat' }])
    expect(member).toHaveBeenCalledWith('1000001', 'pat')
    expect(record.mock.calls[0]![0]).toMatchObject({ event: 'acquisition.username_submitted', meta: { surface: 'shared_report' } })
    expect(JSON.stringify(record.mock.calls)).not.toMatch(/pat|1000001/i)
  })

  it.each([
    ['not_found', 404, 'NOT_FOUND'],
    ['not_in_league', 404, 'NOT_IN_LEAGUE'],
    ['unavailable', 503, 'SLEEPER_UNAVAILABLE'],
  ])('%s answers %i %s', async (status, code, error) => {
    member.mockResolvedValueOnce({ status })
    const res = await ask({ leagueId: '1000001', username: 'pat' })
    expect([res.status, (await res.json()).error]).toEqual([code, error])
  })

  it('refuses robots, bad ids and too many tries before any Sleeper read', async () => {
    for (const body of [
      { leagueId: '1000001', username: 'pat', website: 'http://spam' },
      { leagueId: '1000001', username: 'pat', form_rendered_at: Date.now() },
      { leagueId: '../user/1', username: 'pat' },
      { leagueId: '1000001', username: '../league/1' },
    ]) {
      expect((await ask(body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(member).not.toHaveBeenCalled()
    const statuses: number[] = []
    for (let i = 0; i < 13; i += 1) statuses.push((await ask({ leagueId: '1000001', username: 'pat' }, '198.51.100.40')).status)
    expect(statuses.at(-1)).toBe(429)
    expect(member).toHaveBeenCalledTimes(12)
  })
})

describe('the link preview', () => {
  it('draws the counts from the report on file, without starting one', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await picture('1000001')
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(Array.from(bytes.slice(1, 4))).toEqual([80, 78, 71])
    expect(load).toHaveBeenCalledWith('1000001', false)
    // The dragon in the name is not fetched from an emoji site.
    expect(fetchSpy.mock.calls.filter((c) => /^https?:/.test(String(c[0])))).toEqual([])
    fetchSpy.mockRestore()
  })

  it('shows the plain AllFantasy picture when there is nothing on file', async () => {
    load.mockResolvedValueOnce({ status: 'busy' })
    for (const res of [await picture('1000001'), await picture('not-a-league')]) {
      expect([res.status, res.headers.get('location')]).toEqual([302, '/og-image.jpg'])
    }
  })

  it('describes the league in counts, and is never indexed', async () => {
    const meta = await metadata('1000001')
    expect(meta.robots).toEqual({ index: false, follow: false })
    expect(meta.openGraph).toMatchObject({ title: 'How Dynasty 🐉 Dragons did in 2026', url: '/league-health/1000001' })
    expect(meta.description).toBe('11 of 12 teams are still making moves.')
    expect(JSON.stringify(meta.openGraph)).toContain('/league-health/1000001/card?v=2026-12-25')
    expect((await metadata('1000001', 'es')).description).toBe('11 de 12 equipos siguen activos.')
  })

  it('a robot reading the link never starts a report; a person may', async () => {
    await metadata('1000001')
    expect(load).toHaveBeenLastCalledWith('1000001', true)
    request.headers = new Headers({ 'user-agent': 'facebookexternalhit/1.1 Facebot Twitterbot/1.0' })
    await metadata('1000001')
    expect(load).toHaveBeenLastCalledWith('1000001', false)
    load.mockClear()
    await metadata('<script>')
    expect(load).not.toHaveBeenCalled()
  })
})
