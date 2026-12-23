// @vitest-environment jsdom
/**
 * `useSettingsProfile` loads once for the page, not once per component.
 *
 * `useUserTimezone` puts this hook in 38 components, several drawn once per row. Find a League drew a
 * card per league and every card fetched /api/user/settings (401 for a visitor) and then
 * /api/user/profile, again on every filter change. The nightly Playwright trace of that page showed 48
 * such requests inside 1.5 s of load, with the English dictionary chunk queued behind them and never
 * served, so the cards' own wording stayed empty.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'

type FakeSession = { data: { user: { id: string } } | null; status: string; update: () => void }
const session = vi.hoisted(() => ({
  value: { data: null, status: 'unauthenticated', update: () => undefined } as FakeSession,
}))
vi.mock('next-auth/react', () => ({ useSession: () => session.value }))
vi.mock('@/lib/state-consistency/state-events', () => ({ dispatchStateRefreshEvent: vi.fn() }))

import { __resetSharedProfileLoadForTests, useSettingsProfile } from '@/hooks/useSettingsProfile'

const profileOf = (userId: string) => ({ userId, username: userId, displayName: userId, timezone: 'America/Chicago' })
type Step = { status: number; body?: unknown } | 'network'

/** Each URL answers with its queued steps in order; the last step repeats. Returns the call counts. */
function scripted(script: Record<string, Step[]>): Record<string, number> {
  const calls: Record<string, number> = Object.fromEntries(Object.keys(script).map((k) => [k, 0]))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const key = Object.keys(script).find((k) => url.includes(k))!
      const i = calls[key]!
      calls[key] = i + 1
      const step = script[key]![Math.min(i, script[key]!.length - 1)]!
      if (step === 'network') throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify(step.body ?? {}), { status: step.status })
    }),
  )
  return calls
}

const SETTINGS = '/api/user/settings'
const PROFILE = '/api/user/profile'
/** What the two routes really answer a visitor: a 401, then a 200 with no user. */
const VISITOR = { [SETTINGS]: [{ status: 401, body: { error: 'Unauthorized' } }], [PROFILE]: [{ status: 200, body: {} }] }

function signIn(userId: string | null) {
  session.value = userId
    ? { data: { user: { id: userId } }, status: 'authenticated', update: () => undefined }
    : { data: null, status: 'unauthenticated', update: () => undefined }
}

function Card({ id }: { id: number }) {
  const { profile, loading, sessionExpired } = useSettingsProfile()
  const text = loading ? 'loading' : profile ? `profile:${profile.userId}` : sessionExpired ? 'signed-out' : 'error'
  return <p data-testid={`card-${id}`}>{text}</p>
}

function Cards({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, id) => (
        <Card key={id} id={id} />
      ))}
    </>
  )
}

const settled = (count: number, text: string) =>
  waitFor(() => {
    for (let id = 0; id < count; id++) expect(screen.getByTestId(`card-${id}`).textContent).toBe(text)
  })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  __resetSharedProfileLoadForTests()
  signIn(null)
})

