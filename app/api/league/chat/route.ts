import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { teamAvatarFallback } from '@/lib/league-chat/teamAvatarFallback'
import { resolveLeagueAccess } from '@/lib/league-access'
import {
  createLeagueChatMessage,
  getLeagueChatMessages,
} from '@/lib/league-chat/LeagueChatMessageService'
import { syncOutboundLeagueChat } from '@/lib/discord/sync-outbound'
import type { BigBrotherChannelKey } from '@/lib/big-brother/BigBrotherChatChannels'
import {
  bbChannelOfMessage,
  getBbChatAccess,
  isBbChannelKey,
  resolveBbWriteChannel,
} from '@/lib/big-brother/bbChatChannelAccess'
import { sanitizeClientMessageMetadata } from '@/lib/chat-core/clientMessageInput'
import { processBigBrotherLeagueChatInput } from '@/lib/big-brother/chimmyCommandHandler'
import { processIdpLeagueChatInput } from '@/lib/idp/idpChimmyLeagueChat'
import { processDevyLeagueChatInput } from '@/lib/devy/devyChimmyLeagueChat'
import { processC2cLeagueChatInput } from '@/lib/c2c/c2cChimmyLeagueChat'
import { isChimmyPrivateMessage, parseAtMentions } from '@/lib/chat-core/mentionPrivacyFilter'
import { markViewingChat, readChatPresence } from '@/lib/chat-core/chatPresence'
import { redactPollForViewer } from '@/lib/chat-core/messagePolls'
import { syncTradeCardsForLeague } from '@/lib/league-chat/tradeChatCards'
import { generateChimmyPrivateReply } from '@/lib/chat-core/chimmyPrivateReply'
import { activateSGLivePower } from '@/lib/survivor-guillotine/live'
import { decisionAnswerMeta } from '@/lib/chimmy/decisionAnswerContract'
import { getLeagueMemberUserIds } from '@/lib/league-chat/leagueMemberIds'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { resolveLeagueMentionIds } from '@/lib/chat-core/resolveMentionTargets'
import { markLeagueChatRead } from '@/lib/chat-core/leagueChatRead'
import { queueLeagueChatNotifications } from '@/lib/chat-notifications/chatMessageNotifier'
import { readLeagueDraftLink } from '@/lib/league-chat/readLeagueDraftLink'
import { DRAFT_ROOM_ONLY_TYPES, resolveIncludeDraft } from '@/lib/league-chat/draftChatLink'
import { getBlockedUserIdsForRead } from '@/lib/moderation/BlockUserService'
import { filterMessagesByBlocked } from '@/lib/moderation/SafetyVisibilityResolver'
import { isSurvivorLeague } from '@/lib/survivor/SurvivorLeagueConfig'
import { parseSurvivorCommand } from '@/lib/survivor/SurvivorCommandParser'
import { processSurvivorOfficialCommand } from '@/lib/survivor/SurvivorOfficialCommandService'
import { handleChimmyPrivateMessage } from '@/lib/survivor/chimmyHandler'
import { isSurvivorChimmyAsk } from '@/lib/survivor/survivorRulesAnswers'
import { messageInLeagueChannel, parseLeagueChatChannel, withLeagueChannel } from '@/lib/league-chat/leagueChatChannels'
import { canPostInGraveyard, GRAVEYARD_POST_REFUSAL } from '@/lib/guillotine/graveyardChat'

