import 'server-only'

import { prisma } from '@/lib/prisma'
import { CHIMMY_DISPLAY_NAME, isChimmyAuthored } from '@/lib/league-chat/chimmyIdentity'
import { leaguePostText } from '@/lib/league-chat/leaguePostText'
import { toMessagePreview, viewerVisibleMessageWhere } from '@/lib/platform/chat-service'
import type { ThreadUnread } from './unreadCounts'
import type { LeagueUnreadTally } from './leagueUnreadTally'
import { inAppPath, type UnreadPlace } from './unreadPlace'

/**
 * Names and previews for the places `getChatBadge` counted (see unreadPlace.ts for why).
 *
 * ⚠ EACH BUILDER READS NOTHING WHEN ITS COUNT IS ZERO, which is most page loads, and one query when it
 * is not. The rows it describes were already filtered by the count — private rows, blocked senders,
 * Big Brother rooms — so a preview can never show a message the count was not allowed to see.
 */

/** More than anyone scrolls; the count itself is never cut. */
const MAX_PLACES = 30

type Person = { displayName?: string | null; username?: string | null } | null | undefined

/* No email fallback, here or anywhere in chat (chat-service.ts, 2026-09-25). */
const nameOf = (person: Person): string => person?.displayName || person?.username || 'Manager'

/** A recap or an announcement is a title and then paragraphs; the title is the one line worth showing. */
const firstLine = (text: string | null): string | null => text?.split('\n')[0]?.trim() || null

const said = (from: string | null, text: string | null): string | null => (text && from ? `${from}: ${text}` : text)

/** The lines the app writes in place of a message. GIF, Meme and Video read the same in Spanish. */
const LABEL_ES: Record<string, string> = {
  'Message deleted': 'Mensaje eliminado',
  Photo: 'Foto',
  Poll: 'Encuesta',
  'Pinned a message': 'Fijó un mensaje',
  'Commissioner announcement': 'Anuncio del comisionado',
  'Weekly outbreak report': 'Reporte semanal del brote',
}

type Line = { en: string | null; es: string | null }

/**
 * One line of a message, and the same line in Spanish when the app wrote it (`es` is null when it did
 * not). Both go to the phone, so the list follows the language switch without another read.
 *
 * ⚠ THE SPANISH IS MADE FROM THE WHOLE POST AND CUT AFTERWARDS. `leaguePostText` recognises a post by
 * all of its words, and `toMessagePreview` keeps 90 characters.
 */
function lineOf(type: string | null, body: string | null, meta: unknown, bodyEs: string | null = body): Line {
  const label = toMessagePreview(type, null, meta)
  if (label) return { en: label, es: LABEL_ES[label] ?? null }
  // The app's own notes mark their title in bold, and this line is plain text.
  const bold = (meta as Record<string, unknown> | null)?.isSystemMessage === true
  const line = (text: string | null) => {
    const first = firstLine(toMessagePreview(type, text, meta))
    return bold && first ? first.replaceAll('**', '') : first
  }
  return { en: line(body), es: bodyEs === body ? null : line(bodyEs) }
}

const previews = (from: string | null, line: Line): Pick<UnreadPlace, 'preview' | 'previewEs'> => {
  const es = said(from, line.es)
  return { preview: said(from, line.en), ...(es ? { previewEs: es } : {}) }
}

