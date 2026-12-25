import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

/** Huddle members and options, polls, GIFs that will not load, and failures, for somebody who reads AllFantasy in Spanish. */

const h = vi.hoisted(() => ({ language: 'es', toast: vi.fn() }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('sonner', () => ({ toast: { error: h.toast, info: vi.fn(), success: vi.fn(), message: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))

import { AttachmentPreview } from '@/app/dashboard/components/chat/AttachmentPreview'
import { ChatComposer } from '@/app/dashboard/components/chat/ChatComposer'
import { MentionAutocomplete } from '@/app/dashboard/components/chat/MentionAutocomplete'
import { PollComposer } from '@/app/dashboard/components/chat/PollComposer'
import { HuddleMembersSheet, HuddleOptionsSheet } from '@/components/core-app/comms/HuddleSheets'
import { MessagePoll } from '@/components/core-app/comms/MessagePoll'
import PeoplePicker from '@/components/core-app/comms/PeoplePicker'
import RichMessage from '@/components/core-app/comms/RichMessage'
import ThreadPanel from '@/components/core-app/comms/ThreadPanel'
import type { ViewerPoll } from '@/lib/chat-core/messagePolls'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { chatComposerMessages } from '@/lib/core-app/messages/chatComposer'
import { chatErrorText } from '@/lib/core-app/messages/chatErrors'
import { chatListMessages } from '@/lib/core-app/messages/chatList'
import { chatPollMessages } from '@/lib/core-app/messages/chatPoll'
import { huddleSheetMessages } from '@/lib/core-app/messages/huddleSheets'
import { missingMessages } from '@/lib/i18n/messages'
import { moderationMessages } from '@/lib/moderation/moderationMessages'

beforeEach(() => {
  h.language = 'es'
  h.toast.mockClear()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => vi.unstubAllGlobals())

const ENGLISH =
  /(?<!\p{L})(the|your|you|and|is|are|members?|people|rename|huddle|leave|leaving|stay|back|save|saving|saved|add|usernames|name|close|closes|closed|votes?|yet|pick|picks|anonymous|could not|loaded|loading|remove|attachment|poll|ask|option|multiple|answers|hide|who|cancel|create|suggestions|dismiss|everyone|private|message)(?!\p{L})/iu
function english(root: HTMLElement): string[] {
  const told = [...root.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a)))
  const seen: Array<string | null> = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) seen.push(walk.currentNode.textContent)
  return [...new Set([...seen, ...told].filter((x): x is string => Boolean(x) && ENGLISH.test(x!)))]
}

const people = [{ id: 'me', username: 'yo', displayName: null }, { id: 'u2', username: 'sam', displayName: 'Sam' }]
const never = () => new Promise<void>(() => {})

describe('a Huddle', () => {
  it('who is in it', () => {
    const { rerender } = render(<HuddleMembersSheet title="Los Bros" members={people} viewerId="me" loading={false} error={null} onClose={vi.fn()} />)
    const sheet = screen.getByRole('dialog', { name: 'Miembros de Los Bros' })
    expect(within(sheet).getByText('2 miembros')).toBeTruthy()
    expect(within(sheet).getByText('(tú)')).toBeTruthy()
    expect(english(sheet)).toEqual([])
    rerender(<HuddleMembersSheet title="Los Bros" members={null} viewerId="me" loading error="Could not load members: Forbidden." onClose={vi.fn()} />)
    expect(screen.getByRole('alert').textContent).toBe('No se pudieron cargar los miembros: no tienes acceso a este chat.')
    expect(english(sheet)).toEqual([])
  })

  it.each([
    ['Añadir personas', 'Nombres de usuario de AllFantasy, separados por comas', 'sam', 'Añadir'],
    ['Cambiar nombre del grupo', 'Nombre del grupo', 'Los Reyes', 'Guardar nombre'],
  ])('%s', async (open, label, typed, go) => {
    const fail = async () => {
      throw new Error('Nobody added: No valid participants supplied.')
    }
    render(<HuddleOptionsSheet title="Los Bros" onClose={vi.fn()} onShowMembers={vi.fn()} onAdd={fail} onRename={never} onLeave={never} />)
    const sheet = screen.getByRole('dialog', { name: 'Opciones de Los Bros' })
    expect(english(sheet)).toEqual([])
    fireEvent.click(within(sheet).getByRole('button', { name: open }))
    fireEvent.change(within(sheet).getByLabelText(label), { target: { value: typed } })
    expect(english(sheet)).toEqual([])
    fireEvent.click(within(sheet).getByRole('button', { name: go }))
    if (go === 'Añadir') expect((await within(sheet).findByRole('alert')).textContent).toBe('No se añadió a nadie: no se reconoció a ningún usuario.')
    else expect(within(sheet).getByText('Guardando…')).toBeTruthy()
    expect(english(sheet)).toEqual([])
  })

  it('leaving it', () => {
    render(<HuddleOptionsSheet title="Los Bros" onClose={vi.fn()} onShowMembers={vi.fn()} onAdd={never} onRename={never} onLeave={never} />)
    fireEvent.click(screen.getByText('Salir del grupo'))
    const sheet = screen.getByRole('dialog')
    expect(within(sheet).getByText('¿Salir de Los Bros?')).toBeTruthy()
    expect(within(sheet).getByText('Quedarme')).toBeTruthy()
    expect(english(sheet)).toEqual([])
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salir' }))
    expect(within(sheet).getByText('Saliendo…')).toBeTruthy()
  })

  it('one nobody named', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const body = String(url) === '/api/shared/chat/threads'
        ? { threads: [{ id: 't1', threadType: 'group', title: '', lastMessageAt: null, unreadCount: 0, memberCount: 3 }] }
        : { messages: [], members: people }
      return { ok: true, status: 200, json: async () => body } as Response
    }))
    render(<ThreadPanel kind="group" privacy="private" />)
    fireEvent.click(await screen.findByRole('button', { name: /3 personas/ }))
    fireEvent.click(await screen.findByLabelText('Opciones de conversación'))
    fireEvent.click(screen.getByText('Opciones del grupo'))
    expect(screen.getByRole('dialog', { name: 'Opciones de Este grupo' })).toBeTruthy()
  })
})

