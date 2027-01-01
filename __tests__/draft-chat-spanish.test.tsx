import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

/** The draft room's chat for somebody who reads AllFantasy in Spanish. The English is pinned by draft-chat-panel-conversation. */

const h = vi.hoisted(() => ({ language: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/league/L1/draft',
  useSearchParams: () => new URLSearchParams(),
}))

import { DraftChatPanel as Shell } from '@/app/draft/components/DraftChatPanel'
import { DraftChatDock } from '@/components/app/draft-room/DraftChatDock'
import { DraftChatPanel, type DraftChatMessage, type DraftChatPanelProps } from '@/components/app/draft-room/DraftChatPanel'
import { MockDraftChatPanel } from '@/components/mock-draft/MockDraftChatPanel'
import { draftChatMessages } from '@/lib/draft-room/draftChatMessages'
import { describeDraftPickTrade } from '@/lib/draft-room/postDraftRoomEventChat'
import { setAppIntlLanguage } from '@/lib/i18n/appLocale'
import { missingMessages } from '@/lib/i18n/messages'


const at = (min: number) => new Date(Date.now() - (60 - min) * 60_000).toISOString()
const wire = (over: Partial<DraftChatMessage> & { id: string }): DraftChatMessage =>
  ({ from: 'Sam', text: 'hola', at: at(0), messageType: 'text', messageCategory: 'USER_MESSAGE', sourceContext: 'draft_room', syncToLeagueChat: false, senderUserId: 'sam', reactions: [], metadata: null, ...over }) as DraftChatMessage

const MESSAGES: DraftChatMessage[] = [
  wire({ id: 'm1', text: 'Start the trash talk, your team is empty', reactions: [{ emoji: '🔥', count: 1, userIds: ['me'] }], metadata: { reactions: [{ emoji: '🔥', count: 1, userIds: ['me'] }] } }),
  wire({ id: 'm2', from: 'Me', senderUserId: 'me', text: 'nah', at: at(20), metadata: { editedAt: at(21) } }),
  wire({ id: 'gone', from: 'Jo', senderUserId: 'jo', text: '', at: at(22), metadata: { deletedAt: at(23) } }),
  wire({
    id: 'p1', from: 'Draft room', text: 'pick', at: at(24), messageType: 'draft_pick', messageCategory: 'SYSTEM_PICK_NOTIFICATION', isDraftPickEvent: true,
    draftPickMeta: { playerName: 'Bijan Robinson', position: 'RB', rosterDisplayName: 'Los Reyes', pickedAt: at(24), overall: 1, pickLabel: '1.01', round: 1, roundSlot: 1, playerId: 'x', nflTeam: 'ATL', headshotUrl: null, teamLogoUrl: null, aiManager: true, autoPickReason: 'First available player from your queue.' },
  } as Partial<DraftChatMessage> & { id: string }),
  wire({ id: 'e1', at: at(25), senderUserId: 'sam', draftRoomEvent: describeDraftPickTrade({ proposerName: 'Los Reyes', receiverName: 'Los Lobos', giveRound: 2, receiveRound: 3 }) } as Partial<DraftChatMessage> & { id: string }),
  wire({ id: 'poll', text: '📊 ¿Subo?', at: at(26), metadata: { poll: { question: '¿Subo?', options: [{ id: 'y', text: 'Sí', votes: ['sam'] }, { id: 'n', text: 'No', votes: [] }], allowMultiple: true, anonymous: true } } }),
  wire({ id: 'b1', from: 'Comi', senderUserId: 'comi', text: 'cinco minutos', at: at(27), isBroadcast: true } as Partial<DraftChatMessage> & { id: string }),
  wire({ id: 'ai-copilot-prep-1', from: 'Copiloto del draft', text: 'Tu pick llega pronto', at: at(28), messageType: 'copilot_prepare', messageCategory: 'AI_MESSAGE', isAiSuggestion: true, senderUserId: null, aiMetadata: { confidence: 0.8 } } as Partial<DraftChatMessage> & { id: string }),
]

let fetchMock: ReturnType<typeof vi.fn>
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
let refuse: { status: number; body: unknown } | null
let mockMessages: unknown[]
beforeEach(() => {
  h.language = 'es'
  // What the language switch does in the browser: dates and times follow it.
  setAppIntlLanguage('es')
  refuse = null
  mockMessages = []
  Element.prototype.scrollIntoView = vi.fn()
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (init?.method && init.method !== 'GET' && refuse) return json(refuse.body, refuse.status)
    if (u.includes('/typing')) return json({ typing: [{ userId: 'jo', name: 'Jo' }] })
    if (u.startsWith('/api/mock-draft/')) return json({ messages: mockMessages, viewerUserId: 'me' })
    if (u.startsWith('/api/draft/chat/history')) return json({ messages: [{ id: 's1', authorUserId: 'sam', authorDisplayName: 'Sam', message: 'hola', type: 'text', createdAt: at(1) }] })
    if (u.startsWith('/api/app/leagues/L1/chat')) return json({ viewerUserId: 'me', presence: [], includeDraft: false, draft: { live: true, status: 'in_progress', href: '/x' }, messages: [] })
    return json({ status: 'ok' })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  setAppIntlLanguage('en')
  vi.unstubAllGlobals()
})

