import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The chat bubble counts everything waiting for you (owner's call 2026-09-25, "fix the chat bubble
 * count issues"): DMs/huddles as before, PLUS league chat since you last opened it and Chimmy's weekly
 * lineup/waiver checks you haven't seen. It counted DMs only.
 */

vi.mock('server-only', () => ({}))

const NOW = new Date('2026-09-26T12:00:00Z')
const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3600_000)

type Msg = {
  id: string
  leagueId: string
  createdAt: Date
  mentionedUserIds: string[]
  type?: string
  message?: string
  metadata?: Record<string, unknown> | null
  user?: { displayName: string | null; username: string | null }
}

const h = vi.hoisted(() => ({
  dm: {} as Record<string, unknown>,
  teams: [] as Array<{ leagueId: string }>,
  owned: [] as Array<{ id: string }>,
  marks: [] as Array<{ cacheKey: string; data: unknown }>,
  rows: [] as Msg[],
  names: {} as Record<string, string>,
  threads: [] as Array<Record<string, unknown>>,
  threadReads: 0,
  alerts: [] as Array<Record<string, unknown>>,
  bbAccess: vi.fn(),
  leagueWhere: null as null | Record<string, unknown>,
  chimmyWhere: null as null | Record<string, unknown>,
  upsert: vi.fn(),
  findUnique: vi.fn(),
  updateMany: vi.fn(),
}))

vi.mock('@/lib/chat-core/unreadCounts', () => ({ getChatUnread: async () => h.dm }))
vi.mock('@/lib/big-brother/bbChatChannelAccess', async (original) => ({
  ...(await original<typeof import('@/lib/big-brother/bbChatChannelAccess')>()),
  getBbChatAccess: h.bbAccess,
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueTeam: { findMany: async () => h.teams },
    league: { findMany: async () => h.owned },
    sportsDataCache: {
      findMany: async () => h.marks,
      findUnique: h.findUnique,
      upsert: h.upsert,
    },
    leagueChatMessage: {
      /* Three reads of one table: what is unread, which of those are in a private room, and their words. */
      findMany: async (args: { where: Record<string, unknown> }) => {
        const ids = (args.where.id as { in: string[] } | undefined)?.in
        if (!ids) {
          h.leagueWhere = args.where
          return h.rows
        }
        const rooms = (args.where.OR as Array<{ metadata: { equals: string } }> | undefined)?.map((o) => o.metadata.equals)
        return h.rows
          .filter((r) => ids.includes(r.id) && (!rooms || rooms.includes(String(r.metadata?.bbChannel))))
          .map((r) => ({ type: 'text', message: '', metadata: null, ...r, league: { name: h.names[r.leagueId] ?? r.leagueId } }))
      },
    },
    platformChatThread: {
      findMany: async () => {
        h.threadReads += 1
        return h.threads
      },
    },
    platformNotification: {
      count: async (args: { where: Record<string, unknown> }) => {
        h.chimmyWhere = args.where
        return h.alerts.length
      },
      findMany: async () => h.alerts,
      updateMany: h.updateMany,
    },
  },
}))

import { getChatBadge, markChimmyProactiveSeen } from '@/lib/chat-core/chatBadge'
import { markLeagueChatRead } from '@/lib/chat-core/leagueChatRead'

