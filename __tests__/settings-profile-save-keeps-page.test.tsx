// @vitest-environment jsdom
/**
 * A successful save keeps the Settings page on screen and reports success.
 *
 * ⚠ THIS USES THE REAL next-auth SessionProvider, AND THAT IS THE WHOLE TEST. The other suites for
 * this hook mock `useSession` with an `update` that does nothing, and none of them could see what a
 * real save did: next-auth 4's `update()` flips its status to "loading" for the length of its two
 * requests while still holding the session. The hook read that status as "viewer unknown", hid the
 * profile, and SettingsApp swapped the whole page for its full-screen loader. When the status came
 * back the save found a "different" viewer and answered `false` — so the section never showed
 * "Saved", and Preferences skipped applying the theme and language it had just stored.
 *
 * ⚠ THE DELAY IN THE FETCH STUB IS LOAD-BEARING. Answered inside one microtask, React batches
 * next-auth's setLoading(true)/setLoading(false) into a single render and the "loading" status is
 * never committed — the bug hides, and so would a regression. No real request resolves that fast.
 */
import React, { useEffect, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SessionProvider } from 'next-auth/react'

vi.mock('@/lib/state-consistency/state-events', () => ({ dispatchStateRefreshEvent: vi.fn() }))

import { __resetSharedProfileLoadForTests, useSettingsProfile } from '@/hooks/useSettingsProfile'
import { dispatchStateRefreshEvent } from '@/lib/state-consistency/state-events'

const screens: string[] = []
const saveResults: boolean[] = []
const mounts = { section: 0 }

/** The shape of a settings section: a draft, a Save, and a "Saved" only when the save says so. */
function Section({ name, onSave }: { name: string; onSave: (p: { displayName: string }) => Promise<boolean> }) {
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    mounts.section += 1
  }, [])
  return (
    <div>
      <span data-testid="name">{name}</span>
      <button
        type="button"
        onClick={async () => {
          const ok = await onSave({ displayName: 'New Name' })
          saveResults.push(ok)
          if (ok) setSaved(true)
        }}
      >
        save
      </button>
      {saved ? <span data-testid="saved">Saved</span> : null}
    </div>
  )
}

/** SettingsApp's own rule: no profile while loading is the full-screen loader. */
function Page() {
  const { profile, loading, updateProfile } = useSettingsProfile()
  const now = loading && !profile ? 'LOADER' : !profile ? 'ERROR' : 'PAGE'
  if (screens[screens.length - 1] !== now) screens.push(now)
  if (!profile) return <div data-testid={loading ? 'loader' : 'error'} />
  return <Section name={profile.displayName ?? ''} onSave={updateProfile} />
}

const SESSION = { user: { id: 'u1', name: 'x' }, expires: new Date(Date.now() + 86_400_000).toISOString() }

function stubServer() {
  const state = { displayName: 'Old Name', puts: 0, sessionPosts: 0 }
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      await new Promise((resolve) => setTimeout(resolve, 15))
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/api/auth/csrf')) return json({ csrfToken: 'csrf' })
      if (url.includes('/api/auth/session')) {
        if (method === 'POST') state.sessionPosts += 1
        return json(SESSION)
      }
      if (url.includes('/api/auth/_log')) return json({})
      if (url.includes('/api/user/settings')) return json({ profile: { userId: 'u1', displayName: state.displayName } })
      if (url.includes('/api/user/profile')) {
        if (method === 'PUT') {
          state.puts += 1
          state.displayName = JSON.parse(String(init?.body)).displayName
          return json({ ok: true })
        }
        return json({ userId: 'u1', displayName: state.displayName })
      }
      throw new Error(`unexpected fetch ${method} ${url}`)
    }),
  )
  return state
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  __resetSharedProfileLoadForTests()
  screens.length = 0
  saveResults.length = 0
  mounts.section = 0
  vi.mocked(dispatchStateRefreshEvent).mockClear()
})

describe('useSettingsProfile › a successful save, with the real next-auth session', () => {
  it('keeps the page, resolves true, and refreshes the session once', async () => {
    const server = stubServer()
    render(
      <SessionProvider session={SESSION as never} refetchOnWindowFocus={false}>
        <Page />
      </SessionProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('name').textContent).toBe('Old Name'))
    // The name is on screen before React runs the effect that counts the mount. Read too early, on a busy
    // machine, the count was 0 and this first mount looked like the save's (CI, 2026-12-24).
    await waitFor(() => expect(mounts.section).toBe(1))
    const mountsBefore = mounts.section
    screens.length = 0
    screens.push('PAGE')

    await act(async () => {
      fireEvent.click(screen.getByText('save'))
    })
    await waitFor(() => expect(saveResults).toHaveLength(1), { timeout: 5000 })

    // The save reached the server, and the session really was refreshed — so "loading" did happen.
    expect(server.puts).toBe(1)
    expect(server.sessionPosts).toBe(1)

    expect(saveResults[0]).toBe(true)
    expect(screens).toEqual(['PAGE'])
    expect(mounts.section - mountsBefore).toBe(0)
    expect(screen.getByTestId('saved')).toBeTruthy()
    expect(screen.getByTestId('name').textContent).toBe('New Name')
    expect(dispatchStateRefreshEvent).toHaveBeenCalledTimes(1)
  })
})