describe('polls and GIFs', () => {
  const poll = (over: Partial<ViewerPoll> = {}): ViewerPoll =>
    ({ question: 'Who wins?', options: [{ id: 'a', text: 'The Close One', count: 1, mine: true }, { id: 'b', text: 'Nobody', count: 0, mine: false }], totalVotes: 1, closesAt: null, closedByHand: false, allowMultiple: false, anonymous: false, resultsAfterClose: false, resultsHidden: false, prediction: null, ...over }) as ViewerPoll
  const total = () => document.querySelector('.af-cm-poll-tot')?.textContent

  it('counts votes', () => {
    const { rerender } = render(<MessagePoll poll={poll()} onVote={vi.fn()} onClose={vi.fn()} />)
    expect(total()).toBe('1 voto')
    expect(screen.getByRole('button', { name: 'The Close One, 1 voto, tu voto' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Nobody, 0 votos' })).toBeTruthy()
    expect(screen.getByText('Cerrar la encuesta')).toBeTruthy()
    // The question and the options are somebody's: as written.
    expect(screen.getByText('Who wins?')).toBeTruthy()
    rerender(<MessagePoll poll={poll({ totalVotes: 0 })} onVote={vi.fn()} />)
    expect(total()).toBe('Aún no hay votos')
    rerender(<MessagePoll poll={poll({ totalVotes: 12, closedByHand: true })} onVote={vi.fn()} />)
    expect(total()).toBe('12 votos · Cerrada')
    rerender(<MessagePoll poll={poll({ closesAt: new Date(Date.now() + 40 * 86_400_000).toISOString() })} onVote={vi.fn()} />)
    expect(total()).toMatch(/^1 voto · cierra: .+/)
  })

  it('a GIF that will not load', () => {
    render(<RichMessage metadata={{ gif: { url: 'https://media.giphy.com/media/x/giphy.gif', previewUrl: '', title: 'x' } }} />)
    fireEvent.error(document.querySelector('.af-cm-gif img')!)
    expect(screen.getByRole('note').textContent).toBe('No se pudo cargar el GIF')
  })

  it('making a poll, and what is waiting to be sent', () => {
    const { container, rerender } = render(<PollComposer onCreatePoll={vi.fn()} onCancel={vi.fn()} allowNoDeadline />)
    fireEvent.click(screen.getByText('+ Añadir opción'))
    expect(english(container)).toEqual([])
    rerender(
      <AttachmentPreview gif={null} attachments={[{ type: 'voice', url: '/a', duration: 4 }, { type: 'image', url: '/b' }] as never} poll={{ question: '¿Subo?' } as never} onRemoveGif={vi.fn()} onRemoveAttachment={vi.fn()} onRemovePoll={vi.fn()} />,
    )
    expect(screen.getByText('Nota de voz · 4 s')).toBeTruthy()
    expect(screen.getByText('Encuesta: ¿Subo?')).toBeTruthy()
    expect(english(container)).toEqual([])
  })

  it('who an @ can reach', () => {
    const { container } = render(
      <MentionAutocomplete
        suggestions={[
          { type: '@all', value: '@all', label: '@all', description: 'Notify everyone in this chat' },
          { type: '@chimmy', value: '@chimmy', label: '@chimmy', description: 'Private message to Chimmy (only you see this)' },
          { type: '@username', value: '@jo', label: '@jo', description: 'Player' },
        ] as never}
        onSelect={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    expect(english(container)).toEqual([])
    expect(screen.getByText('Avisa a todos en este chat')).toBeTruthy()
    // Somebody whose display name happens to be one of the app's words keeps it.
    expect(screen.getByText('Player')).toBeTruthy()
  })
})

describe('when something fails', () => {
  it('a message that did not send says why, and stays in the box', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response))
    render(<ChatComposer leagueId="" chatType="dm" onSend={async () => { throw new Error('Message too long') }} />)
    const box = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'hola' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('No se envió el mensaje (El mensaje es demasiado largo). Sigue en el cuadro.'))
    expect(box.value).toBe('hola')
  })

  it('a conversation that would not start, and what it says about who is on the list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ mates: [{ id: 'u2', username: 'sam', displayName: 'Sam', avatarUrl: null, sharedLeagues: ['Los Reyes', 'B', 'C'] }] }),
    }) as Response))
    const { container } = render(
      <PeoplePicker kind="dm" busy={false} onPickDm={vi.fn()} onSubmit={vi.fn()} error="A direct message is one-to-one. Start a group for more than two people." />,
    )
    expect(screen.getByRole('alert').textContent).toBe('Un mensaje directo es entre dos personas. Para más de dos, crea un grupo.')
    fireEvent.focus(screen.getByRole('combobox'))
    expect(await screen.findByText('Los Reyes y 2 más')).toBeTruthy()
    expect(english(container)).toEqual([])
  })

  it('every failure these screens can throw has Spanish', () => {
    const files = ['ThreadPanel', 'LeagueConversation', 'HuddleSheets', 'ChatMessageList', 'readFailure']
      .map((f) => `components/core-app/comms/${f}${f === 'readFailure' ? '.ts' : '.tsx'}`)
      .concat('components/app/draft-room/DraftChatPanel.tsx', 'components/moderation/MessageModerationMenu.tsx', 'components/mock-draft/MockDraftChatPanel.tsx')
    const said = files.flatMap((f) => {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8')
      return [
        ...src.matchAll(/new Error\((?:data\.error \?\? )?(['"])(.+?)\1\)/g),
        ...src.matchAll(/(?:: |\|\| |return )(['"])((?:Could not|Couldn't|Reaction|Vote|Message not|Unable|It took|Check your|Not |Report not)[^'"\n]*(?:'t[^'"\n]*)?)\1/g),
        ...src.matchAll(/hatFailure\(res, (['"]).+?\1, (['"])(.+?)\2\)/g),
        ...src.matchAll(/failure\(res, (['"]).+?\1, (['"])(.+?)\2\)/g),
      ].map((m) => m[m.length - 1]!)
    }).filter((x) => x !== 'list not read' && coreUiCopy(x, 'es') === x)
    expect(new Set(said).size).toBeGreaterThan(25)
    expect([...new Set(said)].filter((x) => chatErrorText(x, 'es') === x)).toEqual([])
    for (const x of said) expect(chatErrorText(x, 'en')).toBe(x)
  })

  it.each([
    ['Reaction did not save — server said 500.', 'No se guardó la reacción: el servidor respondió 500.'],
    ['Vote did not save — you cannot react in this league.', 'No se guardó tu voto: no puedes reaccionar en esta liga.'],
    ["Could not load this league's chat. It took too long to load. Try again.", 'No se pudo cargar el chat de esta liga. Tardó demasiado en cargar. Inténtalo de nuevo.'],
    ['Not renamed: Unauthorized.', 'No se cambió el nombre: vuelve a iniciar sesión.'],
    // A reason nobody has translated still gets through.
    ['Report not sent: Moderation is on fire.', 'No se envió el reporte: Moderation is on fire.'],
    ['Something else entirely', 'Something else entirely'],
  ])('%s', (english, spanish) => expect(chatErrorText(english, 'es')).toBe(spanish))
})

it.each([
  ['the conversation', chatListMessages],
  ['polls', chatPollMessages],
  ['Huddles', huddleSheetMessages],
  ['the message box', chatComposerMessages],
  ['reports', moderationMessages],
])('%s: every line has a translation', (_name, catalog) => expect(missingMessages(catalog as never, 'es')).toEqual([]))
