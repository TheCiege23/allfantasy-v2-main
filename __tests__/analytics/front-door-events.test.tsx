// @vitest-environment jsdom
/**
 * Searches, app store taps and scrolling on the front pages (2027-01-02). The server decides what counts:
 * a real visitor, once per thing they did, and never what they typed or who they looked up.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LandingScrollBeacon } from '@/components/landing/LandingScrollBeacon'
import { campaignQuery, parseAttributionTouch } from '@/lib/analytics/attribution'
import { ANON_ID_COOKIE } from '@/lib/analytics/attributionCookies'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { FRONT_DOOR_COOKIE, frontDoorKind, readKinds, sanitizePlayerSearch, writeKinds } from '@/lib/analytics/frontDoor'
import { sendFrontDoorEvent } from '@/lib/analytics/sendFrontDoorEvent'

const mocks = vi.hoisted(() => ({ create: vi.fn(), getServerSession: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { analyticsEvent: { create: mocks.create } } }))
vi.mock('next-auth', () => ({ getServerSession: mocks.getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => (h: unknown) => h }))

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1'

async function send(event: string, meta: unknown, { anon = 'anon-1', seen = '', userAgent = PHONE } = {}) {
  const { POST } = await import('@/app/api/analytics/track/route')
  const cookie = [anon && `${ANON_ID_COOKIE}=${anon}`, seen && `${FRONT_DOOR_COOKIE}=${seen}`].filter(Boolean).join('; ')
  const request = new Request('https://allfantasy.ai/api/analytics/track', { method: 'POST', body: JSON.stringify({ event, meta }) })
  // jsdom's Request refuses these two headers, so they are read from a plain copy.
  const headers = new Headers({ 'content-type': 'application/json', 'user-agent': userAgent })
  const get = (name: string) => (name.toLowerCase() === 'cookie' ? cookie || null : headers.get(name))
  const asked = new Proxy(request, {
    get(target, key) {
      if (key === 'headers') return { get }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const res = await (POST as unknown as (r: Request) => Promise<Response>)(asked)
  const set = (res as Response & { cookies: { get(n: string): { value: string } | undefined } }).cookies.get(FRONT_DOOR_COOKIE)
  return { body: await res.json(), seen: set?.value ?? '' }
}
const saved = () => mocks.create.mock.calls.map(([row]) => (row as { data: { event: string; meta: Record<string, unknown> } }).data)

beforeEach(() => {
  mocks.create.mockReset().mockResolvedValue({})
  mocks.getServerSession.mockReset().mockResolvedValue(null)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('what the server keeps', () => {
  it('records a search by its sport and how it ended, and throws away who it was for', async () => {
    await send(ACQUISITION.PLAYER_SEARCHED, { page: 'landing', result: 'answered', sport: 'NBA', q: 'lebron', player: 'LeBron James', id: '23' })
    expect(saved()).toHaveLength(1)
    expect(saved()[0]!.event).toBe(ACQUISITION.PLAYER_SEARCHED)
    expect(saved()[0]!.meta).toMatchObject({ page: 'landing', result: 'answered', sport: 'NBA' })
    expect(JSON.stringify(saved()[0])).not.toMatch(/lebron|"23"/i)
  })

  it('counts the same thing once, and a different thing again', async () => {
    const first = await send(ACQUISITION.STORE_BADGE_TAPPED, { page: 'landing', store: 'app_store' })
    expect(first.seen).toBe('landing-app_store')
    const again = await send(ACQUISITION.STORE_BADGE_TAPPED, { page: 'landing', store: 'app_store' }, { seen: first.seen })
    expect(again.body).toEqual({ ok: true, dropped: true })
    const other = await send(ACQUISITION.STORE_BADGE_TAPPED, { page: 'landing', store: 'google_play' }, { seen: first.seen })
    expect(other.seen).toBe('landing-app_store.landing-google_play')
    expect(saved()).toHaveLength(2)
  })

  it('keeps each step of the scroll, and no number it did not ask for', async () => {
    await send(ACQUISITION.LANDING_SCROLLED, { page: 'landing', depth: 50 })
    await send(ACQUISITION.LANDING_SCROLLED, { page: 'landing', depth: 37 })
    expect(saved().map((r) => r.meta.depth)).toEqual(['50'])
  })

  it.each([
    ['a script that never loaded a page', { page: 'landing', depth: 50 }, { anon: '' }],
    ['a crawler', { page: 'landing', depth: 50 }, { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }],
    ['a page name that is not one', { page: 'landing?q=someone', depth: 50 }, {}],
    ['nothing useful', null, {}],
  ])('drops %s', async (_name, meta, as) => {
    expect((await send(ACQUISITION.LANDING_SCROLLED, meta, as)).body).toEqual({ ok: true, dropped: true })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('leaves ordinary events exactly as they were', async () => {
    await send('signup_method_selected', { method: 'email' })
    expect(saved()[0]!.meta).toMatchObject({ method: 'email' })
  })
})

describe('the list of what was already counted', () => {
  it('tells sports apart, ignores junk, and never grows without end', () => {
    expect(frontDoorKind(sanitizePlayerSearch({ page: 'landing', result: 'answered', sport: 'NBA' }))).toBe('landing-answered-NBA')
    expect(frontDoorKind(sanitizePlayerSearch({ page: 'landing', result: 'lebron' }))).toBeNull()
    expect(readKinds(undefined)).toEqual([])
    let seen: string[] = []
    for (let i = 0; i < 200; i += 1) seen = readKinds(writeKinds(seen, `landing-k${i}`))
    expect(seen).toHaveLength(40)
    expect(seen.at(-1)).toBe('landing-k199')
  })
})

describe('the scroll counter', () => {
  const scrollTo = (percent: number) => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 10_000 + window.innerHeight, configurable: true })
    Object.defineProperty(window, 'scrollY', { value: percent * 100, configurable: true })
    window.dispatchEvent(new Event('scroll'))
  }

  it('sends where a flick ended, only ever deeper, and the last step when they leave', () => {
    vi.useFakeTimers()
    const sent = vi.fn((..._args: unknown[]) => Promise.resolve(new Response()))
    vi.stubGlobal('fetch', sent)
    const depths = () => sent.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)).meta.depth)
    render(<LandingScrollBeacon page="landing" />)

    scrollTo(5)
    vi.advanceTimersByTime(2_000)
    expect(depths()).toEqual([])
    scrollTo(12)
    scrollTo(30)
    vi.advanceTimersByTime(2_000)
    expect(depths()).toEqual([25])
    scrollTo(0)
    vi.advanceTimersByTime(2_000)
    expect(depths()).toEqual([25])
    scrollTo(80)
    window.dispatchEvent(new Event('pagehide'))
    expect(depths()).toEqual([25, 75])
  })
})

describe('sending', () => {
  it('never throws into the tap it is counting', () => {
    const event = { event: ACQUISITION.STORE_BADGE_TAPPED, meta: { page: 'landing', store: 'app_store' } } as const
    vi.stubGlobal('fetch', () => {
      throw new Error('blocked')
    })
    expect(() => sendFrontDoorEvent(event)).not.toThrow()
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')))
    expect(() => sendFrontDoorEvent(event)).not.toThrow()
    vi.stubGlobal('fetch', () => undefined)
    expect(() => sendFrontDoorEvent(event)).not.toThrow()
  })
})

describe('the ad a visit came from, as a link', () => {
  const touch = (href: string, referrer: string | null = null) =>
    parseAttributionTouch({ url: new URL(href), referrer, now: new Date('2027-01-02T12:00:00.000Z') })

  it('carries the tags to the next browser, and the other browser reads back the same ad', () => {
    const query = campaignQuery(touch('https://allfantasy.ai/?utm_source=reddit&utm_medium=cpc&utm_campaign=alerts_jan&utm_content=picture_a'))
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      utm_source: 'reddit',
      utm_medium: 'cpc',
      utm_campaign: 'alerts_jan',
      utm_content: 'picture_a',
    })
    expect(touch(`https://allfantasy.ai/signup?${query}`)).toMatchObject({ source: 'reddit', campaign: 'alerts_jan', content: 'picture_a' })
  })

  it('is empty when nothing brought them', () => {
    expect(campaignQuery(null)).toBe('')
  })
})
