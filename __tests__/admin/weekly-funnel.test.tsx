/**
 * /admin/growth/funnel (2026-12-24): eight weeks of the path from a first visit to a paying commissioner,
 * by source, app or web, and commissioner or player.
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildWeeklyFunnel, sourceGroup,
  type AccountRow, type StoredTouch, type WeeklyFunnelFilter, type WeeklyFunnelInput,
} from '@/lib/admin-dashboard/weeklyFunnel'

vi.mock('server-only', () => ({}))

const NOW = new Date('2026-12-24T15:00:00Z')
const day = (d: string) => new Date(`${d}T15:00:00Z`)
const WEEKS = ['2026-12-07', '2026-12-14', '2026-12-21']
const weekOf = (at: Date) => {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

const touch = (over: Partial<StoredTouch>): StoredTouch => ({
  source: null, medium: null, campaign: null, referralCode: null, referrerHost: null, at: '2026-12-08T00:00:00Z', ...over,
})
const REDDIT_AD = touch({ source: 'reddit', medium: 'cpc' })
const account = (id: string, over: Partial<AccountRow> = {}): AccountRow => ({
  id, createdAt: day('2026-12-15'), firstImportAt: null, returnedAt: null, subscribedAt: null, role: null, ...over,
})
const visit = (sessionId: string, at: string, userId: string | null = null) => ({ step: 'landing' as const, sessionId, userId, at: day(at) })

function funnel(over: Partial<WeeklyFunnelInput>, filter?: WeeklyFunnelFilter) {
  return buildWeeklyFunnel(
    {
      rows: [], accounts: [], links: [], touches: [], platforms: [], internalUserIds: new Set(), weeks: WEEKS, weekOf,
      recordedSince: { landing: day('2026-07-24') }, now: NOW, ...over,
    },
    filter,
  )
}
const step = (f: ReturnType<typeof funnel>, key: string) => f.steps.find((s) => s.key === key)!
const source = (f: ReturnType<typeof funnel>, key: string) => f.sources.find((s) => s.key === key)?.counts

describe('a report shared with a league', () => {
  it('counts the open, and keeps "Shared report" as the source through sign-up, whatever chat it was in', () => {
    const f = funnel({
      rows: [visit('s1', '2026-12-16'), { step: 'opened', sessionId: 's1', userId: null, at: day('2026-12-16') }],
      touches: [{ sessionId: 's1', userId: null, touch: touch({ source: 'league_share', referrerHost: 'discord.com' }) }],
      links: [{ sessionId: 's1', userId: 'pat' }],
      accounts: [account('pat', { createdAt: day('2026-12-16') })],
      recordedSince: { landing: day('2026-07-24'), opened: day('2026-12-08') },
    })
    expect(step(f, 'opened')).toMatchObject({ label: 'Opened a shared report', total: 1 })
    expect(f.sources.map((s) => s.label)).toEqual(['Shared report'])
    expect(source(f, 'league_share')).toMatchObject({ landing: 1, opened: 1, signup: 1 })
  })
})

describe('counting people', () => {
  it('counts a person once per step, in the week they first took it', () => {
    const f = funnel({ rows: [visit('s1', '2026-12-08'), visit('s1', '2026-12-22'), visit('s2', '2026-12-16')] })
    expect(step(f, 'landing')).toMatchObject({ total: 2, weeks: [1, 1, 0] })
  })

  it('joins a visit to the account it became, and keeps its source to the payment', () => {
    // Payments and imports carry no source of their own: it comes from the visit's browser.
    const f = funnel({
      rows: [visit('s1', '2026-12-08')],
      touches: [{ sessionId: 's1', userId: null, touch: REDDIT_AD }],
      links: [{ sessionId: 's1', userId: 'pat' }],
      accounts: [account('pat', { firstImportAt: day('2026-12-16'), subscribedAt: day('2026-12-22'), role: 'commissioner' })],
    })
    expect(f.sources).toHaveLength(1)
    expect(source(f, 'reddit_ads')).toMatchObject({ landing: 1, signup: 1, import: 1, returned: 0, subscribed: 1 })
  })

  it('uses the first real source on file, not the sign-in page that came first', () => {
    const f = funnel({
      accounts: [account('pat')],
      touches: [
        { sessionId: null, userId: 'pat', touch: touch({ referrerHost: 'accounts.google.com', at: '2026-12-01T00:00:00Z' }) },
        { sessionId: null, userId: 'pat', touch: touch({ source: 'youtube', medium: 'cpc', at: '2026-12-09T00:00:00Z' }) },
        { sessionId: null, userId: 'pat', touch: REDDIT_AD },
      ],
    })
    expect(source(f, 'reddit_ads')?.signup).toBe(1)
  })

  it('a visit by someone who already has an account is not a new visitor', () => {
    const f = funnel({ rows: [visit('s1', '2026-12-22')], links: [{ sessionId: 's1', userId: 'pat' }], accounts: [account('pat')] })
    expect(step(f, 'landing').total).toBe(0)
    expect(step(f, 'signup').total).toBe(1)
  })

  it('leaves out our own accounts, and the browsers they use', () => {
    const f = funnel({
      rows: [visit('s1', '2026-12-08'), visit('s2', '2026-12-08')],
      links: [{ sessionId: 's1', userId: 'pat' }, { sessionId: 's1', userId: 'owner' }],
      accounts: [account('owner', { firstImportAt: day('2026-12-16'), returnedAt: day('2026-12-23'), role: 'commissioner' })],
      internalUserIds: new Set(['owner']),
    })
    expect(step(f, 'landing').total).toBe(1)
    expect(step(f, 'signup').total).toBe(0)
    expect(f.goal).toEqual({ cameBack: 0, stillHaveTime: 0 })
  })

  it('🛑 a step that was not recorded is a dash, never a zero', () => {
    const f = funnel({ recordedSince: { landing: day('2026-07-24'), username: day('2026-12-16') } })
    expect(step(f, 'username')).toMatchObject({ total: 0, weeks: [null, 0, 0] })
    expect(step(f, 'report')).toMatchObject({ total: null, weeks: [null, null, null] })
  })
})

describe('the choices', () => {
  const accounts = [
    account('commish', { firstImportAt: day('2026-12-15'), role: 'commissioner' }),
    account('player', { firstImportAt: day('2026-12-15'), role: 'player' }),
    account('new'),
  ]

  it('commissioners and players: visits cannot be split, so they show a dash', () => {
    const f = funnel({ accounts, rows: [visit('s1', '2026-12-08')] }, { role: 'commissioner' })
    expect(step(f, 'landing').total).toBeNull()
    expect(step(f, 'signup').total).toBe(1)
    expect(step(funnel({ accounts }), 'signup').total).toBe(3)
  })

  it('app or web is where they started, and an app install shows its store', () => {
    const input = {
      accounts,
      platforms: [
        { sessionId: null, userId: 'commish', platform: 'ios_app' as const, at: day('2026-12-15') },
        // Web first; the app days later does not move them.
        { sessionId: null, userId: 'player', platform: 'web' as const, at: day('2026-12-10') },
        { sessionId: null, userId: 'player', platform: 'ios_app' as const, at: day('2026-12-20') },
        // The Android app looks like a browser until its daily ping, seconds later.
        { sessionId: null, userId: 'new', platform: 'web' as const, at: day('2026-12-15') },
        { sessionId: null, userId: 'new', platform: 'android_app' as const, at: new Date(day('2026-12-15').getTime() + 4_000) },
      ],
    }
    const signups = (platform: WeeklyFunnelFilter['platform']) => step(funnel(input, { platform }), 'signup').total
    expect([signups('ios_app'), signups('android_app'), signups('web')]).toEqual([1, 1, 1])
    expect(funnel(input).sources.map((s) => s.label).sort()).toEqual(['App Store', 'Direct or unknown', 'Google Play'])
  })

  it('one source narrows the weeks but still lists every source', () => {
    const f = funnel(
      { rows: [visit('s1', '2026-12-08'), visit('s2', '2026-12-08')], touches: [{ sessionId: 's1', userId: null, touch: REDDIT_AD }] },
      { source: 'reddit_ads' },
    )
    expect(step(f, 'landing').total).toBe(1)
    expect(f.sources.map((s) => s.key).sort()).toEqual(['direct', 'reddit_ads'])
  })
})

describe('the goal', () => {
  it('counts commissioners who came back in the last 30 days, and who still can', () => {
    const f = funnel({
      accounts: [
        account('back', { firstImportAt: day('2026-12-10'), returnedAt: day('2026-12-18'), role: 'commissioner' }),
        account('long-ago', { firstImportAt: day('2026-11-01'), returnedAt: day('2026-11-09'), role: 'commissioner' }),
        account('player', { firstImportAt: day('2026-12-10'), returnedAt: day('2026-12-18'), role: 'player' }),
        account('has-time', { firstImportAt: day('2026-12-15'), role: 'commissioner' }),
        account('too-late', { firstImportAt: day('2026-12-01'), role: 'commissioner' }),
      ],
    })
    expect(f.goal).toEqual({ cameBack: 1, stillHaveTime: 1 })
  })
})

describe('naming a source', () => {
  it.each([
    [touch({ source: 'youtube', medium: 'cpc', referrerHost: 'youtube.com' }), 'YouTube ads'],
    [touch({ referrerHost: 'com.reddit.frontpage' }), 'Reddit'],
    [touch({ referrerHost: 'google.com' }), 'Search'],
    [touch({ referrerHost: 'com.google.android.googlequicksearchbox' }), 'Search'],
    [touch({ referralCode: 'PAT20' }), 'Referral link'],
    [touch({ referrerHost: 'thestar.com' }), 'Other sites'],
    [touch({ referrerHost: 'accounts.youtube.com' }), 'Direct or unknown'],
    [touch({ referrerHost: 'ai.allfantasy.app' }), 'Direct or unknown'],
    [null, 'Direct or unknown'],
  ])('%o → %s', (t, label) => {
    expect(sourceGroup(t).label).toBe(label)
  })
})

describe('the page', () => {
  const state = vi.hoisted(() => ({ gate: 'ok', report: vi.fn() }))
  beforeEach(() => {
    vi.resetModules()
    state.gate = 'ok'
    state.report.mockReset().mockImplementation(async (filter: WeeklyFunnelFilter) => ({
      ...funnel(
        {
          rows: [visit('s1', '2026-12-08'), visit('s2', '2026-12-22')],
          touches: [{ sessionId: 's1', userId: null, touch: REDDIT_AD }],
          accounts: [account('back', { firstImportAt: day('2026-12-10'), returnedAt: day('2026-12-18'), role: 'commissioner' })],
        },
        filter,
      ),
      weekKeys: WEEKS,
      truncated: false,
    }))
    vi.doMock('next/navigation', () => ({ redirect: vi.fn((u: string) => { throw new Error(`redirect ${u}`) }) }))
    vi.doMock('@/lib/adminAuth', () => ({ getAdminAccessState: async () => ({ status: state.gate }) }))
    vi.doMock('@/lib/admin-dashboard/WeeklyFunnelService', () => ({ FUNNEL_WEEKS: 8, getWeeklyFunnelReport: state.report }))
  })
  afterEach(() => cleanup())

  async function open(query: Record<string, string> = {}) {
    const { default: Page } = await import('@/app/admin/growth/funnel/page')
    render(await Page({ searchParams: Promise.resolve(query) }))
  }

  it('shows the goal, the newest week first, and dashes where nothing was recorded', async () => {
    await open()
    expect(screen.getByTestId('funnel-goal').textContent).toContain('1 of 25')
    const table = within(screen.getByTestId('funnel-by-week'))
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Step', '8 weeks', 'This week', 'Dec 14', 'Dec 7'])
    const cells = (name: string) => [...table.getByRole('rowheader', { name }).closest('tr')!.querySelectorAll('td')].map((c) => c.textContent)
    expect(cells('Visited')).toEqual(['2', '1', '0', '1'])
    expect(cells('Saw a report')).toEqual(['—', '—', '—', '—'])
    // By source, a step that was never recorded gets no column.
    expect(within(screen.getByTestId('funnel-by-source')).getAllByRole('columnheader').map((h) => h.textContent))
      .toEqual(['Source', 'Visited', 'Signed up', 'Imported', 'Came back', 'Subscribed'])
  })

  it('passes the choices on, keeps them in every link, and ignores ones it does not know', async () => {
    await open({ on: 'web', who: 'commissioner', from: 'reddit_ads' })
    expect(state.report).toHaveBeenCalledWith({ platform: 'web', role: 'commissioner', source: 'reddit_ads' })
    expect(screen.getByRole('link', { name: 'iPhone app' }).getAttribute('href')).toBe('/admin/growth/funnel?on=ios_app&who=commissioner&from=reddit_ads')
    expect(screen.getByRole('link', { name: 'Commissioners' }).getAttribute('aria-current')).toBe('true')
    cleanup()
    await open({ on: 'fridge', who: 'nobody' })
    expect(state.report).toHaveBeenLastCalledWith({ platform: null, role: null, source: null })
  })

  it('🛑 a failed read says so and offers a retry, with no numbers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    state.report.mockRejectedValue(new Error('connection reset at 10.0.0.4'))
    await open()
    expect(screen.getByRole('alert').textContent).toContain('Could not read the numbers')
    expect(document.body.textContent).not.toContain('10.0.0.4')
    expect(screen.getByRole('link', { name: 'Try again' })).toBeTruthy()
    expect(screen.queryByTestId('funnel-goal')).toBeNull()
  })

  it('🛑 refuses anyone who is not an admin, and reads nothing for them', async () => {
    state.gate = 'forbidden'
    await open()
    expect(screen.getByText(/Forbidden/)).toBeTruthy()
    state.gate = 'unauthenticated'
    await expect(open()).rejects.toThrow('redirect /admin-login?next=/admin/growth/funnel')
    expect(state.report).not.toHaveBeenCalled()
  })
})
