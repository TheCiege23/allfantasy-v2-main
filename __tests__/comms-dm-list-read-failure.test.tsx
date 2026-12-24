import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * Owner report 2026-12-24: the DMs tab read "No DMs yet. / Choose someone to message." over a red
 * "signal timed out". The list read had run out of time; the conversations were all still there.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

import ThreadPanel from '@/components/core-app/comms/ThreadPanel'
import { readFailureText } from '@/components/core-app/comms/readFailure'

const LIST = '/api/shared/chat/threads'
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
/** What `AbortSignal.timeout` rejects with. */
const timedOut = () => new DOMException('signal timed out', 'TimeoutError')
const row = (id: string, title: string, threadType = 'dm') => ({
  id, threadType, title, lastMessageAt: '2026-12-20T10:00:00.000Z', unreadCount: 0, memberCount: 2,
})
const good = () => json({ threads: [row('t1', 'Jordan')] })

let list: () => Promise<Response>
let fetchMock: ReturnType<typeof vi.fn>
const listReads = () => fetchMock.mock.calls.filter(([u]) => String(u) === LIST).length

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  fetchMock = vi.fn(async (url: string) => {
    const u = String(url)
    if (u === LIST) return list()
    if (u.includes('/messages')) return json({ messages: [] })
    return json({})
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
})

describe('a conversation list that did not load', () => {
  it.each([
    ['ran out of time', async () => { throw timedOut() }],
    ['was refused', async () => json({ error: 'Messages are temporarily unavailable. Try again in a moment.' }, 503)],
    ['came back without a list', async () => json({ status: 'ok' })],
  ])('never says there are no DMs when the read %s', async (_, reply) => {
    list = reply
    render(<ThreadPanel kind="dm" privacy="private" />)
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load your messages.")
    expect(screen.queryByText('No DMs yet.')).toBeNull()
    expect(document.body.textContent).not.toContain('signal timed out')

    list = async () => good()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /Jordan/ })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says it for huddles in their own words', async () => {
    list = async () => { throw timedOut() }
    render(<ThreadPanel kind="group" privacy="private" />)
    expect(await screen.findByText("Couldn't load your huddles.")).toBeTruthy()
    expect(screen.queryByText('No huddles yet.')).toBeNull()
  })

  it('somebody who really has none is still told so', async () => {
    list = async () => json({ threads: [] })
    render(<ThreadPanel kind="dm" privacy="private" />)
    expect(await screen.findByText('No DMs yet.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('recovers by itself, and never asks again while a read is still running', async () => {
    vi.useFakeTimers()
    let settle: (r: Response) => void = () => {}
    list = () => new Promise<Response>((resolve) => { settle = resolve })
    render(<ThreadPanel kind="dm" privacy="private" />)
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    expect(listReads()).toBe(1)

    await act(async () => { settle(json({}, 503)); await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByRole('alert')).toBeTruthy()

    list = async () => good()
    await act(async () => { await vi.advanceTimersByTimeAsync(9_000) })
    expect(screen.getByRole('button', { name: /Jordan/ })).toBeTruthy()
  })

  it('keeps the list on screen, quietly, when only a refresh fails', async () => {
    vi.useFakeTimers()
    list = async () => good()
    render(<ThreadPanel kind="dm" privacy="private" />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    list = async () => { throw timedOut() }
    await act(async () => { await vi.advanceTimersByTimeAsync(9_000) })
    expect(listReads()).toBeGreaterThan(1)
    expect(screen.getByRole('button', { name: /Jordan/ })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/timed out|Couldn't load/)
  })

  it('still opens the conversation somebody tapped, once the list arrives', async () => {
    const handled = vi.fn()
    list = async () => { throw timedOut() }
    render(<ThreadPanel kind="dm" privacy="private" openThreadId="t1" onOpenThreadHandled={handled} />)
    await screen.findByRole('alert')
    expect(handled).not.toHaveBeenCalled()

    list = async () => good()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === `${LIST}/t1/messages`)).toBe(true))
    expect(handled).toHaveBeenCalledTimes(1)
  })
})

describe('readFailureText', () => {
  it('turns the browser’s words into a sentence and keeps the server’s', () => {
    expect(readFailureText(timedOut(), 'x')).toBe('It took too long to load. Try again.')
    expect(readFailureText(new TypeError('Failed to fetch'), 'x')).toBe('Check your connection and try again.')
    expect(readFailureText(new Error('You have left this huddle.'), 'x')).toBe('You have left this huddle.')
    expect(readFailureText(null, 'x')).toBe('x')
  })
})