const panel = (over: Partial<DraftChatPanelProps> = {}) =>
  render(<DraftChatPanel messages={MESSAGES} onSend={vi.fn()} leagueId="L1" leagueName="Los Bros" currentUserId="me" isCommissioner onBroadcast={vi.fn()} onAiSuggestionClick={vi.fn()} {...over} />)

/** Every word on screen plus what a screen reader is told, without what people wrote. */
function everyWord(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement
  copy.querySelectorAll('.af-cm-bubble-text').forEach((e) => e.remove())
  const told = [...copy.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a))).filter(Boolean)
  const seen: string[] = []
  const walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) seen.push(walk.currentNode.textContent ?? '')
  return [...seen, ...told].join('\n')
}
const ENGLISH =
  /(?<!\p{L})(the|your|you|and|is|are|chat is|talk|quiet|open|show|close|closed|which|picks? yet|no votes|votes?|round|overall|commissioner|league|messages?|dismiss|cancel|reply|replying|edit|edited|deleted|press|enter for|actions?|react|reactions?|remove|more|only|confidence|helper|prep|queue|live|linked|yesterday|today|typing|someone|player|team|latest|jump|report|block|copy|send|save|user|collapse|expand|loading|trade|sent|people)(?!\p{L})/iu

/** The lines that still have English in them, so a failure names them. */
const english = (root: HTMLElement) => [...new Set(everyWord(root).split('\n').filter((line) => ENGLISH.test(line)))]

