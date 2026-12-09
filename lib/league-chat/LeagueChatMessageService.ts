// TEST HELPERS FOR THREADED CHAT
/**
 * Create a message for testing (wrapper for createLeagueChatMessage)
 */
export async function createMessage({ threadId, body, senderId, parentMessageId, ...options }: { threadId: string, body: string, senderId: string, parentMessageId?: string, isPrivate?: boolean, visibleToUserId?: string | null, messageSubtype?: string | null, mentionedUserIds?: string[], globalBroadcastId?: string | null, imageUrl?: string | null, metadata?: Record<string, unknown>, type?: string, source?: string | null, discordMessageId?: string | null, sourceDiscord?: boolean }) {
  // threadId format: league:leagueId
  const leagueId = threadId.replace(/^league:/, "")
  return createLeagueChatMessage(leagueId, senderId, body, { parentMessageId, ...options })
}

/**
 * Get all messages in a thread (wrapper for getLeagueChatMessages)
 */
export async function getMessagesByThread(threadId: string, requestingUserId?: string, source?: string | null) {
  const leagueId = threadId.replace(/^league:/, "")
  return getLeagueChatMessages(leagueId, { limit: 100, requestingUserId, source })
}

/**
 * Get replies for a message (filter by parentMessageId)
 */
export async function getRepliesForMessage(parentMessageId: string) {
  // Find all messages in all leagues (for test, just get a lot)
  const all = await prisma.leagueChatMessage.findMany({ take: 200 })
  return all.filter((m) => m.parentMessageId === parentMessageId)
}
/**
 * League chat messages for main app League (LeagueChatMessage).
 * Used by shared chat when threadId = league:leagueId and league is main League (not BracketLeague).
 */

import { removeFinancialReportCopy } from '@/lib/zombie/outbreakReport'
import { prisma } from '@/lib/prisma'
import { toPrismaNullableJsonInput } from '@/lib/prisma-json'
import type { PlatformChatMessage } from '@/types/platform-shared'
import { CHIMMY_DISPLAY_NAME, isChimmyAuthored } from '@/lib/league-chat/chimmyIdentity'

/**
 * Chimmy's identity on a row that carries the server-owned marker (see chimmyIdentity.ts).
 *
 * The row's `userId` is the league owner — the only real `AppUser` a Chimmy post can be authored
 * by, since the column is a required foreign key — so without this every reader would show
 * Chimmy's words under the commissioner's name and face. The swap happens HERE, where every league
 * chat reader already gets its rows, so no surface can forget it:
 *   - `senderUserId` null: never "your" message for the commissioner, never editable or deletable
 *     from the list, never reportable/blockable as a person, and never hidden by blocking them;
 *   - `senderName` 'Chimmy', and no user avatar — surfaces draw Chimmy's sparkle.
 */
function withChimmyIdentity<T extends PlatformChatMessage>(message: T, metadata: unknown): T {
  if (!isChimmyAuthored(metadata)) return message
  return {
    ...message,
    senderUserId: null,
    senderName: CHIMMY_DISPLAY_NAME,
    senderUsername: null,
    senderAvatarUrl: null,
    senderAvatarPreset: null,
  }
}

/*
 * 🛑 NO EMAIL HERE (2026-09-25). The sender's name fell back to their email address when they had no
 * display name, and every member of the league — and, through the Discord relay, everyone in the
 * league's Discord — saw it. The address is no longer even selected, so no later fallback can put it
 * back on the wire. Display name, then username, then a neutral label.
 */
const includeUser = {
  user: {
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      profile: { select: { avatarPreset: true } },
    },
  },
}

