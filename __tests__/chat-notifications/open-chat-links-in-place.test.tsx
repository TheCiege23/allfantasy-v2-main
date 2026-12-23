// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { openChatLinksInPlace } from '@/components/core-app/comms/openChatLinksInPlace'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'

/*
 * The Messages buttons are ordinary links to `/core?openChat=…`. On a page that already has the chat
 * drawer, a tap opens it there and the page stays put (owner, 2026-12-23).
 */

let seen: unknown[]
let stop: () => void
const onOpen = (e: Event) => seen.push((e as CustomEvent).detail)

beforeEach(() => {
  seen = []
  stop = openChatLinksInPlace()
  window.addEventListener(COMMS_OPEN_EVENT, onOpen)
})
afterEach(() => {
  stop()
  window.removeEventListener(COMMS_OPEN_EVENT, onOpen)
})

/** Taps the link and says whether the browser would still have followed it. */
function tap(href: string, props: Record<string, unknown> = {}, init: MouseEventInit = {}) {
  const { unmount } = render(
    <a href={href} {...props}>
      <span>go</span>
    </a>,
  )
  // jsdom cannot navigate; stop it after React and the listener have both had their say.
  const block = (e: Event) => e.preventDefault()
  const follows = { value: true }
  const note = (e: Event) => {
    follows.value = !e.defaultPrevented
    block(e)
  }
  document.addEventListener('click', note)
  fireEvent.click(screen.getByText('go'), { button: 0, ...init })
  document.removeEventListener('click', note)
  unmount()
  return follows.value
}

describe('a tap on a link to the chat', () => {
  it('opens the drawer and stays on the page', () => {
    expect(tap('/core?openChat=dms')).toBe(false)
    expect(tap('/core?openChat=dms&with=alex')).toBe(false)
    expect(tap('/core?openChat=huddle&thread=g1')).toBe(false)
    expect(seen).toEqual([{ tab: 'dms' }, { tab: 'dms', dmWith: { username: 'alex' } }, { tab: 'huddle', threadId: 'g1' }])
  })

  it('does the same for an address in the old inbox', () => {
    expect(tap('/messages')).toBe(false)
    expect(tap('/messages?thread=t2')).toBe(false)
    expect(seen).toEqual([{ tab: 'dms' }, { tab: 'dms', threadId: 't2' }])
  })

  it('still runs the link’s own handler, so a menu can close itself', () => {
    const close = vi.fn()
    tap('/core?openChat=dms', { onClick: close })
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('opens it once when two drawers are mounted across a screen change', () => {
    const second = openChatLinksInPlace()
    tap('/core?openChat=dms')
    second()
    expect(seen).toHaveLength(1)
  })
})

describe('a tap it must leave alone', () => {
  it('goes where it says: other pages, and links that also go somewhere', () => {
    for (const href of ['/core', '/core/trades?openChat=dms', '/core?league=l1&openChat=dms', '/league/l1?openChat=league', '/messages?tab=ai', 'https://example.com/core?openChat=dms']) {
      expect(tap(href)).toBe(true)
    }
    expect(seen).toEqual([])
  })

  it('opens a new tab when one was asked for', () => {
    expect(tap('/core?openChat=dms', {}, { metaKey: true })).toBe(true)
    expect(tap('/core?openChat=dms', {}, { ctrlKey: true })).toBe(true)
    expect(tap('/core?openChat=dms', { target: '_blank' })).toBe(true)
    expect(seen).toEqual([])
  })

  it('goes to the address once no drawer is mounted', () => {
    stop()
    expect(tap('/core?openChat=dms')).toBe(true)
    expect(seen).toEqual([])
  })
})
