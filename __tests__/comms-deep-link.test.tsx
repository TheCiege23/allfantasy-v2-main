import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'

/*
 * The cold half of a tapped message alert: the app was closed, so the alert starts it on
 * /core?openChat=dms&thread=… and the dock has to open the drawer from the address.
 */

const nav = vi.hoisted(() => ({ pathname: '/core', search: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}))

import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'

let seen: unknown[]
const onOpen = (e: Event) => seen.push((e as CustomEvent).detail)

async function mount() {
  /* A fresh module each time: it remembers the last address it acted on. */
  vi.resetModules()
  const { CommsDeepLink } = await import('@/components/core-app/comms/CommsDeepLink')
  return { CommsDeepLink, ...render(<CommsDeepLink />) }
}

beforeEach(() => {
  seen = []
  nav.pathname = '/core'
  nav.search = ''
  window.addEventListener(COMMS_OPEN_EVENT, onOpen)
  window.history.replaceState(null, '', '/core')
})
afterEach(() => window.removeEventListener(COMMS_OPEN_EVENT, onOpen))

describe('opening the chat from the address', () => {
  it('opens the drawer on the conversation and takes its keys out of the address', async () => {
    nav.search = 'openChat=dms&thread=t1&message=m1&tab=team'
    window.history.replaceState(null, '', `/core?${nav.search}`)
    await mount()
    expect(seen).toEqual([{ tab: 'dms', threadId: 't1' }])
    expect(window.location.pathname + window.location.search).toBe('/core?tab=team')
  })

  it('opens it once, however many docks mount for the same address', async () => {
    nav.search = 'openChat=huddle&thread=g1'
    const { CommsDeepLink } = await mount()
    render(<CommsDeepLink />)
    expect(seen).toEqual([{ tab: 'huddle', threadId: 'g1' }])
  })

  it('opens a DM with the person a "Message" button named', async () => {
    nav.search = 'openChat=dms&with=alex'
    await mount()
    expect(seen).toEqual([{ tab: 'dms', dmWith: { username: 'alex' } }])
  })

  it('opens it again on a second tap of the same button, later', async () => {
    const clock = vi.spyOn(Date, 'now')
    clock.mockReturnValue(1_000_000)
    nav.search = 'openChat=dms'
    const { CommsDeepLink, unmount } = await mount()
    expect(seen).toHaveLength(1)
    // Away to another page and back through the same button: same address, a new arrival.
    unmount()
    clock.mockReturnValue(1_000_000 + 20_000)
    render(<CommsDeepLink />)
    expect(seen).toHaveLength(2)
    clock.mockRestore()
  })

  it('does nothing for an ordinary address', async () => {
    nav.search = 'tab=team'
    window.history.replaceState(null, '', '/core?tab=team')
    await mount()
    expect(seen).toEqual([])
    expect(window.location.search).toBe('?tab=team')
  })

  it('does nothing away from the home screen, where the same keys mean something else', async () => {
    nav.pathname = '/league/lg-1'
    nav.search = 'openChat=dms&thread=t1'
    await mount()
    expect(seen).toEqual([])
  })
})
