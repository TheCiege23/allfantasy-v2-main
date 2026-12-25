import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

/**
 * Owner report 2026-12-24: "it shows notifications but nothing when I open the chat bubble. it should
 * show me where the 2 notifications are, I shouldnt have to search or figure it out". The drawer now
 * lists each place with something unread, and one tap opens that exact conversation.
 */

vi.mock('@/lib/tokens/client-confirm', () => ({ confirmTokenSpend: vi.fn(), previewTokenSpend: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'u1' } }, status: 'authenticated' }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

import CommsDock from '@/components/core-app/comms/CommsDock'
import CommsDrawer, { type CommsDrawerProps } from '@/components/core-app/comms/CommsDrawer'
import { UnreadPlaces } from '@/components/core-app/comms/UnreadPlaces'
import { inAppPath, readUnreadPlaces, type UnreadPlace } from '@/lib/chat-core/unreadPlace'

const place = (over: Partial<UnreadPlace>): UnreadPlace => ({
  kind: 'league', id: 'l1', name: 'Work League', count: 1, mentions: 0, preview: 'Week 15 recap',
  at: '2026-12-22T15:00:00.000Z', ...over,
})
const RECAP = place({})
const RECAP_2 = place({ id: 'l2', name: 'Hoops Dynasty', preview: 'Week 10 recap', at: '2026-12-22T14:00:00.000Z' })
const DM = place({ kind: 'dm', id: 't1', name: 'Sam', preview: 'You up?', at: '2026-12-23T10:00:00.000Z' })
const HUDDLE = place({ kind: 'group', id: 't2', name: 'Trade talk', count: 3, preview: 'Kai: GIF', at: '2026-12-21T10:00:00.000Z' })
const CHECK = place({ kind: 'chimmy', id: 'n1', name: 'Chimmy', preview: 'Your lineup has 2 empty spots', at: '2026-12-20T10:00:00.000Z', href: '/core/my-team?league=l1' })

const LEAGUES = [
  { id: 'l0', name: 'Sunday Squad', platform: 'sleeper' },
  { id: 'l1', name: 'Work League', platform: 'espn' },
]
const thread = (id: string, threadType: string, title: string) => ({
  id, threadType, title, lastMessageAt: '2026-12-23T10:00:00.000Z', unreadCount: 1, memberCount: 2, context: null,
})

