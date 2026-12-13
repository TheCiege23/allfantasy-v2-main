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
import { __resetChunkRecoveryForTests, isUpdateBannerVisible } from '@/lib/core-app/chunkLoadRecovery'
import { fireEvent, screen } from '@testing-library/react'

/** A render failure that is NOT a missing chunk: reload only if the marker shows a new build. */
const failure = () => new Error('Cannot read properties of undefined')
/** A missing chunk from a previous build (the 2026-12-12 reopen crash). */
const chunkFailure = () => Object.assign(new Error('Loading chunk 4821 failed.'), { name: 'ChunkLoadError' })

const locationReload = vi.fn()

beforeEach(() => {
  h.reload.mockClear()
  h.music = { yt: null, appleNow: null }
  locationReload.mockClear()
  window.sessionStorage.clear()
  __resetChunkRecoveryForTests()
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload: locationReload } })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('error surfaces reload onto a new build', () => {
  it('keeps a blurred draft intact until the field is reset', () => {
    render(<textarea aria-label="Draft" defaultValue="original" />)
    const draft = screen.getByLabelText('Draft')
    fireEvent.change(draft, { target: { value: 'unsaved change' } })
    fireEvent.blur(draft)
    expect(canInterruptForReload()).toBe(false)
    fireEvent.change(draft, { target: { value: 'original' } })
    expect(canInterruptForReload()).toBe(true)
  })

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

describe('a missing chunk reloads at once, without asking the version marker', () => {
  it.each([
    ['the /core segment boundary', () => render(<AfCoreError error={chunkFailure()} reset={() => {}} />)],
    ['the app boundary', () => render(<RootError error={chunkFailure()} reset={() => {}} />)],
    ['the global boundary', () => render(<GlobalError error={chunkFailure()} reset={() => {}} />)],
  ])('%s reloads once', (_name, draw) => {
    draw()
    expect(locationReload).toHaveBeenCalledTimes(1)
    expect(h.reload).not.toHaveBeenCalled()
  })

  it('with music loaded it shows the update banner instead of reloading', () => {
    h.music = { yt: { id: 'x' }, appleNow: null }
    render(<RootError error={chunkFailure()} reset={() => {}} />)
    expect(locationReload).not.toHaveBeenCalled()
    expect(isUpdateBannerVisible()).toBe(true)
  })

  it('does not loop: a second chunk failure within the cooldown shows the banner', () => {
    render(<RootError error={chunkFailure()} reset={() => {}} />)
    render(<RootError error={chunkFailure()} reset={() => {}} />)
    expect(locationReload).toHaveBeenCalledTimes(1)
    expect(isUpdateBannerVisible()).toBe(true)
  })
})

describe('the panels lead with Reload', () => {
  it.each([
    ['app', () => render(<RootError error={failure()} reset={() => {}} />)],
    ['global', () => render(<GlobalError error={failure()} reset={() => {}} />)],
    ['/core', () => render(<AfCoreError error={failure()} reset={() => {}} />)],
  ])('the %s panel: first button is Reload and it does a full reload', (_name, draw) => {
    const { container } = draw()
    const first = container.querySelector('button, a')
    expect(first?.textContent?.trim()).toBe('Reload')
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(locationReload).toHaveBeenCalledTimes(1)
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

  it('refuses while the focused field holds typed text', () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.value = 'half a trade note'
    input.focus()
    try {
      expect(canInterruptForReload()).toBe(false)
    } finally {
      input.remove()
    }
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