export async function getLeagueChatMessages(
  leagueId: string,
  options: {
    limit?: number
    before?: Date
    source?: string | null /** when undefined, league channel = exclude draft-only + tribe-only */
    /** Required for private @chimmy rows — omit only for internal jobs (avoid leaking). */
    requestingUserId?: string
    /** When set, restrict to these `LeagueChatMessage.type` values (e.g. draft_pick overlay during sync). */
    messageTypeIn?: string[]
    /**
     * Fold the draft room's mirrored messages into the league transcript.
     *
     * ⚠ THOSE ROWS ARE WRITTEN TODAY AND READ BY NOTHING. `/api/draft/chat/send`
     * mirrors every live draft-room message into league chat with
     * `source: 'draft'`, and the default branch below excludes exactly that
     * source — so the link between the two chats has been half-built the whole
     * time, writing rows into a filter.
     *
     * `source` cannot express this: it is an EXCLUSIVE filter, so asking for
     * 'draft' returns the draft messages INSTEAD OF the league's rather than
     * alongside them.
     */
    includeDraftRoom?: boolean
    /**
     * Leave these `type`s out. League chat uses it to keep the draft room's pick-by-pick feed
     * (`draft_pick`) out of the transcript while it folds the draft room's conversation in.
     * `type` is NOT NULL (default 'text'), so `notIn` cannot drop an ordinary row the way a
     * bare `NOT` on the nullable `source` column once did.
     */
    excludeMessageTypes?: string[]
  }
): Promise<PlatformChatMessage[]> {
  const limit = Math.min(options.limit ?? 50, 100)
  const where: Record<string, unknown> = { leagueId }
  if (Array.isArray(options.messageTypeIn) && options.messageTypeIn.length > 0) {
    where.type = { in: options.messageTypeIn }
  } else if (Array.isArray(options.excludeMessageTypes) && options.excludeMessageTypes.length > 0) {
    where.type = { notIn: options.excludeMessageTypes }
  }
  if (typeof options.source === 'string' && options.source.trim()) {
    where.source = options.source.trim()
  } else if (options.source === null) {
    where.source = null
  } else if (options.source === undefined) {
    /*
     * Tribe sources stay excluded either way — those are a different product's
     * private channels, not a view preference.
     */
    const excluded = options.includeDraftRoom
      ? [{ source: { startsWith: 'tribe_' } }]
      : [{ source: 'draft' }, { source: { startsWith: 'tribe_' } }]
    /*
     * ⚠ `NOT` ON ITS OWN DROPPED EVERY ORDINARY LEAGUE MESSAGE. Prisma renders
     * it as `NOT "source" = 'draft'`, which in SQL is UNKNOWN — not TRUE — when
     * `source` is NULL, and NULL is exactly what a league message carries (see
     * the column's own comment in schema.prisma). So the exclusive filter
     * excluded the rows it exists to KEEP: `/api/league/chat` returned an empty
     * transcript for every league while POST went on storing messages, 200 each
     * time. Write-only chat, with nothing red anywhere.
     *
     * The NULL branch has to be spelled out. Measured on a dev server against
     * the test branch: 63 rows in one league, 2 with source NULL, and this
     * WHERE returned 0 before the OR and 2 after.
     */
    where.AND = [{ OR: [{ source: null }, { NOT: excluded }] }]
  }
  const requestingUserId = options.requestingUserId
  if (requestingUserId) {
    where.OR = [{ isPrivate: false }, { isPrivate: true, visibleToUserId: requestingUserId }]
  } else {
    where.isPrivate = false
  }
  const rows = await prisma.leagueChatMessage.findMany({
    where: {
      ...where,
      ...(options.before ? { createdAt: { lt: options.before } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: includeUser,
  })
  const reportLeague = rows.some(row => row.type === 'host_announcement' && (row.metadata as Record<string, unknown> | null)?.zombieWeeklyUpdate === true)
    ? await prisma.zombieLeague.findUnique({ where: { leagueId }, select: { isPaid: true } })
    : null
  return rows.reverse().map((m) => {
    const rowPriv = m as {
      isPrivate?: boolean
      visibleToUserId?: string | null
      messageSubtype?: string | null
      mentionedUserIds?: string[]
      globalBroadcastId?: string | null
    }
    const rawMeta = ((m as { metadata?: Record<string, unknown> }).metadata ?? null) as Record<
      string,
      unknown
    > | null
    const outbreak = m.type === 'host_announcement' && rawMeta?.zombieWeeklyUpdate === true
    const freeReport = outbreak && reportLeague?.isPaid === false
    const discordAuthorName =
      typeof rawMeta?.discordAuthorName === 'string' ? rawMeta.discordAuthorName : null
    const discordAuthorAvatarUrl =
      typeof rawMeta?.discordAuthorAvatarUrl === 'string' ? rawMeta.discordAuthorAvatarUrl : null
    const src = (m as { source?: string | null }).source ?? null
    const base = {
      id: m.id,
      threadId: `league:${leagueId}`,
      /*
       * ⚠ THIS WAS STORED AND DROPPED ON READ. `LeagueChatMessage.parentMessageId`
       * is a real indexed column, `PlatformChatMessage` has always declared the
       * field ("if set, this message is a reply to another message"), and the
       * write path accepts it — but this mapper never put it in the row it
       * returns, so every reply came back to the client looking like an ordinary
       * message and no surface could render what it was answering.
       */
      parentMessageId: (m as { parentMessageId?: string | null }).parentMessageId ?? null,
      channelSource: src,
      senderUserId: m.user?.id ?? null,
      senderName: outbreak ? 'AllFantasy' : discordAuthorName || m.user?.displayName || m.user?.username || 'Manager',
      senderUsername: m.user?.username ?? null,
      senderAvatarUrl: discordAuthorAvatarUrl ?? m.user?.avatarUrl ?? null,
      senderAvatarPreset: m.user?.profile?.avatarPreset ?? null,
      messageType: m.type || 'text',
      body: freeReport ? removeFinancialReportCopy(m.message || '') : m.message || '',
      createdAt: m.createdAt.toISOString(),
    }
    const baseMeta = { ...rawMeta }
    if (freeReport && baseMeta.outbreakReport && typeof baseMeta.outbreakReport === 'object') {
      const { prize: _prize, ...report } = baseMeta.outbreakReport as Record<string, unknown>
      baseMeta.outbreakReport = report
    }
    const withImage = (m as { imageUrl?: string | null }).imageUrl
      ? { ...baseMeta, imageUrl: (m as { imageUrl?: string | null }).imageUrl }
      : baseMeta
    const privacy =
      rowPriv.isPrivate || rowPriv.messageSubtype || rowPriv.globalBroadcastId
        ? {
            isPrivate: Boolean(rowPriv.isPrivate),
            visibleToUserId: rowPriv.visibleToUserId ?? undefined,
            messageSubtype: rowPriv.messageSubtype ?? undefined,
            mentionedUserIds: rowPriv.mentionedUserIds ?? undefined,
            globalBroadcastId: rowPriv.globalBroadcastId ?? undefined,
          }
        : {}
    const withPresence = {
      ...withImage,
      lastActiveAt: m.createdAt.toISOString(),
      ...privacy,
    }
    const meta = Object.keys(withPresence).length > 0 ? withPresence : undefined
    return withChimmyIdentity(meta ? { ...base, metadata: meta } : base, rawMeta)
  }).map((message) => {
    const metadata =
      'metadata' in message
        ? (message.metadata as Record<string, unknown> | undefined)
        : undefined
    const deleted = Boolean(metadata?.deletedAt)
    return deleted ? { ...message, body: '[message deleted]' } : message
  })
}

export async function createLeagueChatMessage(
  leagueId: string,
  userId: string,
  message: string,
  options: {
    /** Server-owned deterministic row id; duplicate sends return null. */
    idempotencyKey?: string
    type?: string
    imageUrl?: string | null
    metadata?: Record<string, unknown>
    source?: string | null
    discordMessageId?: string | null
    sourceDiscord?: boolean
    isPrivate?: boolean
    visibleToUserId?: string | null
    messageSubtype?: string | null
    mentionedUserIds?: string[]
    globalBroadcastId?: string | null
    parentMessageId?: string | null
  }
): Promise<PlatformChatMessage | null> {
  const source =
    typeof options.source === 'string' && options.source.trim()
      ? options.source.trim()
      : options.source === null
        ? null
        : null
  const created = await prisma.leagueChatMessage.create({
    data: {
      ...(options.idempotencyKey ? { id: options.idempotencyKey } : {}),
      leagueId,
      userId,
      message,
      type: options.type ?? 'text',
      imageUrl: options.imageUrl ?? null,
      metadata: toPrismaNullableJsonInput(options.metadata),
      source,
      discordMessageId: options.discordMessageId ?? null,
      sourceDiscord: options.sourceDiscord ?? false,
      isPrivate: options.isPrivate ?? false,
      visibleToUserId: options.visibleToUserId ?? null,
      messageSubtype: options.messageSubtype ?? null,
      mentionedUserIds: options.mentionedUserIds ?? [],
      globalBroadcastId: options.globalBroadcastId ?? null,
      parentMessageId: options.parentMessageId ?? null,
    },
    include: includeUser,
  }).catch((error: unknown) => {
    if (options.idempotencyKey && (error as { code?: string })?.code === 'P2002') return null
    throw error
  })
  if (!created) return null
  const withUser = created as typeof created & {
    user?: {
      id: string
      username: string | null
      displayName: string | null
      avatarUrl: string | null
      profile?: { avatarPreset?: string | null } | null
    }
  }
  const cm = (created as { metadata?: Record<string, unknown> }).metadata
  const inboundName = typeof cm?.discordAuthorName === 'string' ? cm.discordAuthorName : null
  const inboundAvatar =
    typeof cm?.discordAuthorAvatarUrl === 'string' ? cm.discordAuthorAvatarUrl : null
  const out: PlatformChatMessage = {
    id: created.id,
    threadId: `league:${leagueId}`,
    parentMessageId: created.parentMessageId ?? null,
    channelSource: created.source ?? null,
    senderUserId: withUser.user?.id ?? created.userId,
    senderName: inboundName || withUser.user?.displayName || withUser.user?.username || 'Manager',
    senderUsername: withUser.user?.username ?? null,
    senderAvatarUrl: inboundAvatar ?? withUser.user?.avatarUrl ?? null,
    senderAvatarPreset: withUser.user?.profile?.avatarPreset ?? null,
    messageType: created.type || 'text',
    body: created.message || '',
    createdAt: created.createdAt.toISOString(),
  }
  const cr = created as {
    imageUrl?: string | null
    metadata?: Record<string, unknown>
    isPrivate?: boolean
    visibleToUserId?: string | null
    messageSubtype?: string | null
    mentionedUserIds?: string[]
    globalBroadcastId?: string | null
  }
  if (
    created.imageUrl ||
    cr.metadata ||
    cr.isPrivate ||
    cr.messageSubtype ||
    cr.globalBroadcastId
  ) {
    const baseMeta = (cr.metadata ?? {}) as Record<string, unknown>
    out.metadata = {
      ...baseMeta,
      ...(created.imageUrl && { imageUrl: created.imageUrl }),
      lastActiveAt: created.createdAt.toISOString(),
      ...(cr.isPrivate ? { isPrivate: true } : {}),
      ...(cr.visibleToUserId ? { visibleToUserId: cr.visibleToUserId } : {}),
      ...(cr.messageSubtype ? { messageSubtype: cr.messageSubtype } : {}),
      ...(cr.mentionedUserIds?.length ? { mentionedUserIds: cr.mentionedUserIds } : {}),
      ...(cr.globalBroadcastId ? { globalBroadcastId: cr.globalBroadcastId } : {}),
    }
  }
  return withChimmyIdentity(out, cm)
}

export async function updateLeagueChatMessage(
  messageId: string,
  updates: { message?: string; metadata?: Record<string, unknown> }
): Promise<{ id: string } | null> {
  const data: { message?: string; metadata?: ReturnType<typeof toPrismaNullableJsonInput> } = {}
  if (typeof updates.message === 'string') data.message = updates.message
  if (updates.metadata && typeof updates.metadata === 'object') {
    data.metadata = toPrismaNullableJsonInput(updates.metadata)
  }
  if (!Object.keys(data).length) return null
  try {
    const row = await prisma.leagueChatMessage.update({
      where: { id: messageId },
      data,
      select: { id: true },
    })
    return row
  } catch {
    return null
  }
}