function toStringValue(value: unknown, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function gifUrlFromMetadata(meta: Record<string, unknown> | undefined): string | null {
  if (!meta) return null
  const g = meta.gifUrl ?? meta.previewUrl ?? meta.imageUrl
  return typeof g === 'string' ? g : null
}

/*
 * Membership via lib/league-access — THE canonical predicate (owner,
 * RedraftLeagueMember, Roster.platformUserId, LeagueTeam.claimedByUserId).
 * The inline check this replaces accepted only owner + claimed teams, which
 * 403'd roster-backed members of imported leagues — the largest membership
 * population (see lib/league-access.ts). Strict superset of the old check:
 * non-members still get 403.
 */
async function canAccessLeague(leagueId: string, userId: string) {
  return (await resolveLeagueAccess(leagueId, userId)) != null
}

function createdAtToUnixMs(createdAt: string): number {
  const t = new Date(createdAt).getTime()
  return Number.isFinite(t) ? t : Date.now()
}

function toClientMessage(message: {
  id: string
  parentMessageId?: string | null
  senderUserId?: string | null
  senderName: string | null
  senderAvatarUrl: string | null
  body: string
  createdAt: string
  messageType?: string | null
  metadata?: Record<string, unknown> | null
  /** `'draft'` when the row was posted in the draft room; null for league chat. */
  channelSource?: string | null
}) {
  const authorName = message.senderName ?? 'Manager'
  const authorAvatarUrl = message.senderAvatarUrl ?? null
  const createdMs = createdAtToUnixMs(message.createdAt)
  return {
    id: message.id,
    parentMessageId: message.parentMessageId ?? null,
    authorId: message.senderUserId ?? '',
    authorName,
    authorAvatarUrl,
    /** Sleeper-style field names — pass through to clients */
    author_display_name: authorName,
    author_avatar: authorAvatarUrl,
    text: message.body,
    createdAt: message.createdAt,
    /** Unix timestamp in ms (Sleeper-compatible) */
    created: createdMs,
    messageType: message.messageType ?? 'text',
    metadata: message.metadata ?? null,
    /*
     * Where the row was posted. League chat labels a draft-room message as one, instead of
     * leaving the reader to wonder why somebody is talking about ADP in the middle of week 3.
     */
    source: message.channelSource ?? null,
  }
}

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) {
    return NextResponse.json({ error: 'leagueId required' }, { status: 400 })
  }

  const allowed = await canAccessLeague(leagueId, userId)
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  /*
   * 🛑 BLOCKS WERE NOT APPLIED HERE AT ALL (found 2026-09-25). The shared-thread view of this same
   * league (`/api/shared/chat/threads/league:<id>/messages`) hides the messages of people the viewer
   * has blocked; this route — the one the comms drawer reads — showed them. Same fail-closed lookup
   * as that route: one retry, then a 503 rather than an unfiltered transcript. The viewer's own
   * messages always stay (nobody can block themselves, and this does not depend on that).
   */
  let blockSet: Set<string>
  try {
    blockSet = new Set(await getBlockedUserIdsForRead(userId))
  } catch {
    console.warn('[league/chat] block list unavailable; refusing to serve an unfiltered read')
    return NextResponse.json(
      { error: 'Messages are temporarily unavailable. Try again in a moment.' },
      { status: 503 },
    )
  }
  blockSet.delete(userId)

  /*
   * `markRead=1` means the person is looking at this chat right now, so the chat bubble stops
   * counting its messages (lib/chat-core/leagueChatRead.ts). Opt-in per request on purpose: a
   * background poll of the same route must never mark anything read.
   */
  if (req.nextUrl.searchParams?.get('markRead') === '1') {
    void markLeagueChatRead(userId, leagueId)
  }

  /* The room rule lives in lib/big-brother/bbChatChannelAccess.ts — shared with every other reader. */
  const bbAccess = await getBbChatAccess(leagueId, userId)
  let selectedBbChannel: BigBrotherChannelKey | null = null
  if (bbAccess) {
    const requested = req.nextUrl.searchParams?.get('channel')?.trim()
    selectedBbChannel = isBbChannelKey(requested) ? requested : 'main'
    if (!bbAccess.readable.has(selectedBbChannel)) {
      return NextResponse.json({ error: 'Forbidden channel' }, { status: 403 })
    }
  }

  const limit = Math.min(Number(req.nextUrl.searchParams?.get('limit') || '50'), 100)
  /*
   * Is a draft running, and where is its room? League chat shows a way in while it is.
   * Never throws — see readLeagueDraftLink.
   */
  const draftLink = await readLeagueDraftLink(leagueId)
  /*
   * A VIEW preference, not a stored setting. The draft room already mirrors its
   * messages here; this decides whether the reader sees them, and it is a query
   * parameter precisely so it needs no per-league storage and no migration.
   *
   * `includeDraft=1` / `=0` is the reader's explicit choice. With none, the draft room is
   * folded in while a draft is live — the one time the two chats are about the same thing.
   * Pick announcements stay in the draft room either way (DRAFT_ROOM_ONLY_TYPES).
   */
  const includeDraftRoom = resolveIncludeDraft(
    req.nextUrl.searchParams?.get('includeDraft'),
    Boolean(draftLink?.live),
  )
  const messages = await getLeagueChatMessages(leagueId, {
    limit,
    requestingUserId: userId,
    includeDraftRoom,
    ...(includeDraftRoom ? { excludeMessageTypes: [...DRAFT_ROOM_ONLY_TYPES] } : {}),
  })
  /*
   * ⚠ A PIN IS STORED AS A CHAT ROW WHOSE BODY IS JSON. `/pin` writes a
   * `type: 'pin'` LeagueChatMessage carrying `{ messageId, snippet }`, and this
   * GET has never filtered by type — so the moment anything could pin, every
   * pin would also render in the stream as a line of raw JSON. Production has
   * no pin rows yet, which is the only reason this is not already visible.
   *
   * The pinned board reads them through `/pinned`; the transcript should not.
   */
  const withoutPins = messages.filter((message) => (message.messageType ?? 'text') !== 'pin')

  /*
   * League channels (#general / #trash-talk / #trades / #waivers — lib/league-chat/leagueChatChannels.ts).
   * Only when the reader names one, and never in a Big Brother league, whose rooms are its own. A
   * request without `leagueChannel` gets the whole transcript, exactly as before, so the comms drawer
   * and every older caller are unchanged.
   */
  const leagueChannel = bbAccess ? null : parseLeagueChatChannel(req.nextUrl.searchParams?.get('leagueChannel'))
  const inRoom = selectedBbChannel
    ? withoutPins.filter((message) => bbChannelOfMessage(message) === selectedBbChannel)
    : leagueChannel
      ? withoutPins.filter((message) => messageInLeagueChannel(message, leagueChannel))
      : withoutPins
  const filteredMessages = filterMessagesByBlocked(inRoom, blockSet)

  /*
   * Presence beacon. Folded into the poll the drawer already makes rather than
   * given a route of its own — this repo is at the platform's route ceiling —
   * and deliberately after the access check, so viewing is only recorded for a
   * league the caller is actually allowed to read.
   *
   * Both calls are best-effort inside their own module. A chat that failed to
   * load because presence failed would be a worse product than a chat with no
   * presence strip.
   */
  /*
   * Card any trades that arrived since the last look. Folded into the read the
   * drawer already makes rather than given a cron or a route: it throttles
   * itself to one scan every five minutes per league, never throws, and its
   * first run for a league posts nothing at all.
   */
  await syncTradeCardsForLeague(leagueId)

  const presenceScope = { kind: 'league' as const, id: leagueId }
  await markViewingChat(presenceScope, {
    userId,
    resolveName: async () => {
      const row = await prisma.appUser.findUnique({
        where: { id: userId },
        select: { displayName: true, username: true },
      })
      return row?.displayName || row?.username || null
    },
  })
  const presence = await readChatPresence(presenceScope)
  const teamAvatars = await teamAvatarFallback(leagueId, filteredMessages)

  return NextResponse.json({
    /*
     * So the client can tell which reactions are the viewer's own. The stored
     * entry lists user ids and the drawer has never known who it is rendering
     * for; without this a reaction could be displayed but not un-done.
     */
    viewerUserId: userId,
    presence,
    /** Whether draft-room messages are in this transcript, so the toggle can say so. */
    includeDraft: includeDraftRoom,
    /** The league's current draft, or null when it has none. */
    draft: draftLink,
    messages: filteredMessages.map((message) =>
      toClientMessage({
        id: message.id,
        parentMessageId: message.parentMessageId ?? null,
        senderUserId: message.senderUserId ?? null,
        senderName: message.senderName ?? null,
        senderAvatarUrl:
          message.senderAvatarUrl ?? (message.senderUserId ? teamAvatars.get(message.senderUserId) : null) ?? null,
        body: message.body,
        createdAt: message.createdAt,
        messageType: message.messageType ?? 'text',
        channelSource: message.channelSource ?? null,
        /*
         * Anonymous polls, and open polls whose results show after close, are
         * redacted HERE, on the way out. The ids stay in the database because
         * refusing a second vote means knowing who has already voted; what
         * changes is what other members can see.
         */
        metadata: (redactPollForViewer(message.metadata ?? null, userId) ?? null) as
          | Record<string, unknown>
          | null,
      })
    ),
  })
}

