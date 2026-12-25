import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

/**
 * A weekly recap on screen, in Spanish, in both chats that draw one. Its award cards and its share button read the
 * stored English; the bubble shows the rest of it translated. Translate first and the cards find no awards, so each
 * award would be a plain line and nothing could be shared.
 */

const h = vi.hoisted(() => ({ language: 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/league/L1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

import { LeagueChatInPanel } from '@/app/dashboard/components/LeagueChatInPanel'
import { LeagueConversation } from '@/components/core-app/comms/LeagueConversation'
import { hasEnglish } from '../helpers/englishLeft'

const RECAP = [
  '📺 Week 8 recap — Los Domingos (2026)',
  '',
  '🏆 Weekly awards',
  '  🚀 Boom of the week: Los Lobos, 168.1',
  '  😅 Narrow escape: Cold Feet over Taco Tuesday by 0.4',
  '',
  '🎙 My call',
  '  Cold Feet got past Taco Tuesday by 0.4. Survive and advance.',
  '',
  'Every number here comes from your real matchups. The full records book is in the Legacy tab.',
].join('\n')
const ROW = {
  id: 'm9', authorId: null, authorName: 'Chimmy', authorAvatarUrl: null, messageType: 'system', source: null, parentMessageId: null, text: RECAP,
  createdAt: '2026-11-03T14:00:00.000Z', metadata: { chimmy: true, chimmyMoment: { v: 1, kind: 'weekly_awards' }, weeklyRecap: true, season: '2026', week: 8 },
}
const NAMES = ['Los Domingos', 'Los Lobos', 'Cold Feet', 'Taco Tuesday']
const share = vi.fn(async (_data: { text: string }) => undefined)

beforeEach(() => {
  h.language = 'es'
  share.mockClear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    const body = u.includes('/api/leagues/join') ? { inviteLink: 'https://allfantasy.ai/join?code=A' }
      : u.includes('/api/league/chat') || /\/leagues\/L1\/chat\?/.test(u) ? { messages: [ROW] } : {}
    return new Response(JSON.stringify(body), { status: 200 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const CHATS: Array<[string, () => React.ReactElement, string]> = [
  ['the league chat', () => <LeagueConversation leagueId="L1" leagueName="Los Domingos" />, '[data-message-id="m9"] .af-cm-chimmy-text'],
  ['the league page’s panel', () => <LeagueChatInPanel selectedLeague={{ id: 'L1', name: 'Los Domingos', leagueVariant: null } as never} userId="me" onAskChimmy={() => {}} />, '[data-chimmy="true"] .whitespace-pre-wrap'],
]

describe.each(CHATS)('a weekly recap in %s', (_where, chat, bubble) => {
  it('the cards still draw, and the bubble is in Spanish without the awards the cards carry', async () => {
    const { container } = render(chat())
    const cards = within(await screen.findByRole('list', { name: 'Premios de la semana 8' })).getAllByRole('listitem')
    expect(cards.map((c) => c.textContent)).toEqual([expect.stringContaining('Los Lobos'), expect.stringContaining('a Taco Tuesday')])
    const text = container.querySelector(bubble)!.textContent!
    expect(text).toContain('📺 Resumen de la semana 8: Los Domingos (2026)')
    expect(text).toContain('Cold Feet superó a Taco Tuesday por 0.4. Sobrevivir y seguir.')
    expect(text).not.toContain('Explosión de la semana')
    expect(hasEnglish(text, NAMES), text).toBe(false)
  })

  it('what is shared is the whole recap in Spanish, without the line about a tab outsiders cannot open', async () => {
    render(chat())
    fireEvent.click(await screen.findByRole('button', { name: /Compartir con tu liga/ }))
    await waitFor(() => expect(share).toHaveBeenCalled())
    const { text } = share.mock.calls[0]![0]
    expect(text).toContain('  🚀 Explosión de la semana: Los Lobos, 168.1')
    expect(text).toContain('Entra al chat de nuestra liga y recibe el resumen de la próxima semana: https://allfantasy.ai/join?code=A&src=recap')
    expect(text).not.toContain('Legacy')
    expect(hasEnglish(text.replace(/https:\S+/, ''), NAMES), text).toBe(false)
  })

  it('an English reader’s is as it was', async () => {
    h.language = 'en'
    const { container } = render(chat())
    await screen.findByRole('list', { name: 'Week 8 awards' })
    expect(container.querySelector(bubble)!.textContent).toContain('📺 Week 8 recap — Los Domingos (2026)')
    expect(container.querySelector(bubble)!.textContent).not.toContain('Boom of the week')
  })
})
