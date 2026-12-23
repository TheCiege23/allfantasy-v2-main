// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

import ThreadPanel from '@/components/core-app/comms/ThreadPanel'

/*
 * Two things only the old inbox had, which the DM list needs now that the Messages buttons open the
 * chat (2026-12-23): Chimmy's updates during your draft, and a way to unblock somebody.
 */

const T = '2026-12-23T14:00:00.000Z'
const thread = (over: Record<string, unknown>) => ({ lastMessageAt: T, unreadCount: 0, memberCount: 2, ...over })
const DM = thread({ id: 't1', threadType: 'dm', title: 'Jordan' })
const LIVE = thread({ id: 'ai1', threadType: 'ai', title: 'Chimmy Draft Intel - Sunday Squad', context: { showInDmList: true, archived: false } })
const DONE = thread({ id: 'ai2', threadType: 'ai', title: 'Chimmy Draft Intel - Old League (Archived)', context: { showInDmList: true, archived: true } })
const PLAIN_AI = thread({ id: 'ai3', threadType: 'ai', title: 'Chimmy', context: { showInDmList: false } })
const HUDDLE = thread({ id: 'g1', threadType: 'group', title: 'Commish council' })

let blocked: Array<{ userId: string; username: string | null; displayName: string | null }>
let unblockStatus: number
let fetchMock: ReturnType<typeof vi.fn>
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
const posts = (end: string) => fetchMock.mock.calls.filter(([u, i]) => String(u).endsWith(end) && (i as RequestInit | undefined)?.method === 'POST')

beforeEach(() => {
  blocked = []
  unblockStatus = 200
  Element.prototype.scrollIntoView = vi.fn()
  fetchMock = vi.fn(async (url: string) => {
    const u = String(url)
    if (u === '/api/shared/chat/threads') return json({ threads: [DM, LIVE, DONE, PLAIN_AI, HUDDLE] })
    if (u.endsWith('/blocked')) return json({ status: 'ok', blockedUsers: blocked })
    if (u.endsWith('/unblock')) return unblockStatus < 400 ? json({ status: 'ok' }) : json({ error: 'Slow down.' }, unblockStatus)
    if (/\/threads\/ai\d\/messages/.test(u)) {
      return json({ messages: [{ id: 'x1', senderUserId: null, senderName: 'Chimmy', messageType: 'draft_intel_queue', body: 'You are up in 3 picks.', createdAt: T, metadata: { draftIntelThread: true } }] })
    }
    return json({})
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('Chimmy’s draft updates', () => {
  it('are listed with the DMs; other Chimmy threads and huddles are not', async () => {
    render(<ThreadPanel kind="dm" privacy="private" />)
    expect(await screen.findByText('Chimmy Draft Intel - Sunday Squad')).toBeTruthy()
    expect(screen.getByText('Jordan')).toBeTruthy()
    expect(screen.queryByText('Chimmy')).toBeNull()
    expect(screen.queryByText('Commish council')).toBeNull()
  })

  it('are not in the Huddle tab', async () => {
    render(<ThreadPanel kind="group" privacy="private" />)
    expect(await screen.findByText('Commish council')).toBeTruthy()
    expect(screen.queryByText('Chimmy Draft Intel - Sunday Squad')).toBeNull()
  })

  it('can be answered while the draft runs', async () => {
    render(<ThreadPanel kind="dm" privacy="private" />)
    fireEvent.click(await screen.findByText('Chimmy Draft Intel - Sunday Squad'))
    expect(await screen.findByText('You are up in 3 picks.')).toBeTruthy()
    expect(screen.getByTestId('league-chat-textarea')).toBeTruthy()
  })

  it('can only be read once it is over: no box whose message the server would refuse', async () => {
    render(<ThreadPanel kind="dm" privacy="private" />)
    fireEvent.click(await screen.findByText('Chimmy Draft Intel - Old League (Archived)'))
    expect(await screen.findByText('You are up in 3 picks.')).toBeTruthy()
    expect(screen.queryByTestId('league-chat-textarea')).toBeNull()
    expect(screen.getByText(/This draft is over/)).toBeTruthy()
  })
})

describe('people you blocked', () => {
  it('are not mentioned when there are none', async () => {
    render(<ThreadPanel kind="dm" privacy="private" />)
    await screen.findByText('Jordan')
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/blocked'))).toBe(true))
    expect(screen.queryByText(/Blocked people/)).toBeNull()
  })

  it('can be unblocked from the DM list', async () => {
    blocked = [{ userId: 'u9', username: 'loudmouth', displayName: 'Loud Mouth' }]
    render(<ThreadPanel kind="dm" privacy="private" />)
    expect(await screen.findByText('Blocked people')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unblock Loud Mouth', hidden: true }))
    expect(await screen.findByRole('status')).toHaveTextContent('Unblocked: Loud Mouth')
    expect(JSON.parse(String((posts('/unblock')[0]![1] as RequestInit).body))).toEqual({ blockedUserId: 'u9' })
    expect(screen.queryByText('Blocked people')).toBeNull()
  })

  it('stay on the list when it fails, and says why', async () => {
    blocked = [{ userId: 'u9', username: 'loudmouth', displayName: null }]
    unblockStatus = 429
    render(<ThreadPanel kind="dm" privacy="private" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Unblock loudmouth', hidden: true }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Still blocked: Slow down.')
    expect(screen.getByText('Blocked people')).toBeTruthy()
  })
})