export async function POST(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const leagueId = toStringValue(body?.leagueId).trim()
  const message = toStringValue(body?.message).trim()
  const metadataRaw = body?.metadata
  const rawMetadata =
    metadataRaw && typeof metadataRaw === 'object' && !Array.isArray(metadataRaw)
      ? (metadataRaw as Record<string, unknown>)
      : undefined
  /*
   * 🛑 NEVER STORE THE CLIENT'S METADATA AS SENT. Only the keys a composer legitimately writes
   * survive (lib/chat-core/clientMessageInput.ts); `discordAuthorName`, reactions, votes, trade
   * cards and the rest are server-owned, and the read path trusts them.
   */
  const metadata = sanitizeClientMessageMetadata(rawMetadata)

  if (!leagueId) {
    return NextResponse.json({ error: 'leagueId required' }, { status: 400 })
  }

  const metaStr = rawMetadata ? JSON.stringify(rawMetadata) : ''
  if (metaStr.length > 120_000) {
    return NextResponse.json({ error: 'Metadata too large' }, { status: 400 })
  }

  /*
   * `bbChannel` is not rich content, but the dashboard panel sends it on every Big Brother message and
   * this test has always counted it — which is what keeps that panel's plain text out of the Chimmy
   * command handlers below. Counting it still preserves that; changing it is a product decision.
   */
  const hasRich =
    Boolean(metadata) ||
    Boolean(rawMetadata && Object.prototype.hasOwnProperty.call(rawMetadata, 'bbChannel')) ||
    Boolean(toStringValue(body?.gifId)) ||
    Boolean(body?.poll) ||
    (Array.isArray(body?.attachments) && body.attachments.length > 0)

  if (!message && !hasRich) {
    return NextResponse.json({ error: 'message or media payload required' }, { status: 400 })
  }
  if (message.length > 1000) {
    return NextResponse.json({ error: 'Message too long' }, { status: 400 })
  }

  const allowed = await canAccessLeague(leagueId, userId)
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const bbWrite = await resolveBbWriteChannel(leagueId, userId, rawMetadata)
  if (!bbWrite.ok) {
    return NextResponse.json({ error: 'Forbidden channel' }, { status: 403 })
  }
  /* Non-null exactly when this is a Big Brother league: the room the sender may post in. */
  const selectedBbChannel: BigBrotherChannelKey | null = bbWrite.channel
  const bigBrotherLeague = selectedBbChannel !== null

  /* The league channel is server-stamped from a validated body field; a Big Brother room wins. */
  const leagueChannel = bigBrotherLeague ? null : parseLeagueChatChannel(body?.leagueChannel)
  // #graveyard is a Guilly league's room for chopped managers (lib/guillotine/graveyardChat.ts).
  if (leagueChannel === 'graveyard' && !(await canPostInGraveyard(leagueId, userId))) {
    return NextResponse.json({ error: GRAVEYARD_POST_REFUSAL }, { status: 403 })
  }
  const finalMetadata = selectedBbChannel
    ? { ...(metadata ?? {}), bbChannel: selectedBbChannel }
    : withLeagueChannel(metadata as Record<string, unknown> | undefined, leagueChannel)

  let bbProcessed: Awaited<ReturnType<typeof processBigBrotherLeagueChatInput>> | null = null
  if (!hasRich && message.trim() && bigBrotherLeague) {
    bbProcessed = await processBigBrotherLeagueChatInput(leagueId, userId, message)
    if (bbProcessed.outcome === 'suppress_public') {
      return NextResponse.json({
        suppressed: true,
        privateChimmyNotice: bbProcessed.privateNotice,
      })
    }
  }

  let c2cProcessed: Awaited<ReturnType<typeof processC2cLeagueChatInput>> | null = null
  let devyProcessed: Awaited<ReturnType<typeof processDevyLeagueChatInput>> | null = null
  let idpProcessed: Awaited<ReturnType<typeof processIdpLeagueChatInput>> | null = null
  if (!hasRich && message.trim() && !bigBrotherLeague) {
    c2cProcessed = await processC2cLeagueChatInput(leagueId, userId, message)
    if (c2cProcessed?.outcome === 'suppress_public') {
      return NextResponse.json({
        suppressed: true,
        privateChimmyNotice: c2cProcessed.privateNotice,
      })
    }
  }
  if (!hasRich && message.trim() && !bigBrotherLeague && c2cProcessed === null) {
    devyProcessed = await processDevyLeagueChatInput(leagueId, userId, message)
    if (devyProcessed?.outcome === 'suppress_public') {
      return NextResponse.json({
        suppressed: true,
        privateChimmyNotice: devyProcessed.privateNotice,
      })
    }
  }
  if (!hasRich && message.trim() && !bigBrotherLeague && c2cProcessed === null && devyProcessed === null) {
    idpProcessed = await processIdpLeagueChatInput(leagueId, userId, message)
    if (idpProcessed?.outcome === 'suppress_public') {
      return NextResponse.json({
        suppressed: true,
        privateChimmyNotice: idpProcessed.privateNotice,
      })
    }
  }

  const wantsChimmyPrivateDm =
    !hasRich &&
    message.trim() &&
    isChimmyPrivateMessage(message) &&
    !(bbProcessed?.outcome === 'post_user_and_chimmy' && (bbProcessed.chimmyMessages?.length ?? 0) > 0) &&
    !(c2cProcessed?.outcome === 'post_user_and_chimmy' && (c2cProcessed.chimmyMessages?.length ?? 0) > 0) &&
    !(devyProcessed?.outcome === 'post_user_and_chimmy' && (devyProcessed.chimmyMessages?.length ?? 0) > 0) &&
    !(idpProcessed?.outcome === 'post_user_and_chimmy' && (idpProcessed.chimmyMessages?.length ?? 0) > 0)

  if (wantsChimmyPrivateDm) {
    const privateUserMsg = await createLeagueChatMessage(leagueId, userId, message, {
      metadata: finalMetadata,
      isPrivate: true,
      visibleToUserId: userId,
      messageSubtype: 'chimmy_private',
    })
    if (!privateUserMsg) {
      return NextResponse.json({ error: 'Failed to send message' }, { status: 500 })
    }
    let decision: ReturnType<typeof decisionAnswerMeta> | undefined
    const survivorVote = (['vote', 'shot_in_the_dark'].includes(parseSurvivorCommand(message).intent) || /^@chimmy\s+vote(?:\s|$)/i.test(message)) && await isSurvivorLeague(leagueId)
    const voteResult = survivorVote
      ? await processSurvivorOfficialCommand({ leagueId, userId, command: message, source: 'private_chimmy' })
      : null
    let sgReply: string | null = null
    if (/^@chimmy\s+(?:use|play)\s+(?:idol|token)\b/i.test(message)) {
      try { sgReply = (await activateSGLivePower(leagueId, userId, message))?.reply ?? null }
      catch (error) { sgReply = error instanceof Error ? error.message : 'Power activation failed.' }
    }
    // In a Survivor league, rules questions and questions about your own game go to the Survivor
    // host, which answers from this league's settings; everything else stays with general Chimmy.
    const survivorAsk = !sgReply && !voteResult?.handled && isSurvivorChimmyAsk(message) && await isSurvivorLeague(leagueId)
    const replyText = sgReply ?? (voteResult?.handled
      ? voteResult.ok
        ? voteResult.message ?? 'Your vote was recorded privately.'
        : `${voteResult.error ?? 'Vote was not recorded.'} To vote, send @Chimmy @manager or @Chimmy vote @manager.`
      : survivorAsk
        ? await handleChimmyPrivateMessage(leagueId, userId, message)
        : await generateChimmyPrivateReply(message, { leagueId, userId, onDecision: result => { decision = decisionAnswerMeta(result) } }))
    const leagueRow = await prisma.league.findUnique({
      where: { id: leagueId },
      select: { userId: true },
    })
    const announcerId = leagueRow?.userId ?? userId
    /*
     * "Share with league" (2026-11-16): only a GENERAL Chimmy answer may be shared. A Survivor vote, an
     * idol or token play, or a Survivor host reply is a secret game move — never shareable. The link to
     * the question lets the share post both. lib/league-chat/shareChimmyAnswer.ts checks both keys.
     */
    const shareable = !sgReply && !voteResult?.handled && !survivorAsk && Boolean(replyText?.trim())
    const privateChimmyMsg = await createLeagueChatMessage(leagueId, announcerId, replyText, {
      type: 'system',
      isPrivate: true,
      visibleToUserId: userId,
      messageSubtype: 'chimmy_private',
      metadata: {
        isSystem: true,
        chimmyPrivateReply: true,
        ...(decision ? { decision } : {}),
        ...(shareable ? { chimmyShareable: true, questionMessageId: privateUserMsg.id } : {}),
      },
    })

    return NextResponse.json({
      message: toClientMessage({
        id: privateUserMsg.id,
        senderUserId: privateUserMsg.senderUserId ?? null,
        senderName: privateUserMsg.senderName ?? 'Manager',
        senderAvatarUrl: privateUserMsg.senderAvatarUrl ?? null,
        body: privateUserMsg.body,
        createdAt: privateUserMsg.createdAt,
        messageType: privateUserMsg.messageType ?? 'text',
        metadata: privateUserMsg.metadata ?? null,
      }),
      extraMessages: privateChimmyMsg
        ? [
            toClientMessage({
              id: privateChimmyMsg.id,
              senderUserId: privateChimmyMsg.senderUserId ?? null,
              senderName: privateChimmyMsg.senderName ?? 'Chimmy',
              senderAvatarUrl: privateChimmyMsg.senderAvatarUrl ?? null,
              body: privateChimmyMsg.body,
              createdAt: privateChimmyMsg.createdAt,
              messageType: privateChimmyMsg.messageType ?? 'text',
              metadata: privateChimmyMsg.metadata ?? null,
            }),
          ]
        : [],
    })
  }

  const bodyText =
    message ||
    (metadata?.gifUrl || metadata?.giphyId || metadata?.gifId ? '🎬 GIF' : '') ||
    (metadata?.poll ? '📊 Poll' : '') ||
    (metadata?.attachments ? '📎 Media' : '') ||
    '[Media]'

  const mentionInfo = parseAtMentions(message)
  /*
   * The column and the service option have both existed the whole time; this
   * route simply never read the field off the body, so a reply sent from the
   * comms drawer was stored as a top-level message.
   */
  const parentMessageId =
    typeof body?.parentMessageId === 'string' && body.parentMessageId.trim().length > 0
      ? body.parentMessageId.trim()
      : undefined

  const created = await createLeagueChatMessage(leagueId, userId, bodyText, {
    metadata: finalMetadata,
    messageSubtype: mentionInfo.hasAll ? 'at_all' : null,
    mentionedUserIds: await resolveLeagueMentionIds(leagueId, userId, mentionInfo.userMentions),
    parentMessageId,
  })
  if (!created) {
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 })
  }

  const chimmyBatch =
    bbProcessed?.outcome === 'post_user_and_chimmy' && bbProcessed.chimmyMessages.length > 0
      ? bbProcessed.chimmyMessages
      : c2cProcessed?.outcome === 'post_user_and_chimmy' && c2cProcessed.chimmyMessages.length > 0
        ? c2cProcessed.chimmyMessages
        : devyProcessed?.outcome === 'post_user_and_chimmy' && devyProcessed.chimmyMessages.length > 0
          ? devyProcessed.chimmyMessages
          : idpProcessed?.outcome === 'post_user_and_chimmy' && idpProcessed.chimmyMessages.length > 0
            ? idpProcessed.chimmyMessages
            : []

  const extraMessages: ReturnType<typeof toClientMessage>[] = []
  if (chimmyBatch.length > 0) {
    const leagueRow = await prisma.league.findUnique({
      where: { id: leagueId },
      select: { userId: true },
    })
    const announcerId = leagueRow?.userId
    if (announcerId) {
      for (const chimmy of chimmyBatch) {
        const row = await createLeagueChatMessage(leagueId, announcerId, chimmy.text, {
          type: 'system',
          metadata: {
            isSystem: true,
            chimmy: true,
            ...(bbProcessed?.outcome === 'post_user_and_chimmy' ? { bigBrother: true } : {}),
            ...(c2cProcessed?.outcome === 'post_user_and_chimmy' ? { c2c: true } : {}),
            ...(devyProcessed?.outcome === 'post_user_and_chimmy' ? { devy: true } : {}),
            ...(idpProcessed?.outcome === 'post_user_and_chimmy' ? { idp: true } : {}),
            ...(bigBrotherLeague && selectedBbChannel ? { bbChannel: selectedBbChannel } : {}),
            ...(leagueChannel && leagueChannel !== 'general' ? { leagueChannel } : {}),
            ...(chimmy.metadata ?? {}),
          },
        })
        if (row) {
          extraMessages.push(
            toClientMessage({
              id: row.id,
              senderUserId: row.senderUserId ?? null,
              senderName: row.senderName ?? 'AllFantasy',
              senderAvatarUrl: row.senderAvatarUrl ?? null,
              body: row.body,
              createdAt: row.createdAt,
              messageType: row.messageType ?? 'text',
              metadata: row.metadata ?? null,
            })
          )
        }
      }
    }
  }

  // Keep the outbound relay alive until Discord accepts or rejects it. Returning
  // first can cancel an unawaited task in a serverless request.
  await syncOutboundLeagueChat({
    leagueId,
    messageId: created.id,
    authorName: created.senderName ?? 'Manager',
    authorAvatarUrl: created.senderAvatarUrl ?? null,
    text: created.body,
    gifUrl: gifUrlFromMetadata(metadata),
  }).catch((error) => {
    console.warn('[league/chat] Discord relay failed', error)
  })

  /*
   * "New message in your league chat" — bell and push for members who turned the League chat
   * messages category on (it is OFF by default on every channel). Fire-and-forget, after the save.
   * A Big Brother side room is narrower than the league, so only its main room is announced.
   */
  queueLeagueChatNotifications({
    leagueId,
    messageId: created.id,
    senderUserId: userId,
    messageType: created.messageType ?? 'text',
    body: message,
    metadata: finalMetadata ?? null,
    source: bigBrotherLeague && selectedBbChannel && selectedBbChannel !== 'main' ? `big_brother:${selectedBbChannel}` : 'league',
  })

  if (mentionInfo.hasAll) {
    const sender = await prisma.appUser.findUnique({
      where: { id: userId },
      select: { displayName: true, username: true },
    })
    // Never the sender's email: this text goes into every member's bell, push and inbox.
    const senderName = sender?.displayName || sender?.username || 'Someone'
    void getLeagueMemberUserIds(leagueId).then((ids) => {
      const targets = ids.filter((id) => id !== userId)
      if (targets.length === 0) return
      return dispatchNotification({
        userIds: targets,
        category: 'league_announcements',
        productType: 'app',
        type: 'at_all',
        title: '@all in league chat',
        body: `${senderName} mentioned everyone in the league chat.`,
        severity: 'low',
        actionHref: `/league/${encodeURIComponent(leagueId)}?openChat=league&message=${encodeURIComponent(created.id)}`,
        actionLabel: 'Open chat',
        skipChannels: { email: true, sms: true },
        meta: { leagueId, messageId: created.id },
        dedupePrefix: `at_all:${created.id}`,
      })
    })
  }

  return NextResponse.json({
    message: toClientMessage({
      id: created.id,
      senderUserId: created.senderUserId ?? null,
      senderName: created.senderName ?? 'Manager',
      senderAvatarUrl: created.senderAvatarUrl ?? null,
      body: created.body,
      createdAt: created.createdAt,
      messageType: created.messageType ?? 'text',
      metadata: created.metadata ?? null,
    }),
    ...(extraMessages.length > 0 ? { extraMessages } : {}),
  })
}