describe('useSettingsProfile shares one load across the page', () => {
  it('twelve cards on a visitor\'s page make one pair of requests, not twelve', async () => {
    const calls = scripted(VISITOR)
    render(<Cards count={12} />)
    await settled(12, 'signed-out')
    expect(calls[SETTINGS]).toBe(1)
    expect(calls[PROFILE]).toBe(1)
  })

  it('cards that mount after a filter change reuse the answer', async () => {
    const calls = scripted(VISITOR)
    const { rerender } = render(<Cards count={3} />)
    await settled(3, 'signed-out')
    rerender(<Cards count={9} />)
    await settled(9, 'signed-out')
    expect(calls[SETTINGS]).toBe(1)
    expect(calls[PROFILE]).toBe(1)
  })

  it('a signed-in page asks once and every card gets the profile', async () => {
    signIn('u1')
    const calls = scripted({ [SETTINGS]: [{ status: 200, body: { profile: profileOf('u1') } }], [PROFILE]: [{ status: 200, body: {} }] })
    render(<Cards count={6} />)
    await settled(6, 'profile:u1')
    expect(calls[SETTINGS]).toBe(1)
    expect(calls[PROFILE]).toBe(0)
  })

  it('an explicit fetchProfile always asks the server again', async () => {
    signIn('u1')
    const calls = scripted({ [SETTINGS]: [{ status: 200, body: { profile: profileOf('u1') } }], [PROFILE]: [{ status: 200, body: {} }] })
    const { result } = renderHook(() => useSettingsProfile())
    await waitFor(() => expect(result.current.profile?.userId).toBe('u1'))
    await act(async () => {
      await result.current.fetchProfile()
    })
    expect(calls[SETTINGS]).toBe(2)
  })

  it('a card that mounts more than ten seconds later asks again', async () => {
    const calls = scripted(VISITOR)
    let now = 5_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const first = render(<Cards count={2} />)
    await settled(2, 'signed-out')
    first.unmount()

    now += 9_000
    const second = render(<Cards count={2} />)
    await settled(2, 'signed-out')
    expect(calls[SETTINGS]).toBe(1)
    second.unmount()

    now += 2_000
    render(<Cards count={2} />)
    await settled(2, 'signed-out')
    expect(calls[SETTINGS]).toBe(2)
  })

  it('a load that reached nobody is not reused: the next mount tries again', async () => {
    const calls = scripted({
      [SETTINGS]: ['network', { status: 401 }],
      [PROFILE]: ['network', { status: 200, body: {} }],
    })
    const first = render(<Cards count={2} />)
    await settled(2, 'error')
    expect(calls[SETTINGS]).toBe(1)
    first.unmount()

    render(<Cards count={2} />)
    await settled(2, 'signed-out')
    expect(calls[SETTINGS]).toBe(2)
  })

  it('a viewer the session says is signed out is never handed a profile loaded moments earlier', async () => {
    signIn('u1')
    const calls = scripted({
      [SETTINGS]: [{ status: 200, body: { profile: profileOf('u1') } }, { status: 401 }],
      [PROFILE]: [{ status: 200, body: {} }],
    })
    const first = render(<Cards count={2} />)
    await settled(2, 'profile:u1')
    first.unmount()

    signIn(null)
    render(<Cards count={2} />)
    await settled(2, 'signed-out')
    expect(calls[SETTINGS]).toBe(2)
  })

  it('a different signed-in user is not handed the previous user\'s profile', async () => {
    signIn('u1')
    const calls = scripted({
      [SETTINGS]: [{ status: 200, body: { profile: profileOf('u1') } }, { status: 200, body: { profile: profileOf('u2') } }],
      [PROFILE]: [{ status: 200, body: {} }],
    })
    const first = render(<Cards count={2} />)
    await settled(2, 'profile:u1')
    first.unmount()

    signIn('u2')
    render(<Cards count={2} />)
    await settled(2, 'profile:u2')
    expect(calls[SETTINGS]).toBe(2)
  })
})

describe('profile ownership during session changes', () => {
  for (const next of ['u2', null]) {
    const target = next ?? 'signed-out'
    const expected = next ? 'profile:u2' : 'signed-out'
    const nextSteps: Record<string, Step[]> = next ? { [SETTINGS]: [{ status: 200, body: { profile: profileOf(next) } }] } : VISITOR

    for (const remount of [true, false]) {
      it(`isolates a pending request on ${remount ? 'remount' : 'rerender'} to ${target}`, async () => {
        signIn('u1')
        let release!: () => void
        const pending = new Promise<Response>((resolve) => {
          release = () => resolve(new Response(JSON.stringify({ profile: profileOf('u1') })))
        })
        const first = vi.fn(() => pending)
        vi.stubGlobal('fetch', first)
        const cards = render(<Cards count={2} />)
        expect(first).toHaveBeenCalledTimes(1)
        if (remount) cards.unmount()

        signIn(next)
        const calls = scripted(nextSteps)
        if (remount) render(<Cards count={2} />)
        else cards.rerender(<Cards count={2} />)
        await act(async () => { release() })
        await settled(2, expected)
        expect(calls[SETTINGS]).toBe(1)
        expect(calls[PROFILE] ?? 0).toBe(next ? 0 : 1)
      })
    }

    it(`masks a settled profile on the first mounted render after switching to ${target}`, async () => {
      signIn('u1')
      scripted({ [SETTINGS]: [{ status: 200, body: { profile: profileOf('u1') } }] })
      const seen: Array<string | null> = []
      const { result, rerender } = renderHook(() => {
        const state = useSettingsProfile()
        seen.push(state.profile?.userId ?? null)
        return state
      })
      await waitFor(() => expect(result.current.profile?.userId).toBe('u1'))
      const refresh = result.current.fetchProfile
      signIn(next)
      const calls = scripted(nextSteps)
      seen.length = 0
      rerender()
      expect(seen[0]).toBeNull()
      await waitFor(() => expect(result.current.loading).toBe(false))
      await act(async () => { await refresh() })
      expect(seen).not.toContain('u1')
      expect(result.current.profile?.userId ?? null).toBe(next)
      expect(result.current.sessionExpired).toBe(!next)
      expect(calls[SETTINGS]).toBe(1)
    })
  }

  it('waits for session resolution and rejects a response for a different user', async () => {
    session.value = { ...session.value, status: 'loading' }
    const calls = scripted({ [SETTINGS]: [{ status: 200, body: { profile: profileOf('u1') } }] })
    const { result, rerender } = renderHook(() => useSettingsProfile())
    expect(calls[SETTINGS]).toBe(0)
    signIn('u2')
    rerender()
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(calls[SETTINGS]).toBe(1)
    expect(result.current.profile).toBeNull()
    expect(result.current.sessionExpired).toBe(true)
  })
})
