import { prisma } from '@/lib/prisma'
import { createHash } from 'node:crypto'
import { postLeagueChatEmbed, isBotConfigured } from '@/lib/discord/bot'
import { channelLink } from '@/lib/discord/deepLinks'
import { readSafeGif, type RichMeta } from '@/lib/rich-message/messageGif'
import { CHIMMY_DISPLAY_NAME, isChimmyAuthored } from '@/lib/league-chat/chimmyIdentity'

export type OutboundSyncInput = {
  leagueId: string
  messageId: string
  authorName: string
  authorAvatarUrl: string | null
  text: string
}

/**
 * Only the league's MAIN chat is ever copied to Discord. `source` null (or the
 * literal 'league') is main league chat; anything else is a narrower room that
 * happens to live in the same table — 'draft' for draft-only chat, and Survivor
 * tribe chats, whose whole point is that the rest of the league cannot read them.
 */
function isMainLeagueChat(source: string | null): boolean {
  return source === null || source === '' || source === 'league'
}

/**
 * Rooms that live INSIDE main league chat rows, marked only in metadata. Big Brother
 * stores its HOH room, have-nots, jury and nominees rooms as ordinary league chat
 * with `metadata.bbChannel` — so a `source` check alone would copy the HOH room's
 * private conversation into the league's Discord. Anything but the main room stays.
 */
function isPrivateRoomMetadata(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false
  const m = metadata as Record<string, unknown>
  if (m.private === true || m.isPrivate === true) return true
  if (typeof m.bbChannel === 'string' && m.bbChannel !== 'main') return true
  return false
}

/**
 * Copy one league chat line into the league's Discord channel, when the
 * commissioner has turned copying on.
 *
 * 🛑 THE MESSAGE ROW DECIDES WHETHER IT MAY LEAVE, NOT THE CALLER. Every caller
 * passes a message id, and the row is read before anything is posted: it must
 * exist, belong to this league, be public (`isPrivate` false, no
 * `visibleToUserId` — that is a Chimmy thread or a secret ballot), be main league
 * chat and not a private room inside it (Big Brother's HOH room and friends), and
 * not have come FROM Discord (a loop). A caller that forgets any of that
 * cannot leak a private line, because the check lives here and not in each caller.
 *
 * Returns `{ synced: false }` for every "not configured / not allowed" case and
 * throws only when Discord itself refused the post — after one bounded retry
 * (see `postMessage`). Callers treat Discord as best-effort: the message is
 * already safe in AllFantasy.
 */
export async function syncOutboundLeagueChat(input: OutboundSyncInput): Promise<{ synced: boolean; discordMessageId?: string }> {
  if (!isBotConfigured()) {
    return { synced: false }
  }

  const row = await prisma.discordLeagueChannel.findFirst({
    where: {
      leagueId: input.leagueId,
      surface: 'league_chat',
      syncEnabled: true,
      syncOutbound: true,
    },
    include: {
      league: { select: { name: true } },
    },
  })

  if (!row) {
    return { synced: false }
  }

  const msg = await prisma.leagueChatMessage.findUnique({
    where: { id: input.messageId },
    select: {
      leagueId: true,
      sourceDiscord: true,
      isPrivate: true,
      visibleToUserId: true,
      source: true,
      metadata: true,
      type: true,
      message: true,
    },
  })
  if (
    !msg ||
    msg.leagueId !== input.leagueId ||
    msg.sourceDiscord ||
    msg.isPrivate ||
    msg.visibleToUserId ||
    !isMainLeagueChat(msg.source) ||
    isPrivateRoomMetadata(msg.metadata)
  ) {
    return { synced: false }
  }

  const leagueName = row.league.name ?? 'League'

  /*
   * The ROW decides who said it, as it decides whether it may leave. A Chimmy post is authored by the
   * league owner (a required FK — see lib/league-chat/chimmyIdentity.ts), so a caller passing the
   * row's sender name would put Chimmy's words under the commissioner's name in Discord. The marker
   * is server-owned, so no member can use this to post as Chimmy either.
   */
  const chimmy = isChimmyAuthored(msg.metadata)
  const media = readSafeGif(msg.metadata as RichMeta, msg.type, msg.message)
  const text = media && (input.text === '🎬 GIF' || (msg.type === 'gif' && input.text === media.url)) ? '' : input.text

  return prisma.$transaction(async tx => {
  // Serialize retries from separate application instances before checking saved delivery.
  const deliveryKey = `${row.channelId}:${input.messageId}`
  // pg_advisory_xact_lock returns PostgreSQL void. Prisma cannot deserialize
  // that result through $queryRaw (P2010); execute it without a result set.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${deliveryKey}, 0))`
  const previous = await tx.discordMessageLink.findFirst({
    where: { leagueMessageId: input.messageId, channelId: row.channelId, direction: 'to_discord' },
    select: { discordMessageId: true },
  })
  if (previous?.discordMessageId) return { synced: true, discordMessageId: previous.discordMessageId }
  const discordMessageId = await postLeagueChatEmbed(row.channelId, {
    authorName: chimmy ? CHIMMY_DISPLAY_NAME : input.authorName,
    authorAvatar: chimmy ? undefined : (input.authorAvatarUrl ?? undefined),
    text,
    gifUrl: media?.url,
    leagueName,
    leagueId: input.leagueId,
    nonce: createHash('sha256').update(deliveryKey).digest('hex').slice(0, 25),
  })

  await tx.discordMessageLink.create({
    data: {
      leagueMessageId: input.messageId,
      discordMessageId,
      direction: 'to_discord',
      guildId: row.guildId,
      channelId: row.channelId,
    },
  })

  return { synced: true, discordMessageId }
  }, { timeout: 40_000, maxWait: 5_000 })
}

/** Fire-and-forget friendly URL for logs / admin (not stored on message by default). */
export function discordChannelUrl(guildId: string, channelId: string): string {
  return channelLink(guildId, channelId)
}
