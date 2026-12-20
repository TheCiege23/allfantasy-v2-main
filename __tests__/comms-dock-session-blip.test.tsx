import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

/*
 * Owner report 2026-09-25: "the whole page resets when I try to type sometimes". next-auth re-checks
 * the session whenever the tab becomes visible again, and any failed check reports `null` until the
 * next one. The drawer was keyed on the live user id, so a blip rebuilt it: tab back to Chimmy,
 * league scope cleared, the half-typed message gone. Reproduced in Chromium first; this pins it.
 */

const auth = vi.hoisted(() => {
  type S = { user: { id: string } } | null
  let session: S = { user: { id: 'me' } }
  const subs = new Set<() => void>()
  return {
    get: () => session,
    set: (s: S) => {
      session = s
      subs.forEach((f) => f())
    },
    subscribe: (f: () => void) => {
      subs.add(f)
      return () => subs.delete(f)
    },
  }
})

vi.mock('next-auth/react', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useSession: () => {
      const data = useSyncExternalStore(auth.subscribe, auth.get)
      return { data, status: data ? 'authenticated' : 'unauthenticated' }
    },
  }
})
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/core/my-team',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/lib/tokens/client-confirm', () => ({ confirmTokenSpend: vi.fn(), previewTokenSpend: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

import CommsDock from '@/components/core-app/comms/CommsDock'
import CommsDrawer from '@/components/core-app/comms/CommsDrawer'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { writeCommsUi } from '@/components/core-app/comms/commsUiMemory'

const leagues = [
  { id: 'L1', name: 'KBFL', platform: 'sleeper', isCommissioner: true, teamCount: 12, platformLeagueId: '1' },
  { id: 'L2', name: 'AFC Dreaming!', platform: 'sleeper', isCommissioner: false, teamCount: 10, platformLeagueId: '2' },
]

function json(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as Response
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }))
  auth.set({ user: { id: 'me' } })
  vi.stubGlobal('fetch', vi.fn(async () => json({ messages: [], threads: [], turns: [] })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function openDockInLeague(leagueId: string) {
  render(
    <CommsDock
      leagues={leagues as never}
      pageLeagueId={null}
      chimmyTokenCost={10}
      chimmyPlanAllowance={null}
      homeSignals={null}
      pageSurface={null}
      dockable={false}
      supportEmail=""
      unread={0}
      mentions={0}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /Open communications/ }))
  fireEvent.click(await screen.findByRole('tab', { name: /League/ }))
  fireEvent.change(screen.getByRole('combobox', { name: 'League scope' }), { target: { value: leagueId } })
}

const activeTab = () => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent
const scope = () => (screen.getByRole('combobox', { name: 'League scope' }) as HTMLSelectElement).value
const composer = () => document.querySelector('.af-cm textarea') as HTMLTextAreaElement

describe('the chat drawer through a session re-check blip', () => {
  it('🛑 keeps the tab, the league and what you typed when next-auth briefly reports nobody', async () => {
    await openDockInLeague('L2')
    fireEvent.change(composer(), { target: { value: 'hello league' } })
    expect(activeTab()).toMatch(/League/)

    act(() => auth.set(null)) // the re-check failed
    act(() => auth.set({ user: { id: 'me' } })) // and recovered

    expect(activeTab()).toMatch(/League/)
    expect(scope()).toBe('L2')
    expect(composer().value).toBe('hello league')
  })

  it('still starts fresh when a DIFFERENT person signs in — one account never sees another\'s chat', async () => {
    await openDockInLeague('L2')
    fireEvent.change(composer(), { target: { value: 'private to me' } })

    act(() => auth.set({ user: { id: 'someone-else' } }))

    expect(document.querySelector('.af-cm textarea')?.textContent ?? '').not.toContain('private to me')
    expect((document.querySelector('.af-cm textarea') as HTMLTextAreaElement | null)?.value ?? '').not.toBe('private to me')
  })
})

/*
 * "The chat bubble closes … and doesn't come back": Next keys the /core page segment on its screen
 * param, so every screen change mounts a new shell and CommsDock with it (see commsUiMemory.ts).
 * Unmount + render is that navigation.
 */
function renderDock(pageLeagueId: string | null = null, dockable = false) {
  return render(
    <CommsDock
      leagues={leagues as never}
      pageLeagueId={pageLeagueId}
      chimmyTokenCost={10}
      chimmyPlanAllowance={null}
      homeSignals={null}
      pageSurface={null}
      dockable={dockable}
      supportEmail=""
      unread={0}
      mentions={0}
    />,
  )
}

