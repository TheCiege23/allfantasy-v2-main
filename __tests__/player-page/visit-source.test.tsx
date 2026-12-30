/**
 * @vitest-environment jsdom
 *
 * Where a signed-out visitor to a player page came from: what the browser sends, and what the server keeps.
 */
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LandingViewBeacon } from '@/components/landing/LandingViewBeacon'
import { ANON_ID_COOKIE } from '@/lib/analytics/attributionCookies'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { PLAYER_PAGE_DEDUPE_COOKIE, sanitizePlayerPageMeta } from '@/lib/analytics/landingView'

const mocks = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { analyticsEvent: { create: mocks.create } } }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => null) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => (handler: unknown) => handler }))

const PAGE = '/players/saquon-barkley-nfl-4866'

describe('what the server keeps', () => {
  it('keeps the outside site’s name and nothing else from its address', () => {
    expect(sanitizePlayerPageMeta({ landing_path: `${PAGE}?email=a@b.c`, entry: 'referrer', referrer: 'https://www.google.com/search?q=private+words' })).toEqual({
      landing_path: PAGE,
      entry: 'referrer',
      referrer_host: 'google.com',
    })
  })

  it('does not count our own pages, or a sign-in hop, as an outside site', () => {
    expect(sanitizePlayerPageMeta({ landing_path: PAGE, entry: 'referrer', referrer: 'https://www.allfantasy.ai/' })).toEqual({ landing_path: PAGE, entry: 'inside' })
    expect(sanitizePlayerPageMeta({ landing_path: PAGE, entry: 'direct' })).toEqual({ landing_path: PAGE, entry: 'direct' })
  })

  it('drops an entry word it does not know', () => {
    expect(sanitizePlayerPageMeta({ landing_path: PAGE, entry: 'paid', referrer_host: 'made-up.com' })).toEqual({ landing_path: PAGE })
    expect(sanitizePlayerPageMeta(null)).toEqual({})
  })
})

describe('the recorded visit', () => {
  async function send(cookies: string) {
    const { POST } = await import('@/app/api/analytics/track/route')
    const request = new Request('https://www.allfantasy.ai/api/analytics/track', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookies, 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1' },
      body: JSON.stringify({ event: ACQUISITION.PLAYER_PAGE_VIEWED, meta: { landing_path: PAGE, entry: 'referrer', referrer: 'https://www.bing.com' } }),
    })
    return (POST as unknown as (r: Request) => Promise<Response>)(request)
  }

  beforeEach(() => {
    mocks.create.mockReset()
    mocks.create.mockResolvedValue({})
  })

  it('is stored once per visitor per half hour, with the outside site', async () => {
    const res = await send(`${ANON_ID_COOKIE}=anon-1`)
    expect(mocks.create.mock.calls[0]![0].data).toMatchObject({
      event: 'acquisition.player_page_viewed',
      meta: { landing_path: PAGE, entry: 'referrer', referrer_host: 'bing.com' },
    })
    expect(res.headers.get('set-cookie')).toContain(`${PLAYER_PAGE_DEDUPE_COOKIE}=`)

    await send(`${ANON_ID_COOKIE}=anon-1; ${PLAYER_PAGE_DEDUPE_COOKIE}=2026-12-30T00:00:00Z`)
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })

  it('is not stored for a caller that never loaded a page', async () => {
    await send('')
    expect(mocks.create).not.toHaveBeenCalled()
  })
})

describe('what the browser sends', () => {
  const sent = vi.fn(async () => new Response('{}'))

  function arrive(referrer: string, loaded: string) {
    window.history.replaceState({}, '', PAGE)
    Object.defineProperty(document, 'referrer', { value: referrer, configurable: true })
    Object.defineProperty(performance, 'getEntriesByType', { value: () => [{ name: new URL(loaded, window.location.origin).href }], configurable: true })
  }
  async function metaSent(entry = true) {
    render(<LandingViewBeacon landingPath={PAGE} event={ACQUISITION.PLAYER_PAGE_VIEWED} entry={entry} />)
    await waitFor(() => expect(sent).toHaveBeenCalled())
    return JSON.parse(String((sent.mock.calls[0] as unknown as [string, RequestInit])[1].body)).meta
  }

  beforeEach(() => {
    sent.mockClear()
    vi.stubGlobal('fetch', sent)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('names the outside site by its address alone', async () => {
    arrive('https://www.google.com/search?q=private+words', PAGE)
    expect(await metaSent()).toEqual({ landing_path: PAGE, entry: 'referrer', referrer: 'https://www.google.com' })
  })

  it('says "direct" when there is no referrer', async () => {
    arrive('', PAGE)
    expect(await metaSent()).toEqual({ landing_path: PAGE, entry: 'direct' })
  })

  it('does not credit Google for a player opened from our own homepage', async () => {
    arrive('https://www.google.com/', '/')
    expect(await metaSent()).toEqual({ landing_path: PAGE, entry: 'inside' })
  })

  it('leaves every other page’s visit exactly as it was', async () => {
    arrive('https://www.google.com/', PAGE)
    expect(await metaSent(false)).toEqual({ landing_path: PAGE })
  })
})
