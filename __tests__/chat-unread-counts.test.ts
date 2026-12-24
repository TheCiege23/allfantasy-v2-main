import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ memberFindMany: vi.fn(), queryRaw: vi.fn() }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    platformChatThreadMember: { findMany: h.memberFindMany },
    $queryRaw: h.queryRaw,
  },
}))

import { getChatUnread } from '@/lib/chat-core/unreadCounts'

const READ_AT = new Date('2026-08-26T10:00:00.000Z')
const EMPTY = { total: 0, mentions: 0, mutedUnread: 0, byThreadType: { dm: 0, group: 0 }, threads: [] }

function membership(threadId: string, threadType: string, lastReadAt: Date | null = READ_AT, isMuted = false) {
  return { threadId, thread: { threadType }, lastReadAt, isMuted }
}

beforeEach(() => {
  h.memberFindMany.mockReset().mockResolvedValue([membership('t1', 'dm')])
  h.queryRaw.mockReset().mockResolvedValue([])
})

describe('getChatUnread', () => {
  it('does not query for a signed-out visitor', async () => {
    expect(await getChatUnread(null)).toEqual(EMPTY)
    expect(h.memberFindMany).not.toHaveBeenCalled()
    expect(h.queryRaw).not.toHaveBeenCalled()
  })

  it('does not query messages when the user has no eligible threads', async () => {
    h.memberFindMany.mockResolvedValue([])
    expect(await getChatUnread('u1')).toEqual(EMPTY)
    expect(h.memberFindMany).toHaveBeenCalledWith(expect.objectContaining({
      // Only what the DMs and Huddle tabs list, newest first, as many as they list.
      where: { userId: 'u1', isBlocked: false, thread: { threadType: { in: ['dm', 'group'] } } },
      orderBy: { thread: { lastMessageAt: 'desc' } },
      take: 100,
    }))
    expect(h.queryRaw).not.toHaveBeenCalled()
  })

  it('reads all eligible threads in one query with their own watermarks', async () => {
    h.memberFindMany.mockResolvedValue([membership('t1', 'dm'), membership('t2', 'group', null, true)])
    await getChatUnread('u1')

    expect(h.queryRaw).toHaveBeenCalledTimes(1)
    const query = h.queryRaw.mock.calls[0][0]
    expect(query.values).toEqual(['u1', 't1', READ_AT.toISOString(), false, 't2', '1970-01-01T00:00:00.000Z', true, 'u1', 'u1', 'u1'])
    expect(query.text).toContain('message."threadId" = membership."threadId" AND message."createdAt" > membership."readAt"')
    expect(query.text).toMatch(/message\."senderUserId" <> \$\d+/)
    expect(query.text).toMatch(/NOT message\."isPrivate" OR message\."visibleToUserId" = \$\d+/)
    // Somebody you blocked: the conversation hides their message, so nothing may point at it.
    expect(query.text).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM platform_blocked_users AS block\s*WHERE block\."blockerUserId" = \$\d+ AND block\."blockedUserId" = message\."senderUserId"/)
    expect(query.text).toMatch(/NOT membership\."isMuted" AND \$\d+ = ANY\(message\."mentionedUserIds"\)/)
  })

  it('keeps mentions, muted messages, and the drawer tab totals separate', async () => {
    h.memberFindMany.mockResolvedValue([
      membership('t1', 'dm'),
      membership('t2', 'group'),
      membership('t3', 'ai'),
      membership('t4', 'group', READ_AT, true),
      membership('no-unread', 'dm'),
    ])
    h.queryRaw.mockResolvedValue([
      { threadId: 't1', total: 2n, mentions: 1n },
      { threadId: 't2', total: 3n, mentions: 0n },
      { threadId: 't3', total: 4n, mentions: 1n },
      { threadId: 't4', total: 5n, mentions: 0n },
    ])

    /* Never a number with nowhere to go: `t3` is a thread no tab lists. */
    expect(await getChatUnread('u1')).toEqual({
      total: 5, mentions: 1, mutedUnread: 5, byThreadType: { dm: 2, group: 3 },
      threads: [
        { threadId: 't1', threadType: 'dm', count: 2, mentions: 1 },
        { threadId: 't2', threadType: 'group', count: 3, mentions: 0 },
      ],
    })
  })

  it('degrades to zero if the unread query fails', async () => {
    h.queryRaw.mockRejectedValue(new Error('db down'))
    expect(await getChatUnread('u1')).toEqual(EMPTY)
  })
})