describe('chat launcher focus', () => {
  beforeEach(() => {
    // jsdom has no layout. The overlay checks visible rectangles before restoring focus.
    vi.spyOn(HTMLButtonElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLButtonElement) {
      return (this.isConnected ? [new DOMRect(0, 0, 44, 44)] : []) as unknown as DOMRectList
    })
  })
  afterEach(() => { vi.restoreAllMocks() })

  it.each(['Escape', 'Close', 'docked Close'])('returns focus to the replacement launcher after %s', async (action) => {
    const docked = action === 'docked Close'
    if (docked) {
      const media = window.matchMedia('(min-width: 1200px)')
      vi.stubGlobal('matchMedia', (query: string) => ({ ...media, matches: query === media.media }))
    }
    renderDock(null, docked)
    const launcher = screen.getByRole('button', { name: /Open communications/ })
    expect(launcher).not.toHaveFocus()
    launcher.focus()
    fireEvent.click(launcher)
    const panel = await screen.findByRole(docked ? 'complementary' : 'dialog')
    expect(launcher).not.toBeInTheDocument()
    expect(document.querySelector('.af-cm-launch')).toBeNull()
    const close = screen.getByRole('button', { name: 'Close' })
    close.focus()
    if (action === 'Escape') fireEvent.keyDown(close, { key: 'Escape' })
    else fireEvent.click(close)
    expect(panel).not.toBeInTheDocument()
    const replacement = screen.getByRole('button', { name: /Open communications/ })
    expect(replacement).not.toBe(launcher)
    expect(replacement).toHaveFocus()
  })

  it('keeps the original opener when another control opens the overlay', async () => {
    render(<button>Ask from Home</button>)
    renderDock()
    const opener = screen.getByRole('button', { name: 'Ask from Home' })
    opener.focus()
    act(() => { window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'league' } })) })
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(opener).toHaveFocus()
  })
})

describe('the chat across a /core navigation', () => {
  it('🛑 comes back open, on the same tab and league, after the page replaces it', async () => {
    const first = renderDock()
    fireEvent.click(screen.getByRole('button', { name: /Open communications/ }))
    fireEvent.click(await screen.findByRole('tab', { name: /League/ }))
    fireEvent.change(screen.getByRole('combobox', { name: 'League scope' }), { target: { value: 'L2' } })
    first.unmount() // the screen change swaps the shell out

    renderDock()
    expect(document.querySelector('.af-cm')).not.toBeNull()
    expect(activeTab()).toMatch(/League/)
    expect(scope()).toBe('L2')
  })

  it('a closed chat stays closed', async () => {
    const first = renderDock()
    fireEvent.click(screen.getByRole('button', { name: /Open communications/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
    first.unmount()

    renderDock()
    expect(document.querySelector('.af-cm')).toBeNull()
    expect(screen.getByRole('button', { name: /Open communications/ })).toBeTruthy()
  })

  it('moving to another league\'s page follows that page\'s league, not the remembered one', async () => {
    const first = renderDock('L1')
    fireEvent.click(screen.getByRole('button', { name: /Open communications/ }))
    fireEvent.click(await screen.findByRole('tab', { name: /League/ }))
    fireEvent.change(screen.getByRole('combobox', { name: 'League scope' }), { target: { value: 'L2' } })
    first.unmount()

    renderDock('L1') // same page league: the hand-picked league stands
    expect(scope()).toBe('L2')
    cleanup()

    renderDock('L2') // a different league's page
    expect(activeTab()).toMatch(/League/)
    expect(scope()).toBe('L2')
    cleanup()

    renderDock('L1') // back on L1's page after L2's: the page moved, so L1
    expect(scope()).toBe('L1')
  })

  it('a request for a specific tab beats the remembered one', async () => {
    const first = renderDock()
    fireEvent.click(screen.getByRole('button', { name: /Open communications/ }))
    fireEvent.click(await screen.findByRole('tab', { name: /League/ }))
    first.unmount()

    renderDock()
    expect(activeTab()).toMatch(/League/)
    act(() => {
      window.dispatchEvent(new CustomEvent(COMMS_OPEN_EVENT, { detail: { tab: 'chimmy' } }))
    })
    expect(activeTab()).toMatch(/Chimmy/)
  })

  it('never restores one account\'s chat for another', async () => {
    const first = renderDock()
    fireEvent.click(screen.getByRole('button', { name: /Open communications/ }))
    fireEvent.click(await screen.findByRole('tab', { name: /League/ }))
    first.unmount()

    auth.set({ user: { id: 'someone-else' } })
    renderDock()
    expect(document.querySelector('.af-cm')).toBeNull()
  })

  it('still works when the browser blocks storage', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    renderDock()
    fireEvent.click(screen.getByRole('button', { name: /Open communications/ }))
    expect(document.querySelector('.af-cm')).not.toBeNull()
    getItem.mockRestore()
    setItem.mockRestore()
  })
})

describe('only the chat bubble goes back to where you were', () => {
  function drawer(props: Partial<React.ComponentProps<typeof CommsDrawer>>) {
    return render(
      <CommsDrawer
        open
        onClose={vi.fn()}
        mode="overlay"
        leagues={leagues as never}
        pageLeagueId={null}
        chimmyTokenCost={10}
        userId="me"
        {...props}
      />,
    )
  }

  it('a drawer opened on a tab opens on THAT tab, whatever was remembered', async () => {
    writeCommsUi('me', { tab: 'chimmy', scopeId: 'L2', pageLeagueId: null })
    drawer({ initialTab: 'league' })
    expect(activeTab()).toMatch(/League/)
    expect(scope()).not.toBe('L2')
  })

  it('an open request made as the bubble mounts beats the remembered tab', async () => {
    writeCommsUi('me', { tab: 'league', scopeId: null, pageLeagueId: null })
    drawer({ rememberPlace: true, openRequest: { seq: 1, tab: 'chimmy', leagueId: null } })
    expect(activeTab()).toMatch(/Chimmy/)
  })
})
