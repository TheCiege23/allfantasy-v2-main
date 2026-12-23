import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * 2026-12-23, the owner after messaging on a phone: GIFs and polls "aren't showing", a tapped
 * message alert crashed the app, and the chat "feels formulaic and stiff". What those fixes look
 * like from the components' side.
 */

vi.mock('@/lib/tokens/client-confirm', () => ({ confirmTokenSpend: vi.fn(), previewTokenSpend: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

import CommsDrawer from '@/components/core-app/comms/CommsDrawer'
import ThreadPanel from '@/components/core-app/comms/ThreadPanel'
import { ChatMessageList, type ChatListMessage } from '@/components/core-app/comms/ChatMessageList'
import { RichMessage } from '@/components/core-app/comms/RichMessage'
import { readReactions } from '@/lib/chat-core/messageReactions'

const T = (min: number) => new Date(Date.UTC(2026, 11, 23, 14, min)).toISOString()

function json(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as Response
}

/* ── A poll in a DM, as the messages route returns it ── */
type Opt = { id: string; text: string; votes: string[] }
let pollOptions: Opt[]
let voteAnswer: () => Promise<Response>
let fetchMock: ReturnType<typeof vi.fn>

const pollMessage = () => ({
  id: 'p1',
  senderUserId: 'jordan',
  senderName: 'Jordan Love',
  body: '📊 Who wins this trade?',
  createdAt: T(1),
  messageType: 'text',
  metadata: { poll: { question: 'Who wins this trade?', options: pollOptions } },
})

beforeEach(() => {
  sessionStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  pollOptions = [
    { id: 'a', text: 'Pickens side', votes: ['jordan'] },
    { id: 'b', text: 'The 2026 1st', votes: [] },
  ]
  voteAnswer = async () => json({ status: 'ok' })
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u === '/api/shared/chat/threads') {
      return json({
        threads: [
          { id: 't1', threadType: 'dm', title: 'Jordan', lastMessageAt: T(3), unreadCount: 0, memberCount: 2 },
          { id: 'g1', threadType: 'group', title: 'Sunday Crew', lastMessageAt: T(2), unreadCount: 0, memberCount: 3 },
          { id: 'ai1', threadType: 'ai', title: 'Chimmy', lastMessageAt: T(1), unreadCount: 0, memberCount: 1 },
        ],
      })
    }
    if (u.endsWith('/messages/p1/vote')) {
      const res = await voteAnswer()
      if (res.ok) {
        const { optionId } = JSON.parse(String(init?.body)) as { optionId: string }
        pollOptions = pollOptions.map((o) => ({ ...o, votes: o.id === optionId ? [...o.votes.filter((v) => v !== 'me'), 'me'] : o.votes.filter((v) => v !== 'me') }))
      }
      return res
    }
    if (u.startsWith('/api/shared/chat/threads/t1/messages')) {
      return json({ messages: [{ id: 'd1', senderUserId: 'jordan', senderName: 'Jordan Love', body: 'u up', createdAt: T(0), messageType: 'text' }, pollMessage()] })
    }
    if (u.startsWith('/api/shared/chat/threads/g1/messages')) {
      return json({ messages: [{ id: 'h1', senderUserId: 'cara', senderName: 'Cara', body: 'huddle up', createdAt: T(0), messageType: 'text' }] })
    }
    if (u.includes('/read-receipts')) return json({ receipts: [] })
    if (u.includes('/typing')) return json({ typing: [] })
    return json({})
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const optionState = () =>
  [...document.querySelectorAll<HTMLElement>('.af-cm-poll-btn')].map((b) => `${b.dataset.mine}|${b.querySelector('.af-cm-poll-n')?.textContent}`)

describe('a poll in a DM', () => {
  async function openDm() {
    render(<ThreadPanel kind="dm" privacy="private" />)
    fireEvent.click(await screen.findByRole('button', { name: /Jordan/ }))
    await screen.findByText('Who wins this trade?')
  }

  it('can be voted on: the options are buttons, and the vote goes to the server by option id', async () => {
    await openDm()
    const options = screen.getAllByRole('button', { name: /vote/ })
    expect(options).toHaveLength(2)
    fireEvent.click(options[1]!)
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/t1/messages/p1/vote'))).toBe(true))
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/t1/messages/p1/vote'))!
    expect((init as RequestInit).method).toBe('POST')
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ optionId: 'b' })
  })

  it('shows the vote at once, before the server has answered', async () => {
    let release!: (r: Response) => void
    voteAnswer = () => new Promise<Response>((resolve) => { release = resolve })
    await openDm()
    expect(optionState()).toEqual(['false|1 · 100%', 'false|0'])

    fireEvent.click(screen.getAllByRole('button', { name: /vote/ })[1]!)
    expect(optionState()).toEqual(['false|1 · 50%', 'true|1 · 50%'])

    await act(async () => { release(json({ status: 'ok' })) })
    await waitFor(() => expect(optionState()).toEqual(['false|1 · 50%', 'true|1 · 50%']))
  })

  it('takes the vote back and says so when the server refuses it', async () => {
    voteAnswer = async () => json({ error: 'This poll is closed' }, 409)
    await openDm()
    fireEvent.click(screen.getAllByRole('button', { name: /vote/ })[1]!)
    await screen.findByText(/did not save/i)
    expect(optionState()).toEqual(['false|1 · 100%', 'false|0'])
  })
})

describe('a tapped message alert', () => {
  function openDrawerOn(threadId: string, tab: 'dms' | 'huddle' = 'dms') {
    render(
      <CommsDrawer
        open
        onClose={vi.fn()}
        mode="overlay"
        leagues={[] as never}
        pageLeagueId={null}
        chimmyTokenCost={9}
        initialTab="league"
        userId="me"
        openRequest={{ seq: 1, tab, leagueId: null, threadId }}
      />,
    )
  }
  const activeTab = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? ''

  it('opens the drawer straight on that conversation', async () => {
    openDrawerOn('t1')
    await screen.findByText('u up')
    expect(activeTab()).toMatch(/DMs/)
  })

  it('finds a huddle that was filed under DMs, and opens it on the Huddle tab', async () => {
    openDrawerOn('g1', 'dms')
    await screen.findByText('huddle up')
    expect(activeTab()).toMatch(/Huddle/)
  })

  it('shows the list, not an error or a loop, for a conversation the reader is not in', async () => {
    openDrawerOn('gone')
    await screen.findByRole('button', { name: /Jordan/ })
    expect(activeTab()).toMatch(/DMs/)
    expect(document.querySelector('.af-cm-threadhead')).toBeNull()
  })

  it('does not bounce between tabs for an id that is neither a DM nor a huddle', async () => {
    openDrawerOn('ai1')
    await screen.findByRole('button', { name: /Jordan/ })
    expect(activeTab()).toMatch(/DMs/)
  })
})

describe('a GIF in a message', () => {
  const gif = { gif: { url: 'https://media.giphy.com/media/x/giphy.gif', previewUrl: 'https://media.giphy.com/media/x/200w.gif', title: 'touchdown' } }

  it('holds its room while loading and marks itself once the picture is in', () => {
    render(<RichMessage metadata={gif} />)
    const figure = document.querySelector('.af-cm-gif') as HTMLElement
    const img = figure.querySelector('img')!
    expect(img.getAttribute('src')).toBe(gif.gif.url)
    expect(figure.hasAttribute('data-loaded')).toBe(false)
    fireEvent.load(img)
    expect(figure.getAttribute('data-loaded')).toBe('true')
  })

  it('tries the smaller copy when the first will not load, then says so instead of leaving a hole', () => {
    render(<RichMessage metadata={gif} />)
    fireEvent.error(document.querySelector('.af-cm-gif img')!)
    expect(document.querySelector('.af-cm-gif img')!.getAttribute('src')).toBe(gif.gif.previewUrl)
    fireEvent.error(document.querySelector('.af-cm-gif img')!)
    expect(document.querySelector('.af-cm-gif')).toBeNull()
    expect(screen.getByRole('note').textContent).toMatch(/could not be loaded/i)
  })
})

describe('a poll card', () => {
  it('marks each option as a choice, shows the share beside the count, and says which is yours', () => {
    render(
      <RichMessage
        viewerUserId="me"
        onVote={vi.fn()}
        metadata={{ poll: { question: 'Q', allowMultiple: true, options: [{ id: 'a', text: 'One', votes: ['me', 'sam', 'jo'] }, { id: 'b', text: 'Two', votes: ['cara'] }, { id: 'c', text: 'Three', votes: [] }] } }}
      />,
    )
    const card = document.querySelector('.af-cm-poll') as HTMLElement
    expect(card.dataset.multi).toBe('true')
    expect(card.dataset.voted).toBe('true')
    expect(card.querySelectorAll('.af-cm-poll-mark')).toHaveLength(3)
    expect([...card.querySelectorAll('.af-cm-poll-n')].map((n) => n.textContent)).toEqual(['3 · 75%', '1 · 25%', '0'])
  })
})

describe('messages that arrive while you are reading', () => {
  const msg = (over: Partial<ChatListMessage> & { id: string }): ChatListMessage => ({
    authorId: 'sam',
    authorName: 'Sam',
    avatarUrl: null,
    body: 'hello',
    createdAt: T(0),
    parentMessageId: null,
    metadata: null,
    messageType: 'text',
    ...over,
  })
  const list = (messages: ChatListMessage[]) => (
    <ChatMessageList
      messages={messages}
      viewerId="me"
      label="Chat"
      reactionsFor={(m) => readReactions(m.metadata, 'me')}
      onToggleReaction={vi.fn()}
      onReply={vi.fn()}
      renderRich={() => null}
      nameForUserId={() => null}
    />
  )
  const fresh = () => [...document.querySelectorAll<HTMLElement>('.af-cm-row[data-fresh="true"]')].map((r) => r.dataset.messageId)

  it('come in with motion; the ones already there when you opened it do not', () => {
    const first = [msg({ id: 'a' }), msg({ id: 'b', createdAt: T(1) })]
    const { rerender } = render(list(first))
    expect(fresh()).toEqual([])

    rerender(list([...first, msg({ id: 'c', createdAt: T(2), body: 'new one' })]))
    expect(fresh()).toEqual(['c'])
  })

  it('your own message animates once: as it is sent, not again when the saved copy replaces it', () => {
    const first = [msg({ id: 'a' })]
    const { rerender } = render(list(first))

    rerender(list([...first, msg({ id: 'tmp-1', authorId: 'me', createdAt: T(1), pending: true })]))
    expect(fresh()).toEqual(['tmp-1'])

    rerender(list([...first, msg({ id: 'saved-1', authorId: 'me', createdAt: T(1) })]))
    expect(fresh()).toEqual([])
  })

  it('opening another conversation does not animate its whole history', () => {
    const { rerender } = render(list([msg({ id: 'a' })]))
    rerender(list([]))
    rerender(list([msg({ id: 'x' }), msg({ id: 'y', createdAt: T(1) })]))
    expect(fresh()).toEqual([])
  })
})
