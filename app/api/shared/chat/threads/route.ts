import { after, NextRequest, NextResponse } from 'next/server'
import { refreshMatchupRooms } from '@/lib/chat-core/matchupThreads'
import { resolvePlatformUser } from '@/lib/platform/current-user'
import { createPlatformThread, getPlatformChatThreads } from '@/lib/platform/chat-service'
import { hasBlockBetween, resolveConversationSafetyForUser } from '@/lib/moderation'
import { prisma } from '@/lib/prisma'
import { chatRateLimitResponse } from '@/lib/chat-core/chatRateLimits'

/** One neutral answer for every block refusal: it names nobody and says nothing about direction. */
const CONVERSATION_NOT_AVAILABLE = "You can't start a conversation with this person."

export async function GET() {
  const user = await resolvePlatformUser()
  if (!user.appUserId) {
    return NextResponse.json({ status: 'ok', threads: [] })
  }

  const appUserId = user.appUserId
  let threads: Awaited<ReturnType<typeof getPlatformChatThreads>>
  try {
    threads = (await resolveConversationSafetyForUser(appUserId, await getPlatformChatThreads(appUserId))).threads
  } catch (e) {
    /*
     * 🛑 SAY THE READ FAILED. An empty list here is drawn as "No DMs yet.", which tells somebody with
     * a year of messages that they are gone. Same words as the messages read inside a thread.
     */
    console.error('[shared/chat/threads] list read failed', e instanceof Error ? e.name : 'unknown')
    return NextResponse.json(
      { error: 'Messages are temporarily unavailable. Try again in a moment.' },
      { status: 503 },
    )
  }

  // This week's matchup rooms, once the answer is on its way — see refreshMatchupRooms.
  after(() => refreshMatchupRooms(appUserId))
  return NextResponse.json({ status: 'ok', threads })
}

export async function POST(req: NextRequest) {
  const user = await resolvePlatformUser()
  if (!user.appUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  const threadType = String(body?.threadType || '') as 'dm' | 'group' | 'ai'

  if (!['dm', 'group', 'ai'].includes(threadType)) {
    return NextResponse.json({ error: 'Unsupported threadType' }, { status: 400 })
  }

  // A conversation with other people is the spam vector; a private Chimmy thread is not.
  if (threadType !== 'ai') {
    const limited = chatRateLimitResponse(user.appUserId, threadType === 'dm' ? 'dm_start' : 'thread_create')
    if (limited) return limited
  }

  let memberUserIds: string[] = []
  let resolvedFromUsernames = 0

  /*
   * Usernames resolve for DMs too, not just groups.
   *
   * `createPlatformThread` takes member USER IDS, and a UI that lets you start a
   * conversation has a username — nobody types a uuid. Group already resolved
   * them; DM did not, so "message this person" was unreachable from any surface
   * without a people-picker that hands over an id. The dedupe inside
   * `createPlatformThread` still applies, so resolving a username you already
   * have a thread with reopens it rather than creating a second one.
   */
  if ((threadType === 'group' || threadType === 'dm') && Array.isArray(body?.usernames)) {
    const usernames = (body.usernames as unknown[]).map((u) => String(u).trim()).filter(Boolean)
    if (usernames.length > 0) {
      const users = await prisma.appUser.findMany({
        where: {
          OR: usernames.map((username) => ({
            username: { equals: username, mode: 'insensitive' as const },
          })),
        },
        select: { id: true },
      })
      memberUserIds = users.map((u) => u.id).filter((id) => id !== user.appUserId)
      resolvedFromUsernames = memberUserIds.length
    }
  }

  if (memberUserIds.length === 0 && Array.isArray(body?.memberUserIds)) {
    memberUserIds = body.memberUserIds.map((v: unknown) => String(v)).filter(Boolean)
  }

  if (threadType === 'group' || threadType === 'dm') {
    const uniqueMembers = Array.from(new Set(memberUserIds.filter(Boolean))).filter((id) => id !== user.appUserId)
    if (Array.isArray(body?.usernames) && body.usernames.length > 0 && resolvedFromUsernames === 0) {
      return NextResponse.json({ error: 'No valid participants found for those usernames' }, { status: 400 })
    }
    if (uniqueMembers.length === 0) {
      return NextResponse.json(
        {
          error:
            threadType === 'dm'
              ? 'A direct message needs one other person'
              : 'At least one participant is required to create a group',
        },
        { status: 400 },
      )
    }
    /*
     * A DM is exactly two people. `createPlatformThread` returns null for any
     * other count, which would surface as a bare "Unable to create thread"; say
     * what is wrong instead.
     */
    if (threadType === 'dm' && uniqueMembers.length > 1) {
      return NextResponse.json(
        { error: 'A direct message is one-to-one. Start a group for more than two people.' },
        { status: 400 },
      )
    }
    memberUserIds = uniqueMembers
  }

  /*
   * 🛑 A BLOCK MUST STOP A NEW CONVERSATION, IN BOTH DIRECTIONS. Nothing checked it here, so a
   * blocked user could open a fresh DM (or pull the blocker into a huddle) with the person who
   * blocked them. Checked for EVERY thread type that names other members — an `ai` thread takes
   * `memberUserIds` too, and would otherwise be the way round this. The refusal is deliberately
   * neutral — it must not tell anyone that they were blocked, or by whom — and a failed lookup
   * refuses too rather than guessing "no block".
   */
  let blocked: boolean
  try {
    blocked = await hasBlockBetween(user.appUserId, memberUserIds)
  } catch {
    return NextResponse.json(
      { error: 'Unable to start this conversation right now. Try again in a moment.' },
      { status: 503 },
    )
  }
  if (blocked) {
    return NextResponse.json({ error: CONVERSATION_NOT_AVAILABLE }, { status: 403 })
  }

  const created = await createPlatformThread({
    creatorUserId: user.appUserId,
    threadType,
    productType: (body?.productType || 'shared') as 'shared' | 'app' | 'bracket' | 'legacy',
    title: body?.title ? String(body.title).trim().slice(0, 100) : undefined,
    memberUserIds,
  })

  if (!created) {
    return NextResponse.json({ error: 'Unable to create thread' }, { status: 400 })
  }

  return NextResponse.json({ status: 'ok', thread: created })
}
