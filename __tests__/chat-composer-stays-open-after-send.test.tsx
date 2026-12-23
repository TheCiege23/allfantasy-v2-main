import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatComposer, prefersTouchInput } from '@/app/dashboard/components/chat/ChatComposer'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

/*
 * Owner, 2026-12-23: "when I send a message the message box closes and it should stay open for
 * further messages". Tapping Send moved focus from the text box to the button, so a phone put the
 * keyboard away after every message.
 */

const isTouch = { value: false }

beforeEach(() => {
  isTouch.value = false
  vi.spyOn(global, 'fetch').mockImplementation(async () => ({ ok: true, json: async () => ({}) }) as Response)
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: isTouch.value && /pointer: coarse/.test(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setup(layout?: 'menu') {
  const onSend = vi.fn(async () => {})
  render(<ChatComposer leagueId="L1" onSend={onSend} {...(layout ? { toolsLayout: layout } : {})} />)
  const box = screen.getByTestId('league-chat-textarea') as HTMLTextAreaElement
  const sendButton = () => document.querySelector('.af-chat-send') as HTMLButtonElement
  return { onSend, box, sendButton }
}

describe.each([['the drawer composer', 'menu' as const], ['the classic composer', undefined]])('%s', (_name, layout) => {
  it('the Send button never takes focus from the text box', () => {
    const { box, sendButton } = setup(layout)
    box.focus()
    fireEvent.change(box, { target: { value: 'first' } })
    /* `fireEvent` answers false when the handler cancelled the event's default (taking focus). */
    expect(fireEvent.pointerDown(sendButton())).toBe(false)
    expect(fireEvent.mouseDown(sendButton())).toBe(false)
  })

  it('on a phone, sending while typing leaves the box focused and empty, ready for the next message', async () => {
    isTouch.value = true
    const { box, sendButton, onSend } = setup(layout)
    box.focus()
    fireEvent.change(box, { target: { value: 'first' } })
    fireEvent.pointerDown(sendButton())
    /* What a phone does when a button is pressed: the box loses focus. The send must put it back. */
    box.blur()
    fireEvent.click(sendButton())
    expect(document.activeElement).toBe(box)
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(box.value).toBe('')

    fireEvent.change(box, { target: { value: 'second' } })
    fireEvent.pointerDown(sendButton())
    fireEvent.click(sendButton())
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2))
    expect(document.activeElement).toBe(box)
  })

  it('on a phone, a send that began with the keyboard down does not raise it', async () => {
    isTouch.value = true
    const { box, sendButton, onSend } = setup(layout)
    fireEvent.change(box, { target: { value: 'sent without ever focusing the box' } })
    expect(document.activeElement).not.toBe(box)
    fireEvent.pointerDown(sendButton())
    fireEvent.click(sendButton())
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(document.activeElement).not.toBe(box)
  })

  it('with a mouse, the box is focused after a send so the next message can be typed at once', async () => {
    const { box, sendButton, onSend } = setup(layout)
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.click(sendButton())
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(document.activeElement).toBe(box)
  })
})

describe('prefersTouchInput', () => {
  it('is true only where the main pointer is a finger', () => {
    expect(prefersTouchInput()).toBe(false)
    isTouch.value = true
    expect(prefersTouchInput()).toBe(true)
  })
})
