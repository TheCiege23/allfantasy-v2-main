import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

/**
 * UNREAD AND MENTION COUNTS FOR THE COMMS LAUNCHER.
 *
 * ⚠ THE BADGE WAS HARDCODED TO ZERO. `CommsDock` has rendered an unread count
 * since it was written, and `chatUnread` appears in exactly three files — read
 * in all three, written in none. The one number capable of pulling somebody
 * back into the app said "nothing happened", permanently.
 *
 * ⚠ MENTIONS ARE COUNTED SEPARATELY, ON PURPOSE. A message addressed to you is
 * a different thing from a message in a room you happen to be in: it needs a
 * reply, and the research on notification design is blunt that collapsing the
 * two is how a badge becomes noise people clear without reading. They are
 * returned as separate numbers so the UI can shout about one and whisper the
 * other.
 *
 * ⚠ MUTED THREADS STILL COUNT, BUT QUIETLY. A muted conversation with unread
 * messages is a real state — it is not "read". It is excluded from the number
 * that drives the badge and kept in `mutedUnread`, so a muted thread can look
 * unread in a list without lighting up the launcher.
 *
 * ⚠ YOUR OWN MESSAGES ARE NEVER UNREAD. Obvious, and easy to get wrong: the
 * naive "created after my last read" query counts the message you just sent.
 *
 * 🛑 ONLY WHAT THE DRAWER CAN SHOW YOU IS COUNTED (owner report 2026-12-24: a number on the bubble and
 * nothing behind it). A support reply lives in /help and rings the bell; a message from somebody you
 * blocked is hidden from the conversation. Neither belongs in a number whose only answer is "open chat".
 */

export type ChatUnread = {
  /** Drives the launcher badge: unmuted, not yours, newer than your last read. */
  total: number
  /** Messages that name you. Always a subset of what was counted. */
  mentions: number
  /** Unread in threads you muted — a real state, deliberately not badged. */
  mutedUnread: number
  /** `total` split by the thread's kind, for the chat drawer's DMs and Huddle tab badges (2026-11-05). */
  byThreadType: { dm: number; group: number }
  /** The conversations `total` was counted from, newest first — what the bubble opens to. */
  threads: ThreadUnread[]
}

export type ThreadUnread = { threadId: string; threadType: 'dm' | 'group'; count: number; mentions: number }

const EMPTY: ChatUnread = { total: 0, mentions: 0, mutedUnread: 0, byThreadType: { dm: 0, group: 0 }, threads: [] }

/** As many as the DMs and Huddle lists read (getPlatformChatThreads), in the same order. */
const MAX_THREADS = 100

/**
 * How many unread messages this person has across their DMs and huddles.
 *
 * Returns zeroes on any failure. A badge is decoration on a working app; a page
 * that failed to render because a count could not be taken would be a far worse
 * trade, and a wrong-but-small badge is better than a 500.
 */
export async function getChatUnread(userId: string | null | undefined): Promise<ChatUnread> {
  if (!userId) return EMPTY

  try {
    const memberships = await prisma.platformChatThreadMember.findMany({
      where: { userId, isBlocked: false, thread: { threadType: { in: ['dm', 'group'] } } },
      select: { threadId: true, lastReadAt: true, isMuted: true, thread: { select: { threadType: true } } },
      orderBy: { thread: { lastMessageAt: 'desc' } },
      take: MAX_THREADS,
    })

    if (memberships.length === 0) return EMPTY

    // Carry each membership's read watermark into one indexed message read.
    const watermarks = Prisma.join(memberships.map(({ threadId, lastReadAt, isMuted }) =>
      Prisma.sql`(${threadId}::text, ${(lastReadAt ?? new Date(0)).toISOString()}::timestamp, ${isMuted}::boolean)`))
    const counts = await prisma.$queryRaw<Array<{ threadId: string; total: bigint; mentions: bigint }>>(Prisma.sql`
      SELECT membership."threadId",
             COUNT(*) AS total,
             COUNT(*) FILTER (WHERE NOT membership."isMuted" AND ${userId} = ANY(message."mentionedUserIds")) AS mentions
      FROM (VALUES ${watermarks}) AS membership("threadId", "readAt", "isMuted")
      JOIN platform_chat_messages AS message
        ON message."threadId" = membership."threadId" AND message."createdAt" > membership."readAt"
      WHERE message."senderUserId" <> ${userId}
        AND (NOT message."isPrivate" OR message."visibleToUserId" = ${userId})
        AND NOT EXISTS (
          SELECT 1 FROM platform_blocked_users AS block
          WHERE block."blockerUserId" = ${userId} AND block."blockedUserId" = message."senderUserId"
        )
      GROUP BY membership."threadId"
    `)
    const countByThread = new Map(counts.map((count) => [count.threadId, count]))

    let total = 0
    let mentions = 0
    let mutedUnread = 0
    const byThreadType = { dm: 0, group: 0 }
    const threads: ThreadUnread[] = []

    for (const membership of memberships) {
      const counts = countByThread.get(membership.threadId)
      if (!counts) continue
      const count = Number(counts.total)
      if (membership.isMuted) {
        mutedUnread += count
        continue
      }

      const kind = membership.thread?.threadType
      if (kind !== 'dm' && kind !== 'group') continue
      total += count
      mentions += Number(counts.mentions)
      byThreadType[kind] += count
      threads.push({ threadId: membership.threadId, threadType: kind, count, mentions: Number(counts.mentions) })
    }

    return { total, mentions, mutedUnread, byThreadType, threads }
  } catch {
    return EMPTY
  }
}