export async function leagueUnreadPlaces(tally: LeagueUnreadTally): Promise<UnreadPlace[]> {
  const leagues = Object.entries(tally.latestByLeague)
    .sort(([, a], [, b]) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, MAX_PLACES)
  if (leagues.length === 0) return []
  const rows = await prisma.leagueChatMessage.findMany({
    where: { id: { in: leagues.map(([, m]) => m.id) } },
    select: {
      leagueId: true,
      type: true,
      message: true,
      metadata: true,
      user: { select: { displayName: true, username: true } },
      league: { select: { name: true } },
    },
  })
  const byLeague = new Map(rows.map((r) => [r.leagueId, r]))
  return leagues.flatMap(([leagueId, latest]): UnreadPlace[] => {
    const row = byLeague.get(leagueId)
    if (!row) return []
    const meta = (row.metadata ?? null) as Record<string, unknown> | null
    const from = isChimmyAuthored(meta)
      ? CHIMMY_DISPLAY_NAME
      : row.type === 'text' || row.type === 'gif' || row.type === 'poll'
        ? typeof meta?.discordAuthorName === 'string' ? meta.discordAuthorName : nameOf(row.user)
        : null
    const line: Line = meta?.zombieWeeklyUpdate === true
      // Its body can carry money lines a free league's reader never sees (outbreakReport.ts).
      ? { en: 'Weekly outbreak report', es: LABEL_ES['Weekly outbreak report'] }
      : lineOf(row.type, row.message, meta, row.message && leaguePostText(row.message, meta, 'es'))
    return [{
      kind: 'league',
      id: leagueId,
      name: row.league?.name || 'League chat',
      count: tally.byLeague[leagueId] ?? 0,
      mentions: tally.mentionsByLeague[leagueId] ?? 0,
      ...previews(from, line),
      at: latest.createdAt.toISOString(),
    }]
  })
}

export async function threadUnreadPlaces(userId: string, unread: readonly ThreadUnread[]): Promise<UnreadPlace[]> {
  const wanted = unread.slice(0, MAX_PLACES)
  if (wanted.length === 0) return []
  const threads = await prisma.platformChatThread.findMany({
    where: { id: { in: wanted.map((t) => t.threadId) } },
    select: {
      id: true,
      title: true,
      lastMessageAt: true,
      members: {
        where: { userId: { not: userId } },
        take: 3,
        select: { user: { select: { displayName: true, username: true } } },
      },
      messages: {
        where: { AND: [viewerVisibleMessageWhere(userId), { senderUserId: { not: userId } }] },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: {
          messageType: true,
          body: true,
          metadata: true,
          createdAt: true,
          sender: { select: { displayName: true, username: true } },
        },
      },
    },
  })
  const byId = new Map(threads.map((t) => [t.id, t]))
  return wanted.flatMap((u): UnreadPlace[] => {
    const thread = byId.get(u.threadId)
    if (!thread) return []
    const latest = thread.messages[0]
    const hidden = (latest?.metadata as Record<string, unknown> | null | undefined)?.hiddenByMod === true
    const line = latest && !hidden ? lineOf(latest.messageType, latest.body, latest.metadata) : { en: null, es: null }
    const people = thread.members.map((m) => nameOf(m.user))
    return [{
      kind: u.threadType,
      id: thread.id,
      name: u.threadType === 'dm' ? people[0] ?? 'Direct message' : thread.title || people.join(', ') || 'Huddle',
      count: u.count,
      mentions: u.mentions,
      // In a DM the row's name already says who wrote it.
      ...previews(u.threadType === 'group' && latest?.sender ? nameOf(latest.sender) : null, line),
      at: (latest?.createdAt ?? thread.lastMessageAt).toISOString(),
    }]
  })
}

/**
 * Chimmy's weekly lineup and waiver checks, one row each: they are about different leagues and open
 * different screens. They are bell alerts, and the Chimmy tab has never listed them, so opening it
 * cleared the number without ever saying what it was.
 */
export async function chimmyUnreadPlaces(
  where: NonNullable<Parameters<typeof prisma.platformNotification.findMany>[0]>['where'],
  count: number,
): Promise<UnreadPlace[]> {
  if (count <= 0) return []
  const alerts = await prisma.platformNotification.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: MAX_PLACES,
    select: { id: true, title: true, meta: true, createdAt: true },
  })
  return alerts.map((alert) => ({
    kind: 'chimmy' as const,
    id: alert.id,
    name: CHIMMY_DISPLAY_NAME,
    count: 1,
    mentions: 0,
    preview: alert.title || null,
    at: alert.createdAt.toISOString(),
    href: inAppPath((alert.meta as { actionHref?: unknown } | null)?.actionHref),
  }))
}