beforeEach(() => {
  h.dm = {
    total: 2, mentions: 1, mutedUnread: 0, byThreadType: { dm: 1, group: 1 },
    threads: [
      { threadId: 't1', threadType: 'dm', count: 1, mentions: 0 },
      { threadId: 't2', threadType: 'group', count: 1, mentions: 1 },
    ],
  }
  const sam = { displayName: 'Sam', username: 'sam' }
  const kai = { displayName: null, username: 'kai' }
  h.threads = [
    {
      id: 't1', title: null, lastMessageAt: at(2), members: [{ user: sam }],
      messages: [{ messageType: 'text', body: 'You up?', metadata: null, createdAt: at(2), sender: sam }],
    },
    {
      id: 't2', title: 'Trade talk', lastMessageAt: at(3), members: [{ user: sam }, { user: kai }],
      messages: [{ messageType: 'gif', body: 'https://media.giphy.com/x.gif', metadata: null, createdAt: at(3), sender: kai }],
    },
  ]
  h.threadReads = 0
  h.names = { L1: 'Sunday Squad', L2: 'Work League' }
  h.bbAccess.mockReset().mockResolvedValue(null)
  h.teams = [{ leagueId: 'L1' }]
  h.owned = [{ id: 'L2' }]
  h.marks = [{ cacheKey: 'league-chat-read:v1:u1:L1', data: { readAt: at(5).toISOString() } }]
  h.rows = [
    // after my L1 read → counts, and names me
    { id: 'm1', leagueId: 'L1', createdAt: at(1), mentionedUserIds: ['u1'], message: '@me you in?', user: kai },
    // before my L1 read → read
    { id: 'm2', leagueId: 'L1', createdAt: at(10), mentionedUserIds: [], message: 'old news', user: kai },
    // L2 never opened → counts (inside the window)
    { id: 'm3', leagueId: 'L2', createdAt: at(30), mentionedUserIds: [], type: 'system', message: 'Week 15 recap\n\nTop score…', user: kai },
  ]
  h.alerts = [
    { id: 'n1', title: 'Your lineup has 2 empty spots', meta: { actionHref: '/core/my-team?league=L1' }, createdAt: at(5) },
  ]
  h.upsert.mockReset()
  h.findUnique.mockReset().mockResolvedValue(null)
  h.updateMany.mockReset().mockResolvedValue({ count: 1 })
})

