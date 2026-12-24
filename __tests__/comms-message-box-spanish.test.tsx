import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

/** The hint in the message box, and the words around it, in the reader's language. */

const h = vi.hoisted(() => ({ language: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/league/L1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

import { ChatComposer } from '@/app/dashboard/components/chat/ChatComposer'
import { LeagueConversation } from '@/components/core-app/comms/LeagueConversation'
import { chatPrivacyMessages } from '@/components/core-app/comms/privacyCopy'
import ThreadPanel from '@/components/core-app/comms/ThreadPanel'
import { missingMessages } from '@/lib/i18n/messages'

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
let thread: Record<string, unknown>
let messages: unknown[]

beforeEach(() => {
  h.language = 'es'
  thread = { id: 't1', threadType: 'dm', title: 'Jordan', lastMessageAt: null, unreadCount: 0, memberCount: 2, context: { otherLastActiveAt: new Date(Date.now() - 60_000).toISOString() } }
  messages = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    if (u === '/api/shared/chat/threads') return json({ threads: [thread] })
    if (u.startsWith('/api/shared/chat/threads/t1/messages')) return json({ messages })
    return json({ messages: [] })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const box = () => screen.getByRole('textbox') as HTMLTextAreaElement

describe('in Spanish', () => {
  it('a DM: the hint, when they were last here, and the welcome', async () => {
    render(<ThreadPanel kind="dm" privacy="private" />)
    fireEvent.click(await screen.findByRole('button', { name: /Jordan/ }))
    expect(await screen.findByText('Aún no hay mensajes.')).toBeTruthy()
    expect(screen.getByText('Nadie fuera de esta conversación puede leer lo que envíes aquí.')).toBeTruthy()
    expect(box().placeholder).toBe('Mensaje para Jordan…')
    expect(screen.getByRole('button', { name: '‹ Mensajes' })).toBeTruthy()
    // The status sits UNDER the name: beside it, a longer one left the name a letter or two per line.
    const who = document.querySelector('.af-cm-threadwho')!
    expect(Array.from(who.children).map((c) => c.textContent)).toEqual(['Jordan', 'Activo ahora'])
    const here = screen.getByText('Activo ahora')
    expect(here.getAttribute('data-now')).toBe('true')
    expect(here.getAttribute('title')).toBe('La última vez que tuvo una conversación abierta en AllFantasy')
  })

  it('a huddle nobody named', async () => {
    thread = { ...thread, threadType: 'group', title: '', memberCount: 4 }
    const { container } = render(<ThreadPanel kind="group" privacy="private" />)
    fireEvent.click(await screen.findByRole('button', { name: /4 personas/ }))
    expect(await screen.findByText('Aún no hay mensajes.')).toBeTruthy()
    expect(container.querySelector('.af-cm-threadtitle')?.textContent).toContain('4 personas')
    expect(box().placeholder).toBe('Mensaje para este grupo…')
  })

  it('answering somebody', async () => {
    messages = [{ id: 'd1', senderUserId: 'jordan', senderName: 'Jordan', body: 'u up', createdAt: new Date().toISOString(), messageType: 'text' }]
    const { container } = render(<ThreadPanel kind="dm" privacy="private" />)
    fireEvent.click(await screen.findByRole('button', { name: /Jordan/ }))
    fireEvent.keyDown((await screen.findByText('u up', { selector: '.af-cm-bubble-text' })).closest('[role="article"]')!, { key: 'Enter' })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^(Reply|Responder)/ }))
    const bar = container.querySelector('.af-cm-replybar') as HTMLElement
    expect(bar.textContent).toContain('Respondiendo a Jordan')
    expect(within(bar).getByRole('button', { name: 'Cancelar respuesta' })).toBeTruthy()
  })

  it('a league, and a box given no hint of its own', () => {
    const one = render(<LeagueConversation leagueId="L1" leagueName="Los Reyes" />)
    expect(box().placeholder).toBe('Mensaje para Los Reyes…')
    one.unmount()
    const nameless = render(<LeagueConversation leagueId="L1" />)
    expect(box().placeholder).toBe('Mensaje para la liga…')
    nameless.unmount()
    render(<ChatComposer leagueId="L1" onSend={async () => {}} />)
    expect(box().placeholder).toBe('Mensaje para la liga...')
  })
})

it('says who can read a conversation, in both languages', () => {
  expect(missingMessages(chatPrivacyMessages, 'es')).toEqual([])
  expect(chatPrivacyMessages.es.dm).toMatch(/^Los mensajes de AllFantasy son independientes de los de Sleeper y ESPN\./)
  expect(chatPrivacyMessages.es.huddle).toMatch(/^Conversación grupal privada\./)
})

it('stays in English for everyone else', () => {
  h.language = 'en'
  const one = render(<LeagueConversation leagueId="L1" leagueName="The Kings" />)
  expect(box().placeholder).toBe('Message The Kings…')
  one.unmount()
  render(<ChatComposer leagueId="L1" onSend={async () => {}} />)
  expect(box().placeholder).toBe('Message league...')
})
