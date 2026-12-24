/**
 * The unread list's one-line previews for a Spanish reader. The app's own posts are stored in English
 * for the whole league, so the server sends their line in both languages; what a person wrote goes as is.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, threads: [] as Array<Record<string, unknown>> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: { leagueChatMessage: { findMany: async () => h.rows }, platformChatThread: { findMany: async () => h.threads } },
}))

import { readUnreadPlaces, unreadPreview, type UnreadPlace } from '@/lib/chat-core/unreadPlace'
import { leagueUnreadPlaces, threadUnreadPlaces } from '@/lib/chat-core/unreadPlaces'
import { commissionerNote } from '@/lib/commissioner/commissionerNote'
import { kothChampionAnnouncement, kothWeekAnnouncement } from '@/lib/king-of-the-hill/announcement'
import { LOTTERY_SETTINGS_CATEGORY, lotteryResultsPost, lotterySchedulePost } from '@/lib/rookie-order/rookieLotteryPosts'

const AT = new Date('2026-12-24T12:00:00Z')
const SAM = { displayName: 'Sam', username: 'sam' }

async function league(row: Record<string, unknown>): Promise<UnreadPlace> {
  h.rows = [{ leagueId: 'L1', type: 'text', message: '', metadata: null, user: SAM, league: { name: 'Sunday Squad' }, ...row }]
  const [place] = await leagueUnreadPlaces({
    count: 1, mentions: 0, byLeague: { L1: 1 }, mentionsByLeague: {}, latestByLeague: { L1: { id: 'm1', createdAt: AT } },
  } as unknown as Parameters<typeof leagueUnreadPlaces>[0])
  return place!
}
async function thread(threadType: 'dm' | 'group', message: Record<string, unknown>): Promise<UnreadPlace> {
  h.threads = [{
    id: 't1', title: 'Trade talk', lastMessageAt: AT, members: [{ user: SAM }],
    messages: [{ messageType: 'text', body: '', metadata: null, createdAt: AT, sender: SAM, ...message }],
  }]
  const [place] = await threadUnreadPlaces('u1', [{ threadId: 't1', threadType, count: 1, mentions: 0 }])
  return place!
}

const names: Record<string, string> = { r1: 'Los Lobos', r2: 'Ana FC', r3: 'Xolos' }
const crownPost = kothWeekAnnouncement({
  week: 4, weeks: [4], phase: 'regular', kingBefore: 'r1', kingAfter: 'r2', outcome: 'dethroned', reason: 'lost_matchup',
  beatenBy: 'r3', topScore: 141.36, kingScore: 98.5, tiebreak: false, bonus: { rosterId: 'r2', points: 10, weeks: [5] }, drops: [],
} as unknown as Parameters<typeof kothWeekAnnouncement>[0], (id) => names[id as string]!)
const championPost = kothChampionAnnouncement({ season: 2026, championName: 'Ana FC', reigns: 6, rules: { baseFormat: 'redraft' } } as unknown as Parameters<typeof kothChampionAnnouncement>[0])
const changes = [{ field: 'Lottery', oldValue: 'Off', newValue: 'On' }]

beforeEach(() => {
  h.rows = []
  h.threads = []
})

describe('the app’s own posts', () => {
  it('shows the weekly crown post in Spanish, though it is far longer than the line', async () => {
    expect(crownPost.length).toBeGreaterThan(90)
    const place = await league({ type: 'host_announcement', message: crownPost, metadata: { kothCrown: true } })
    expect(place.preview).toBe(`${crownPost.slice(0, 90)}…`)
    expect(place.previewEs).toMatch(/^👑 Semana 4: la corona cambia de manos\. Los Lobos perdió contra Xolos/)
    expect(place.previewEs!.length).toBeLessThanOrEqual(91)
  })

  it('shows the champion post in Spanish', async () => {
    const place = await league({ type: 'host_announcement', message: championPost, metadata: { kothChampion: true } })
    expect(place.previewEs).toMatch(/^👑🏆 Ana FC gana el campeonato de 2026/)
  })

  it('shows a commissioner note’s title in both languages, without its bold marks', async () => {
    const place = await league({
      message: commissionerNote(LOTTERY_SETTINGS_CATEGORY, changes),
      metadata: { isSystemMessage: true, category: LOTTERY_SETTINGS_CATEGORY, changes },
    })
    expect(place.preview).toBe(`Sam: ⚙️ Commissioner Update — ${LOTTERY_SETTINGS_CATEGORY}`)
    expect(place.previewEs).toMatch(/^Sam: ⚙️ Aviso del comisionado — /)
    expect(place.previewEs).not.toMatch(/\*|Rookie Draft Settings/)
  })

  it.each([
    ['results', lotteryResultsPost(2027, [{ slot: '1.01', team: 'Ana FC', balls: '4-7-9-12' }], 'https://allfantasy.ai/x')],
    ['a set time', lotterySchedulePost(2027, '2027-05-01T18:00:00.000Z', 'https://allfantasy.ai/x')],
    ['a new time to come', lotterySchedulePost(2027, null, 'https://allfantasy.ai/x')],
  ])('shows the rookie lottery post in Spanish: %s', async (_name, message) => {
    const place = await league({ type: 'system', message, metadata: { rookieLotterySeason: 2027 } })
    expect(place.preview).toMatch(/^The 2027 rookie draft lottery is /)
    expect(place.previewEs).toMatch(/2027/)
    expect(place.previewEs).not.toMatch(/\b(the|rookie|lottery|is|final|scheduled|awaiting)\b/i)
  })
})

describe('the lines that stand in for a message', () => {
  it.each([
    [{ type: 'broadcast', message: 'Dues by Friday' }, 'Commissioner announcement', 'Anuncio del comisionado'],
    [{ type: 'poll', message: 'Who wins?' }, 'Sam: Poll', 'Sam: Encuesta'],
    [{ type: 'host_announcement', message: 'x', metadata: { zombieWeeklyUpdate: true } }, 'Weekly outbreak report', 'Reporte semanal del brote'],
    [{ message: 'oops', metadata: { deletedAt: AT.toISOString() } }, 'Sam: Message deleted', 'Sam: Mensaje eliminado'],
  ])('in a league: %o', async (row, en, es) => {
    expect(await league(row)).toMatchObject({ preview: en, previewEs: es })
  })

  it('in a huddle and a DM', async () => {
    const photo = { messageType: 'image', metadata: { imageUrl: 'https://cdn.test/a.jpg' } }
    expect(await thread('group', photo)).toMatchObject({ preview: 'Sam: Photo', previewEs: 'Sam: Foto' })
    expect(await thread('dm', photo)).toMatchObject({ preview: 'Photo', previewEs: 'Foto' })
    expect(await thread('group', { messageType: 'pin' })).toMatchObject({ preview: 'Sam: Pinned a message', previewEs: 'Sam: Fijó un mensaje' })
  })
})

describe('what a person wrote', () => {
  it.each(['Nice win!', 'Poll', 'Photo', 'Commissioner announcement', crownPost, '**bold** move'])('is never translated or changed: %s', async (message) => {
    const shown = message.length > 90 ? `${message.slice(0, 90)}…` : message
    const inLeague = await league({ message, metadata: { contentType: 'koth_crown' } })
    expect(inLeague.preview).toBe(`Sam: ${shown}`)
    expect(inLeague).not.toHaveProperty('previewEs')
    const inDm = await thread('dm', { body: message, metadata: { kothCrown: true } })
    expect(inDm.preview).toBe(shown)
    expect(inDm).not.toHaveProperty('previewEs')
  })
})

describe('on the phone', () => {
  const place = { kind: 'league', id: 'L1', name: 'Sunday Squad', count: 1, mentions: 0, preview: 'Poll', previewEs: 'Encuesta', at: AT.toISOString() }

  it('keeps the Spanish line through a refresh, and drops a malformed one', () => {
    expect(readUnreadPlaces({ places: [place] })![0]!.previewEs).toBe('Encuesta')
    expect(readUnreadPlaces({ places: [{ ...place, previewEs: 7 }] })![0]).not.toHaveProperty('previewEs')
  })

  it('shows Spanish readers the Spanish line, everyone else the original, and falls back to it', () => {
    expect(unreadPreview(place, 'es')).toBe('Encuesta')
    expect(unreadPreview(place, 'en')).toBe('Poll')
    expect(unreadPreview({ preview: 'Nice win!' }, 'es')).toBe('Nice win!')
    expect(unreadPreview({ preview: null }, 'es')).toBeNull()
  })
})