describe('getChatBadge', () => {
  it('adds league chat since you last read it and Chimmy’s weekly checks to your DMs', async () => {
    const b = await getChatBadge('u1', NOW)
    expect(b).toEqual({
      total: 2 + 2 + 1, mentions: 1 + 1, dm: 2, league: 2, chimmy: 1,
      byLeague: { L1: 1, L2: 1 }, byThreadType: { dm: 1, group: 1 }, places: expect.any(Array),
    })
  })

  /* Owner report 2026-12-24: "it should show me where the 2 notifications are". */
  it('says where every one of them is: mentions first, then newest', async () => {
    const { places, total } = await getChatBadge('u1', NOW)
    expect(places).toEqual([
      { kind: 'league', id: 'L1', name: 'Sunday Squad', count: 1, mentions: 1, preview: 'kai: @me you in?', at: at(1).toISOString() },
      { kind: 'group', id: 't2', name: 'Trade talk', count: 1, mentions: 1, preview: 'kai: GIF', at: at(3).toISOString() },
      { kind: 'dm', id: 't1', name: 'Sam', count: 1, mentions: 0, preview: 'You up?', at: at(2).toISOString() },
      { kind: 'chimmy', id: 'n1', name: 'Chimmy', count: 1, mentions: 0, preview: 'Your lineup has 2 empty spots', at: at(5).toISOString(), href: '/core/my-team?league=L1' },
      { kind: 'league', id: 'L2', name: 'Work League', count: 1, mentions: 0, preview: 'Week 15 recap', at: at(30).toISOString() },
    ])
    expect(places!.reduce((n, p) => n + p.count, 0)).toBe(total)
  })

  it('checks every league you are in, not the first sixty', async () => {
    h.teams = Array.from({ length: 150 }, (_, i) => ({ leagueId: `T${i}` }))
    await getChatBadge('u1', NOW)
    expect((h.leagueWhere!.leagueId as { in: string[] }).in).toEqual(expect.arrayContaining(['T0', 'T149', 'L2']))
  })

  it('🛑 never counts or quotes a Big Brother room you are not in', async () => {
    h.rows.push({ id: 'm4', leagueId: 'L2', createdAt: at(1), mentionedUserIds: [], message: 'SECRET backdoor plan', metadata: { bbChannel: 'hoh_room' } })
    h.bbAccess.mockResolvedValue({ readable: new Set(['main']) })
    const outside = await getChatBadge('u1', NOW)
    expect(outside.byLeague).toEqual({ L1: 1, L2: 1 })
    expect(JSON.stringify(outside)).not.toContain('SECRET')

    // Access that cannot be read is treated as no access.
    h.bbAccess.mockRejectedValue(new Error('db down'))
    expect(JSON.stringify(await getChatBadge('u1', NOW))).not.toContain('SECRET')

    h.bbAccess.mockResolvedValue({ readable: new Set(['main', 'hoh_room']) })
    expect((await getChatBadge('u1', NOW)).byLeague).toEqual({ L1: 1, L2: 2 })
  })

  it('a check that points off the site is listed without its address', async () => {
    h.alerts = [
      { id: 'n1', title: 'A', meta: { actionHref: 'https://evil.test' }, createdAt: at(1) },
      { id: 'n2', title: 'B', meta: { actionHref: '//evil.test' }, createdAt: at(2) },
      { id: 'n3', title: 'C', meta: null, createdAt: at(3) },
    ]
    const { places } = await getChatBadge('u1', NOW)
    expect(places!.filter((p) => p.kind === 'chimmy').map((p) => p.href)).toEqual([null, null, null])
  })

  it('looks nothing up when nothing is unread', async () => {
    h.dm = { total: 0, mentions: 0, mutedUnread: 0, byThreadType: { dm: 0, group: 0 }, threads: [] }
    h.rows = []
    h.alerts = []
    expect(await getChatBadge('u1', NOW)).toMatchObject({ total: 0, places: [] })
    expect(h.threadReads).toBe(0)
    expect(h.bbAccess).not.toHaveBeenCalled()
  })

  it('league chat: never your own, never draft-only rows, never someone else’s private row, and a bounded window', async () => {
    await getChatBadge('u1', NOW)
    const w = h.leagueWhere!
    expect(w.leagueId).toEqual({ in: ['L1', 'L2'] })
    expect(w.userId).toEqual({ not: 'u1' })
    expect(w.source).toBeNull()
    // Rows the chat does not show: a stored pin, and anybody you blocked.
    expect(w.type).toEqual({ not: 'pin' })
    expect(w.user).toEqual({ platformBlockedBy: { none: { blockerUserId: 'u1' } } })
    expect(w.OR).toEqual([{ isPrivate: false }, { visibleToUserId: 'u1' }])
    expect((w.createdAt as { gt: Date }).gt.getTime()).toBe(NOW.getTime() - 3 * 24 * 3600_000)
  })

  it('Chimmy: only its unread weekly lineup and waiver checks from the last week', async () => {
    await getChatBadge('u1', NOW)
    expect(h.chimmyWhere).toMatchObject({ userId: 'u1', type: { in: ['chimmy_lineup_check', 'chimmy_waiver_check'] }, readAt: null })
  })

  it('a signed-out visitor is zero; a failing part is zero and the rest still count', async () => {
    expect((await getChatBadge(null, NOW)).total).toBe(0)
    h.teams = [] // no leagues → league part is simply zero
    h.owned = []
    expect(await getChatBadge('u1', NOW)).toEqual({ total: 3, mentions: 1, dm: 2, league: 0, chimmy: 1, byLeague: {}, byThreadType: { dm: 1, group: 1 }, places: expect.any(Array) })
  })
})

describe('marking read', () => {
  it('opening a league chat moves its marker forward, never back', async () => {
    await markLeagueChatRead('u1', 'L1', NOW)
    expect(h.upsert.mock.calls[0]![0].where).toEqual({ cacheKey: 'league-chat-read:v1:u1:L1' })
    expect(h.upsert.mock.calls[0]![0].create.data).toEqual({ readAt: NOW.toISOString() })

    h.upsert.mockReset()
    h.findUnique.mockResolvedValue({ data: { readAt: new Date(NOW.getTime() + 1000).toISOString() } })
    await markLeagueChatRead('u1', 'L1', NOW)
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it('opening Chimmy clears only its weekly checks', async () => {
    await markChimmyProactiveSeen('u1', NOW)
    expect(h.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', type: { in: ['chimmy_lineup_check', 'chimmy_waiver_check'] }, readAt: null },
      data: { readAt: NOW },
    })
  })
})
