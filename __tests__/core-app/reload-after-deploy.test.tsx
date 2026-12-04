import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Every error surface reloads onto a new build, not just the streamed-screen boundary.
 *
 * 2026-12-04: Notifications crashed one minute after a deploy and a plain reload fixed it. Only
 * `CoreScreenErrorBoundary` asked deployGuard for the new build; the /core segment `error.tsx`,
 * `app/error.tsx` and `global-error.tsx` showed a panel instead. Each is rendered here with a
 * failure, and each must ask once.
 */

const h = vi.hoisted(() => ({
  reload: vi.fn(async (_opts: { canInterrupt: () => boolean }) => false),
  music: { yt: null as unknown, appleNow: null as unknown },
}))

vi.mock('@/lib/core-app/deployGuard', () => ({
  reloadOntoNewVersion: h.reload,
  isNewVersionReady: () => false,
}))
vi.mock('@/components/app-music/musicBus', () => ({ musicBus: { getSnapshot: () => h.music } }))
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }))
vi.mock('posthog-js', () => ({ default: { captureException: vi.fn() } }))
vi.mock('@/lib/observability/reportBoundaryError', () => ({ reportBoundaryError: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import AfCoreError from '@/app/core/(shell)/[[...screen]]/error'
import RootError from '@/app/error'
import GlobalError from '@/app/global-error'
import { canInterruptForReload } from '@/components/core-app/reloadAfterDeploy'
import { holdUnsavedWork } from '@/lib/core-app/unsavedWork'

const failure = () => Object.assign(new Error('Loading chunk 4821 failed.'), { name: 'ChunkLoadError' })

beforeEach(() => {
  h.reload.mockClear()
  h.music = { yt: null, appleNow: null }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('error surfaces reload onto a new build', () => {
  it('the /core segment boundary asks once', () => {
    render(<AfCoreError error={failure()} reset={() => {}} />)
    expect(h.reload).toHaveBeenCalledTimes(1)
  })

  it('the app boundary asks once', () => {
    render(<RootError error={failure()} reset={() => {}} />)
    expect(h.reload).toHaveBeenCalledTimes(1)
  })

  it('the global boundary asks once', () => {
    render(<GlobalError error={failure()} reset={() => {}} />)
    expect(h.reload).toHaveBeenCalledTimes(1)
  })

  it('the /core segment boundary does not reload for a redirect', () => {
    const redirect = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/login;307;' })
    render(<AfCoreError error={redirect} reset={() => {}} />)
    expect(h.reload).not.toHaveBeenCalled()
  })
})

describe('canInterruptForReload', () => {
  it('allows a reload when nothing would be lost', () => {
    expect(canInterruptForReload()).toBe(true)
  })

  it('refuses while music is loaded', () => {
    h.music = { yt: { id: 'x' }, appleNow: null }
    expect(canInterruptForReload()).toBe(false)
  })

  it('refuses while a form holds unsaved work', () => {
    const release = holdUnsavedWork()
    try {
      expect(canInterruptForReload()).toBe(false)
    } finally {
      release()
    }
    expect(canInterruptForReload()).toBe(true)
  })
})