let unreadBody: Record<string, unknown>
let listOk: boolean
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }))
  listOk = true
  unreadBody = { total: 2, mentions: 0, dm: 0, league: 2, chimmy: 0, places: [RECAP, RECAP_2] }
  fetchMock = vi.fn(async (url: string) => {
    const u = String(url)
    const body = u.startsWith('/api/chat/unread')
      ? unreadBody
      : u === '/api/shared/chat/threads'
        ? { threads: [thread('t1', 'dm', 'Sam'), thread('t2', 'group', 'Trade talk')] }
        : u.includes('/messages')
          ? { messages: [] }
          : {}
    const ok = u === '/api/shared/chat/threads' ? listOk : true
    return { ok, status: ok ? 200 : 503, json: async () => body } as Response
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const drawer = (over: Partial<CommsDrawerProps> = {}) => (
  <CommsDrawer
    open
    onClose={vi.fn()}
    leagues={LEAGUES as never}
    pageLeagueId={null}
    chimmyTokenCost={9}
    initialTab="chimmy"
    userId="u1"
    unreadPlaces={[RECAP, RECAP_2]}
    {...over}
  />
)
const strip = () => screen.queryByTestId('comms-unread')
/** What each row says to a screen reader, in order. */
const rows = () =>
  strip() ? within(strip()!).getAllByRole('listitem').map((li) => li.firstElementChild!.getAttribute('aria-label')) : []
const openTab = () => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')!.getAttribute('data-tab')

describe('the unread list', () => {
  it('names each place and shows its newest message, on whichever tab chat opens', () => {
    render(drawer())
    expect(rows()).toEqual([
      'Work League, League, 1 unread, Week 15 recap',
      'Hoops Dynasty, League, 1 unread, Week 10 recap',
    ])
  })

  it('is not there when nothing is unread', () => {
    render(drawer({ unreadPlaces: [] }))
    expect(strip()).toBeNull()
  })

  it('one tap opens that league’s chat, and the row it opened is gone', async () => {
    render(drawer())
    fireEvent.click(screen.getByRole('button', { name: /^Work League/ }))
    expect(openTab()).toBe('league')
    expect((screen.getByLabelText('League scope') as HTMLSelectElement).value).toBe('l1')
    expect(rows()).toEqual(['Hoops Dynasty, League, 1 unread, Week 10 recap'])
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('leagueId=l1') || String(u).includes('/l1/'))).toBe(true))
  })

  it('opens a league this page did not know about', () => {
    render(drawer())
    fireEvent.click(screen.getByRole('button', { name: /^Hoops Dynasty/ }))
    expect((screen.getByLabelText('League scope') as HTMLSelectElement).value).toBe('l2')
    expect(screen.getByRole('option', { name: /Hoops Dynasty/ })).toBeTruthy()
  })

  it('opens the DM or the huddle itself, not just the tab', async () => {
    render(drawer({ unreadPlaces: [DM, HUDDLE] }))
    fireEvent.click(screen.getByRole('button', { name: /^Trade talk/ }))
    expect(openTab()).toBe('huddle')
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/shared/chat/threads/t2/messages'))).toBe(true))
    // Reading the huddle; Sam is still waiting.
    expect(rows()).toEqual(['Sam, DM, 1 unread, You up?'])
  })

  it('does not repeat what the open tab already lists, unless that list did not load', async () => {
    const { unmount } = render(drawer({ initialTab: 'dms', unreadPlaces: [DM, RECAP] }))
    expect(rows()).toEqual(['Work League, League, 1 unread, Week 15 recap'])
    unmount()

    listOk = false
    render(drawer({ initialTab: 'dms', unreadPlaces: [DM, RECAP] }))
    // Read at the very moment the panel says so: the list may not be a step behind it.
    let atOnce: Array<string | null> = []
    await waitFor(() => {
      screen.getByText("Couldn't load your messages.")
      if (atOnce.length === 0) atOnce = rows()
    })
    expect(atOnce).toEqual(['Sam, DM, 1 unread, You up?', 'Work League, League, 1 unread, Week 15 recap'])
  })

  it('shows three and offers the rest; after one is opened, one row and the rest', () => {
    const many = [RECAP, RECAP_2, HUDDLE, DM, CHECK]
    render(drawer({ initialTab: 'discord', unreadPlaces: many }))
    expect(rows()).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }))
    expect(rows()).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(rows()).toHaveLength(3)

    fireEvent.click(screen.getByRole('button', { name: /^Work League/ }))
    expect(rows()).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Show 3 more' })).toBeTruthy()
  })

  it('puts what names you first, and says so', () => {
    render(drawer({ unreadPlaces: [RECAP, { ...HUDDLE, mentions: 2 }] }))
    expect(rows()[0]).toBe('Trade talk, Huddle, 3 unread, mentions you, Kai: GIF')
    expect(within(strip()!).getByText('@2')).toBeTruthy()
  })

  it('a place you opened comes back only when something newer arrives in it', () => {
    const view = render(drawer({ unreadPlaces: [RECAP] }))
    fireEvent.click(screen.getByRole('button', { name: /^Work League/ }))
    fireEvent.click(screen.getByRole('tab', { name: 'Discord' }))
    expect(strip()).toBeNull()

    view.rerender(drawer({ unreadPlaces: [{ ...RECAP, count: 2, preview: 'Lee: trade?', at: '2026-12-24T09:00:00.000Z' }] }))
    expect(rows()).toEqual(['Work League, League, 2 unread, Lee: trade?'])
  })

  it('starts again from the bubble’s count each time chat opens', () => {
    const view = render(drawer({ unreadPlaces: [RECAP] }))
    fireEvent.click(screen.getByRole('button', { name: /^Work League/ }))
    fireEvent.click(screen.getByRole('tab', { name: 'Discord' }))
    expect(strip()).toBeNull()
    view.rerender(drawer({ open: false, unreadPlaces: [RECAP] }))
    view.rerender(drawer({ open: true, unreadPlaces: [RECAP] }))
    expect(rows()).toHaveLength(1)
  })

  it('swearing in a preview is masked, as it is in the chat', () => {
    render(drawer({ unreadPlaces: [{ ...RECAP, preview: 'Lee: that was a shit trade' }] }))
    expect(strip()!.textContent).not.toContain('shit')
    expect(rows()[0]).not.toContain('shit')
  })
})

