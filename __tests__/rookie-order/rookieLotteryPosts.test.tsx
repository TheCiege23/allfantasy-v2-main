import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { ChatMessageList, type ChatListMessage } from '@/components/core-app/comms/ChatMessageList'
import {
  LIVE_ORDER_LABELS, LOTTERY_FORMAT_LABELS, LOTTERY_RANKING_LABELS, LOTTERY_SETTINGS_CATEGORY, lotteryResultsPost, lotterySchedulePost, rookieLotteryPostText,
} from '@/lib/rookie-order/rookieLotteryPosts'
import { SPECIAL_ROOKIE_ORDER_LABELS } from '@/lib/rookie-order/specialRookieOrder'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))
const reader = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => {
  const real = await original<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...real, useOptionalLanguage: () => ({ ...real.defaultLanguageValue, language: reader.language }) }
})
afterEach(cleanup)

const url = 'https://www.allfantasy.ai/league/abc/rookie-lottery?season=2028'
const lottery = { actionHref: url, rookieLotterySeason: 2028 }
const note = { isSystemMessage: true, category: LOTTERY_SETTINGS_CATEGORY }
const results = lotteryResultsPost(2028, [
  { slot: '1.01', team: 'Test Team 4', balls: 'ball 6' }, { slot: '1.02', team: 'Los (ball 3) Bravos', balls: 'ball 12' }, { slot: '1.03', team: 'Old Draw', balls: '1, 4, 9, 12' },
], url)

describe('rookie lottery chat posts', () => {
  it('keeps the English the league already reads', () => {
    expect(results.split('\n')).toEqual([
      'The 2028 rookie draft lottery is final.', '1.01 Test Team 4 (ball 6)', '1.02 Los (ball 3) Bravos (ball 12)', '1.03 Old Draw (1, 4, 9, 12)', `Full order and replay: ${url}`,
    ])
    for (const language of ['en', undefined, null]) expect(rookieLotteryPostText(results, lottery, language)).toBe(results)
  })

  it('reads the results in Spanish without touching a team name', () => {
    expect(rookieLotteryPostText(results, lottery, 'es').split('\n')).toEqual([
      'El sorteo del draft de novatos 2028 ha terminado.', '1.01 Test Team 4 (bola 6)', '1.02 Los (ball 3) Bravos (bola 12)', '1.03 Old Draw (1, 4, 9, 12)', `Orden completo y repetición: ${url}`,
    ])
  })

  it('reads both schedule posts in Spanish, with the same time and link', () => {
    expect(rookieLotteryPostText(lotterySchedulePost(2028, '2028-01-09T01:30:00.000Z', url), lottery, 'es'))
      .toBe(`El sorteo del draft de novatos 2028 es el 9 de enero de 2028 a las 01:30 UTC. Mira tu hora local, tus bolas y tus probabilidades en la sala del sorteo: ${url}`)
    expect(rookieLotteryPostText(lotterySchedulePost(2028, null, url), lottery, 'es'))
      .toBe(`El sorteo del draft de novatos 2028 está pendiente de una nueva hora. Sala del sorteo: ${url}`)
  })

  it('has Spanish for every order, format and ranking a settings note can name', () => {
    const values = ['On', 'Off', 'Worst to First', 'Reverse Max PF', ...Object.values(SPECIAL_ROOKIE_ORDER_LABELS), ...Object.values(LOTTERY_FORMAT_LABELS), ...Object.values(LOTTERY_RANKING_LABELS), ...Object.values(LIVE_ORDER_LABELS)]
    for (const field of ['Rookie Draft Order Mode', 'Rookie Draft Auto-Order', 'Rookie Lottery Format', 'Rookie Lottery Ranking']) {
      for (const value of values) {
        const read = rookieLotteryPostText(`⚙️ **Commissioner Update — ${LOTTERY_SETTINGS_CATEGORY}**\n• ${field}: ${value} → ${value}`, note, 'es')
        expect(read).toContain('⚙️ **Aviso del comisionado — Ajustes del draft de novatos**')
        expect(read).not.toContain(field)
        expect(read).not.toContain(value)
      }
    }
  })

  it('never touches what a member typed, another settings note or an edited post', () => {
    expect(rookieLotteryPostText(results, null, 'es')).toBe(results)
    expect(rookieLotteryPostText(results, { rookieLotterySeason: 'x' }, 'es')).toBe(results)
    const scoring = '⚙️ **Commissioner Update — Scoring Settings**\n• PPR: On → Off'
    expect(rookieLotteryPostText(scoring, { isSystemMessage: true, category: 'Scoring Settings' }, 'es')).toBe(scoring)
    expect(rookieLotteryPostText('We redraw tomorrow', lottery, 'es')).toBe('We redraw tomorrow')
  })
})

describe('the league chat', () => {
  const base = { authorId: 'boss', authorName: 'Boss', avatarUrl: null, createdAt: '2028-01-09T01:30:00.000Z', parentMessageId: null }
  const messages: ChatListMessage[] = [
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
    expect(text.match(/The 2028 rookie draft lottery is final\./g)).toHaveLength(1)
  })

  it('shows it in English to everyone else', () => {
    const text = show('en').container.textContent!
    expect(text).toContain('Test Team 4 (ball 6)')
    expect(text).not.toContain('sorteo')
  })
})
