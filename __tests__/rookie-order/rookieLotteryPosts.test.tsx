import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { ChatMessageList, type ChatListMessage } from '@/components/core-app/comms/ChatMessageList'
import { commissionerNote } from '@/lib/commissioner/commissionerNote'
import { leaguePostText } from '@/lib/league-chat/leaguePostText'
import { lotteryResultsPost, lotterySchedulePost } from '@/lib/rookie-order/rookieLotteryPosts'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))
const reader = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => {
  const real = await original<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...real, useOptionalLanguage: () => ({ ...real.defaultLanguageValue, language: reader.language }) }
})
afterEach(cleanup)

const url = 'https://www.allfantasy.ai/league/abc/rookie-lottery?season=2028'
const lottery = { actionHref: url, rookieLotterySeason: 2028 }
const results = lotteryResultsPost(2028, [
  { slot: '1.01', team: 'Test Team 4', balls: 'ball 6' }, { slot: '1.02', team: 'Los (ball 3) Bravos', balls: 'ball 12' }, { slot: '1.03', team: 'Old Draw', balls: '1, 4, 9, 12' },
], url)

describe('rookie lottery chat posts', () => {
  it('keeps the English the league already reads', () => {
    expect(results.split('\n')).toEqual([
      'The 2028 rookie draft lottery is final.', '1.01 Test Team 4 (ball 6)', '1.02 Los (ball 3) Bravos (ball 12)', '1.03 Old Draw (1, 4, 9, 12)', `Full order and replay: ${url}`,
    ])
    for (const language of ['en', undefined, null]) expect(leaguePostText(results, lottery, language)).toBe(results)
  })

  it('reads the results in Spanish without touching a team name', () => {
    expect(leaguePostText(results, lottery, 'es').split('\n')).toEqual([
      'El sorteo del draft de novatos 2028 ha terminado.', '1.01 Test Team 4 (bola 6)', '1.02 Los (ball 3) Bravos (bola 12)', '1.03 Old Draw (1, 4, 9, 12)', `Orden completo y repetición: ${url}`,
    ])
  })

  it('reads both schedule posts in Spanish, with the same time and link', () => {
    expect(leaguePostText(lotterySchedulePost(2028, '2028-01-09T01:30:00.000Z', url), lottery, 'es'))
      .toBe(`El sorteo del draft de novatos 2028 es el 9 de enero de 2028 a las 01:30 UTC. Mira tu hora local, tus bolas y tus probabilidades en la sala del sorteo: ${url}`)
    expect(leaguePostText(lotterySchedulePost(2028, null, url), lottery, 'es'))
      .toBe(`El sorteo del draft de novatos 2028 está pendiente de una nueva hora. Sala del sorteo: ${url}`)
  })

  it('never touches what a member typed or an edited post', () => {
    expect(leaguePostText(results, null, 'es')).toBe(results)
    expect(leaguePostText(results, { rookieLotterySeason: 'x' }, 'es')).toBe(results)
    expect(leaguePostText('We redraw tomorrow', lottery, 'es')).toBe('We redraw tomorrow')
  })
})

describe('the league chat', () => {
  const base = { authorId: 'boss', authorName: 'Boss', avatarUrl: null, createdAt: '2028-01-09T01:30:00.000Z', parentMessageId: null }
  const changes = [{ field: 'Bench slots', oldValue: '5', newValue: '7' }]
  const messages: ChatListMessage[] = [
    { ...base, id: 'n', body: commissionerNote('Devy Settings', changes), messageType: 'text', metadata: { isSystemMessage: true, category: 'Devy Settings', changes } },
    { ...base, id: 'a', body: results, messageType: 'system', metadata: lottery },
    { ...base, id: 'b', body: 'The 2028 rookie draft lottery is final.', messageType: 'text', metadata: null, parentMessageId: 'a' },
  ]
  const show = (language: 'en' | 'es') => {
    reader.language = language
    return render(
      <ChatMessageList messages={messages} viewerId="me" label="League chat" reactionsFor={() => []} onToggleReaction={() => {}} onReply={() => {}} renderRich={() => null} nameForUserId={() => null} />,
    )
  }

  it('shows the post and the quote of it in Spanish to a Spanish reader, and leaves the member’s own words', () => {
    const text = show('es').container.textContent!
    expect(text.match(/El sorteo del draft de novatos 2028 ha terminado\./g)).toHaveLength(2)
    expect(text).toContain('Test Team 4 (bola 6)')
    expect(text).toContain('Aviso del comisionado — Ajustes de devy')
    expect(text).toContain('Puestos de banca: 5 → 7')
    expect(text.match(/The 2028 rookie draft lottery is final\./g)).toHaveLength(1)
  })

  it('shows it in English to everyone else', () => {
    const text = show('en').container.textContent!
    expect(text).toContain('Test Team 4 (ball 6)')
    expect(text).not.toContain('sorteo')
    expect(text).toContain('Bench slots: 5 → 7')
  })
})