describe('Chimmy’s checks', () => {
  it('link to the screen they are about, and chat gets out of the way', () => {
    const onClose = vi.fn()
    render(drawer({ unreadPlaces: [CHECK], onClose }))
    const link = screen.getByRole('link', { name: /^Chimmy, Just you, 1 unread, Your lineup/ })
    expect(link.getAttribute('href')).toBe('/core/my-team?league=l1')
    link.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(link)
    expect(onClose).toHaveBeenCalled()
  })

  it('stay listed while chat is open, though opening the Chimmy tab marks them seen', () => {
    const view = render(drawer({ unreadPlaces: [CHECK] }))
    view.rerender(drawer({ unreadPlaces: [] }))
    expect(rows()).toHaveLength(1)
    view.rerender(drawer({ open: false, unreadPlaces: [] }))
    view.rerender(drawer({ open: true, unreadPlaces: [] }))
    expect(strip()).toBeNull()
  })
})

describe('the bubble hands the list over', () => {
  const dock = (over: Record<string, unknown> = {}) => (
    <CommsDock leagues={LEAGUES as never} pageLeagueId={null} chimmyTokenCost={9} unread={2} unreadPlaces={[RECAP, RECAP_2]} {...over} />
  )

  it('so it is there with the drawer, and keeps up with each read', async () => {
    unreadBody = { ...unreadBody, places: [RECAP_2] }
    render(dock())
    fireEvent.click(screen.getByRole('button', { name: /2/ }))
    await waitFor(() => expect(rows()).toEqual(['Hoops Dynasty, League, 1 unread, Week 10 recap']))
  })

  it('keeps the last list when a read fails or says nothing about places', async () => {
    unreadBody = { total: 2, mentions: 0, dm: 0, league: 2, chimmy: 0 }
    render(dock())
    fireEvent.click(screen.getByRole('button', { name: /2/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, init]) => String(u) === '/api/chat/unread' && !(init as RequestInit)?.method)).toBe(true))
    expect(rows()).toHaveLength(2)
  })
})

describe('in Spanish', () => {
  const props = { compact: false, expanded: false, onExpand: () => {}, onPick: () => {} }
  const crown = place({ preview: '👑 Week 4: the crown changes hands.', previewEs: '👑 Semana 4: la corona cambia de manos.' })

  it('shows and reads out the app’s own posts in the reader’s language, and a person’s words as written', () => {
    const view = render(<UnreadPlaces {...props} places={[crown, DM]} language="es" />)
    expect(rows()).toEqual([
      'Work League, Liga, 1 sin leer, 👑 Semana 4: la corona cambia de manos.',
      expect.stringMatching(/^Sam, .*, You up\?$/),
    ])
    expect(screen.getByText('👑 Semana 4: la corona cambia de manos.')).toBeTruthy()
    view.rerender(<UnreadPlaces {...props} places={[crown, DM]} language="en" />)
    expect(rows()[0]).toBe('Work League, League, 1 unread, 👑 Week 4: the crown changes hands.')
  })
})

describe('readUnreadPlaces', () => {
  it('drops anything malformed and any address that leaves the site', () => {
    expect(readUnreadPlaces({ places: [RECAP, null, { kind: 'x' }, { ...DM, count: 0 }, { ...CHECK, href: 'https://evil.test' }] })).toEqual([
      { ...RECAP, href: null },
      { ...CHECK, href: null },
    ])
    expect(readUnreadPlaces({ total: 2 })).toBeNull()
    expect(readUnreadPlaces(null)).toBeNull()
  })

  it.each([['/core', '/core'], ['//evil.test', null], ['/\\evil.test', null], ['javascript:alert(1)', null], [undefined, null]])(
    'inAppPath(%s) is %s',
    (href, expected) => expect(inAppPath(href)).toBe(expected),
  )
})
