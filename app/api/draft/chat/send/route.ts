import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { parseSessionKey } from '@/lib/draft/session-key'
import { canAccessLeague } from '@/lib/draft/access'
import { canAccessMockRoom } from '@/lib/draft/mockRoomAccess'
import { rateLimit } from '@/lib/rate-limit'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'

export const dynamic = 'force-dynamic'

/** One chat line, not an essay: the same order of size as a league chat message. */
const DRAFT_ROOM_CHAT_MAX_LENGTH = 1000
/** Per signed-in user, across rooms. */
const DRAFT_ROOM_CHAT_PER_MINUTE = 20

export async function POST(req: Request) {
  const session = (await getServerSession(authOptions as never)) as {
    user?: { id?: string; name?: string | null; image?: string | null }
  } | null
  const userId = session?.user?.id
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
  const message = typeof body?.message === 'string' ? body.message.trim() : ''
  const mode = typeof body?.mode === 'string' ? body.mode : 'mock'

  if (!sessionId || !message) {
    return NextResponse.json({ error: 'sessionId and message required' }, { status: 400 })
  }
  if (message.length > DRAFT_ROOM_CHAT_MAX_LENGTH) {
    return NextResponse.json(
      { error: `Keep messages under ${DRAFT_ROOM_CHAT_MAX_LENGTH} characters.` },
      { status: 400 },
    )
  }

  let parsed: { mode: 'mock' | 'live'; id: string }
  try {
    parsed = parseSessionKey(sessionId)
  } catch {
    return NextResponse.json({ error: 'Invalid sessionId' }, { status: 400 })
  }

  // A live key needs a team in the league; a mock key needs a place in that mock room (its owner, a
  // seat, or someone who joined with the invite code). Knowing a room id is not enough.
  const ok = parsed.mode === 'live' ? await canAccessLeague(parsed.id, userId) : await canAccessMockRoom(parsed.id, userId)
  if (!ok) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const limited = rateLimit(`draft-room-chat:${userId}`, DRAFT_ROOM_CHAT_PER_MINUTE, 60_000)
  if (!limited.success) {
    return NextResponse.json({ error: 'You are sending messages too fast. Try again in a moment.' }, { status: 429 })
  }

  const user = await prisma.appUser.findUnique({
    where: { id: userId },
    select: { displayName: true, username: true, avatarUrl: true },
  })
  const name = user?.displayName ?? user?.username ?? session?.user?.name ?? 'Manager'

  const row = await prisma.draftRoomChatMessage.create({
    data: {
      sessionKey: sessionId,
      leagueId: parsed.mode === 'live' ? parsed.id : null,
      roomId: parsed.mode === 'mock' ? parsed.id : null,
      userId,
      authorDisplayName: name,
      authorAvatar: user?.avatarUrl ?? null,
      message,
      type: 'user',
    },
  })

  if (mode === 'live' && parsed.mode === 'live') {
    await createLeagueChatMessage(parsed.id, userId, `[Draft Room] ${name}: ${message}`, {
      source: 'draft',
    })
  }

  return NextResponse.json({
    message: {
      id: row.id,
      authorDisplayName: row.authorDisplayName,
      authorAvatar: row.authorAvatar,
      message: row.message,
      type: row.type,
      createdAt: row.createdAt.toISOString(),
    },
  })
}
