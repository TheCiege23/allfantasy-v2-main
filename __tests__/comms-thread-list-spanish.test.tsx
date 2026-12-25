import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const lang = vi.hoisted(() => ({ value: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: lang.value }) }))

import {
  formatLastActive,
  formatThreadTime,
  isActiveNow,
  ThreadListRow,
  threadRowPreview,
  type ThreadRowThread,
} from '@/components/core-app/comms/ThreadListRow'
import { messageLabelEs } from '@/lib/chat-core/messageLabel'
import { chatThreadMessages } from '@/lib/core-app/messages/chatThreads'
import { missingMessages } from '@/lib/i18n/messages'

/** The Huddle and DM lists for somebody who reads AllFantasy in Spanish. */

const NOW = new Date(2026, 8, 25, 15, 0, 0)
const MIN = 60_000
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const at = (d: Date) => d.toISOString()

beforeEach(() => { lang.value = 'es' })
afterEach(cleanup)

const row = (context: ThreadRowThread['context'], over: Partial<ThreadRowThread> = {}): ThreadRowThread =>
  ({ id: 't1', threadType: 'dm', title: 'Sam', lastMessageAt: ago(5 * MIN), unreadCount: 0, memberCount: 2, context, ...over })
const text = (thread: ThreadRowThread) => render(<ThreadListRow thread={thread} now={NOW} onOpen={() => {}} />).container.textContent

describe('times', () => {
  it('reads the way Spanish does', () => {
    expect(formatThreadTime(ago(1000), NOW, 'es')).toBe('ahora')
    expect(formatThreadTime(ago(5 * MIN), NOW, 'es')).toBe('5 min')
    expect(formatThreadTime(ago(3 * 60 * MIN), NOW, 'es')).toBe('3 h')
    expect(formatThreadTime(at(new Date(2026, 8, 22, 9)), NOW, 'es')).toBe('mar')
    expect(formatThreadTime(at(new Date(2026, 8, 12, 9)), NOW, 'es')).toBe('12 sep')
    expect(formatThreadTime(at(new Date(2025, 8, 12, 9)), NOW, 'es')).toBe('12 sep 2025')
  })

  it('says when somebody was last here', () => {
    expect(formatLastActive(ago(MIN), NOW, 'es')).toBe('Activo ahora')
    expect(formatLastActive(ago(12 * MIN), NOW, 'es')).toBe('Activo hace 12 min')
    expect(formatLastActive(ago(3 * 60 * MIN), NOW, 'es')).toBe('Activo hace 3 h')
    expect(formatLastActive(ago(30 * 60 * MIN), NOW, 'es')).toBe('Activo ayer')
    expect(formatLastActive(ago(3 * 24 * 60 * MIN), NOW, 'es')).toBe('Activo hace 3 d')
    expect(formatLastActive(ago(9 * 24 * 60 * MIN), NOW, 'es')).toBeNull()
  })
})

describe('the row', () => {
  it('🛑 the green dot does not depend on the language', () => {
    expect(isActiveNow(ago(MIN), NOW)).toBe(true)
    expect(isActiveNow(ago(40 * MIN), NOW)).toBe(false)
    expect(isActiveNow(null, NOW)).toBe(false)
    for (const language of ['en', 'es']) {
      lang.value = language
      const { container, unmount } = render(<ThreadListRow thread={row({ otherLastActiveAt: ago(MIN) })} now={NOW} onOpen={() => {}} />)
      expect(container.querySelector('.af-cm-dmrow-presence')).toBeTruthy()
      unmount()
    }
  })

  it('an empty, muted, unread conversation with somebody here now', () => {
    expect(text(row({ isMuted: true, otherLastActiveAt: ago(MIN) }, { unreadCount: 3 })))
      .toBe('SSam (activo ahora)Silenciada5 minAún no hay mensajes3 sin leer')
    expect(screen.getByTitle('Silenciada')).toBeTruthy()
  })

  it('your own message, sent and seen', () => {
    expect(text(row({ lastMessagePreview: 'nos vemos', lastMessageMine: true }))).toContain('EnviadoTú: nos vemos')
    cleanup()
    expect(text(row({ lastMessagePreview: 'nos vemos', lastMessageMine: true, lastMessageSeen: true }))).toContain('VistoTú: nos vemos')
  })

  it('a huddle nobody named', () => {
    expect(text(row(null, { threadType: 'group', title: '', memberCount: 4 }))).toContain('4 personas')
  })

  it("translates the app's own label, never what a person wrote", () => {
    expect(threadRowPreview({ lastMessagePreview: 'Photo', lastMessagePreviewEs: 'Foto', lastMessageMine: true }, 'es')).toBe('Tú: Foto')
    // Somebody typed the word: the server sends no Spanish for it.
    expect(threadRowPreview({ lastMessagePreview: 'Photo', lastMessagePreviewEs: null }, 'es')).toBe('Photo')
    expect(threadRowPreview({ lastMessagePreview: 'Photo', lastMessagePreviewEs: 'Foto' }, 'en')).toBe('Photo')
  })

  it('stays in English for everyone else', () => {
    lang.value = 'en'
    expect(text(row({ isMuted: true, otherLastActiveAt: ago(MIN) }, { unreadCount: 3 })))
      .toBe('SSam (active now)Muted5mNo messages yet3 unread')
  })

  it('every line has a translation, and only the app’s own labels do', () => {
    expect(missingMessages(chatThreadMessages, 'es')).toEqual([])
    expect(messageLabelEs('Poll')).toBe('Encuesta')
    expect(messageLabelEs('see you at 8')).toBeNull()
    expect(messageLabelEs(null)).toBeNull()
  })
})