describe('the draft room', () => {
  it('leaves no English on the screen, or for a screen reader', async () => {
    const { container } = panel()
    await screen.findByText('Jo está escribiendo…')
    expect(english(container)).toEqual([])
  })

  it('the hunt for English can find some', async () => {
    h.language = 'en'
    setAppIntlLanguage('en')
    const { container } = panel()
    await screen.findByText('Jo is typing…')
    expect(english(container).length).toBeGreaterThan(20)
  })

  it('never touches what people write, even when it is the app’s own English', () => {
    panel()
    expect(screen.getByText('Start the trash talk, your team is empty')).toBeTruthy()
  })

  it('picks, trades and polls', () => {
    panel()
    expect(screen.getByTestId('draft-chat-round-divider').textContent).toBe('Ronda 1')
    expect(screen.getByTestId('draft-chat-pick-auto-reason').textContent).toBe('El primer jugador disponible de tu cola.')
    const trade = screen.getByTestId('draft-chat-trade-event')
    expect(within(trade).getByText('Intercambio de picks')).toBeTruthy()
    expect(within(trade).getByText('Los Reyes envió su pick de la ronda 2 a Los Lobos por un pick de la ronda 3.')).toBeTruthy()
    expect(document.querySelector('.af-cm-poll-tot')?.textContent).toBe('1 voto · elige todas las que quieras · los votos son anónimos')
    expect(screen.getByText('Cerrar la encuesta')).toBeTruthy()
    expect(within(document.querySelector('[data-message-id="b1"]') as HTMLElement).getByText('Comisionado')).toBeTruthy()
  })

  it('names the day and the time of day in Spanish', ({ onTestFinished }) => {
    // Exercise a recent weekday in the same year, even on January 1.
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => { vi.useRealTimers() })
    vi.setSystemTime(new Date(2026, 9, 15, 12))
    const day = new Date(Date.now() - 3 * 86_400_000)
    panel({ messages: [wire({ id: 'old', at: day.toISOString() })] })
    const weekday = day.toLocaleDateString('es', { weekday: 'long' })
    expect(document.querySelector('.af-cm-day')?.textContent).toBe(weekday)
    expect(document.querySelector('time')?.textContent?.startsWith(weekday.slice(0, 3))).toBe(true)
  })

  it('pick and trade cards tell the time the way the messages around them do', () => {
    const early = new Date()
    early.setHours(0, 33, 0, 0)
    const [pick, trade] = [MESSAGES.find((m) => m.id === 'p1')!, MESSAGES.find((m) => m.id === 'e1')!]
    panel({ messages: [wire({ id: 'near', at: early.toISOString() }), { ...pick, draftPickMeta: { ...pick.draftPickMeta!, pickedAt: early.toISOString() } } as DraftChatMessage, { ...trade, at: early.toISOString() }] })
    const clock = document.querySelector('[data-message-id="near"] time')!.textContent!
    expect(clock).toMatch(/^12:33\s?a\.\s?m\.$/)
    expect(screen.getByTestId('draft-chat-trade-event').textContent).toContain(clock)
    expect(document.querySelector('[data-message-id="p1"], [data-testid="draft-chat-pick-card"]')?.textContent ?? document.body.textContent).toContain(clock)
    expect(document.body.textContent).not.toMatch(/(^|\D)0:33/)
  })

  it('an empty room, one with no picks, and one that is paused', () => {
    const { rerender } = panel({ messages: [] })
    expect(screen.getByText('Qué silencio. Lanza la primera provocación.')).toBeTruthy()
    fireEvent.click(screen.getByTestId('draft-chat-filter-picks'))
    expect(screen.getByText('Aún no hay picks.')).toBeTruthy()
    rerender(<DraftChatPanel messages={[]} onSend={vi.fn()} disabled />)
    expect(screen.getByText('El chat está en pausa.')).toBeTruthy()
  })

  it('the league side of the switch', async () => {
    const { container } = panel()
    fireEvent.click(screen.getByTestId('draft-chat-view-league'))
    expect(await screen.findByText('Nadie ha dicho nada todavía.')).toBeTruthy()
    expect(screen.getByTestId('draft-chat-subtitle').textContent).toBe('Publicas en el chat de Los Bros: lo ve toda la liga.')
    expect(english(container)).toEqual([])
  })

  it('a message’s own actions, reporting and blocking', async () => {
    panel()
    fireEvent.keyDown(document.querySelector('[data-message-id="m1"] [role="article"]')!, { key: 'Enter' })
    const sheet = screen.getByRole('dialog', { name: 'Acciones para el mensaje de Sam' })
    expect(english(sheet)).toEqual(['Start the trash talk, your team is empty'])
    fireEvent.click(within(sheet).getByText('Reportar mensaje'))
    expect(within(sheet).getByText('¿Reportar el mensaje de Sam?')).toBeTruthy()
    expect(within(sheet).getAllByRole('option').map((o) => o.textContent)).toContain('Acoso o intimidación')
    refuse = { status: 503, body: { error: 'Messages are temporarily unavailable. Try again in a moment.' } }
    fireEvent.click(within(sheet).getByText('Enviar reporte'))
    expect((await within(sheet).findByRole('alert')).textContent).toBe('No se envió el reporte: los mensajes no están disponibles por ahora. Inténtalo de nuevo en un momento.')
    fireEvent.click(within(sheet).getByText('Cancelar'))
    fireEvent.click(within(sheet).getByText('Bloquear a Sam'))
    expect(within(sheet).getByText('No verás sus mensajes y no podrá escribirte en privado.')).toBeTruthy()
  })

  it('a vote that did not save, and a message that did not send', async () => {
    const { rerender } = panel()
    refuse = { status: 500, body: {} }
    fireEvent.click(document.querySelector('[data-message-id="poll"] .af-cm-poll-btn')!)
    expect((await screen.findByRole('alert')).textContent).toContain('No se guardó tu voto: el servidor respondió 500.')
    rerender(<DraftChatPanel messages={[]} onSend={vi.fn()} leagueId="L1" sendError="Could not send message. Check your connection and try again." />)
    fireEvent.click(screen.getByLabelText('Cerrar el aviso de error'))
    expect(screen.getByRole('alert').textContent).toContain('No se pudo enviar el mensaje. Revisa tu conexión e inténtalo de nuevo.')
  })

  it('the bar over it on a laptop', () => {
    render(<DraftChatDock messages={[]} onSend={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('Contraer el chat'))
    expect(screen.getByLabelText('Desplegar el chat')).toBeTruthy()
  })

  it('every line has a translation', () => expect(missingMessages(draftChatMessages, 'es')).toEqual([]))
})

describe('the smaller draft chats', () => {
  it('a mock draft', async () => {
    mockMessages = [{ id: 'k1', userId: 'jo', displayName: null, content: 'the best', createdAt: at(1) }]
    render(<MockDraftChatPanel draftId="D1" />)
    expect(await screen.findByText('Usuario:')).toBeTruthy()
    expect(screen.getByText('Chat del simulacro (aparte)')).toBeTruthy()
    expect((screen.getByTestId('mock-draft-chat-input') as HTMLInputElement).placeholder).toBe('Mensaje...')
    fireEvent.click(await screen.findByLabelText('Opciones del mensaje de esta persona'))
    const menu = screen.getByRole('dialog')
    expect(english(menu)).toEqual([])
    fireEvent.click(within(menu).getByText('Reportar mensaje'))
    expect(english(menu)).toEqual([])
    fireEvent.click(within(menu).getByText('Enviar reporte'))
    expect(await within(menu).findByText('Reporte enviado. Revisamos los reportes en menos de 24 horas.')).toBeTruthy()
  })

  it('the draft shell', async () => {
    const { container } = render(<Shell sessionId="S1" mode="live" viewerId="me" />)
    await waitFor(() => expect(screen.getByText('Sam:')).toBeTruthy())
    expect(english(container)).toEqual([])
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeTruthy()
  })
})
