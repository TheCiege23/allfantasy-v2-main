import 'server-only'

import {
  BB_PRIVATE_CHANNEL_KEYS,
  bbChannelOfMessage,
  getBbChatAccess,
} from '@/lib/big-brother/bbChatChannelAccess'
import { prisma } from '@/lib/prisma'
import { getLeagueChatReadMarks } from './leagueChatRead'
import { getChatUnread, type ChatUnread } from './unreadCounts'
import { tallyLeagueUnread, unreadSinceMarks, type LeagueUnreadRow } from './leagueUnreadTally'
import { chimmyUnreadPlaces, leagueUnreadPlaces, threadUnreadPlaces } from './unreadPlaces'
import { orderPlaces, type UnreadPlace } from './unreadPlace'

/**
 * THE CHAT BUBBLE'S NUMBER — everything waiting for you, not only DMs (owner's call 2026-09-25,
 * "fix the chat bubble count issues"). The launcher counted DMs and huddles; a busy league chat and
 * Chimmy's weekly lineup and waiver checks never moved it.
 *
 *   dm      unread DMs and huddles (getChatUnread — muted threads excluded, never your own)
 *   league  league chat messages since you last opened that league's chat (leagueChatRead.ts); a
 *           league you have never opened counts only its last LEAGUE_WINDOW_MS, so a first visit
 *           does not greet you with a season of backlog
 *   chimmy  Chimmy's weekly lineup / waiver checks you haven't opened (unread bell rows, 7 days)
 *   mentions  messages that name you, DMs and league chat — a subset of total, badged differently
 *
 * Each part fails to zero on its own: a badge is decoration on a working page.
 *
 *   places  WHERE each of those is, so opening the bubble can say so (owner report 2026-12-24: "it shows
 *           notifications but nothing when I open the chat bubble"). See unreadPlace.ts.
 */

export type ChatBadge = {
  total: number
  mentions: number
  dm: number
  league: number
  chimmy: number
  /** `league` split per league id, for the league rail's unread badges. Zero-count leagues are absent. */
  byLeague?: Record<string, number>
  /** `dm` split into one-to-one DMs and huddles, for the drawer's DMs and Huddle tab badges. */
  byThreadType?: { dm: number; group: number }
  /** Every league chat, DM, huddle and Chimmy check the total came from, mentions first, then newest. */
  places?: UnreadPlace[]
}

export const CHIMMY_PROACTIVE_TYPES = ['chimmy_lineup_check', 'chimmy_waiver_check'] as const
const LEAGUE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000
const CHIMMY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/*
 * 🛑 EVERY LEAGUE, NOT THE FIRST SIXTY. This was 60 with no order, so for somebody in more the
 * database picked which 60 were checked: three leagues had something new and the bubble said 2.
 */
const MAX_LEAGUES = 500
const MAX_LEAGUE_ROWS = 500

const ZERO: ChatBadge = { total: 0, mentions: 0, dm: 0, league: 0, chimmy: 0 }

const NO_THREADS: ChatUnread = { total: 0, mentions: 0, mutedUnread: 0, byThreadType: { dm: 0, group: 0 }, threads: [] }
const NO_LEAGUES = { ...tallyLeagueUnread([], ''), places: [] as UnreadPlace[] }

export async function getChatBadge(userId: string | null | undefined, now: Date = new Date()): Promise<ChatBadge> {
  if (!userId) return ZERO
  const [dm, league, chimmy] = await Promise.all([
    threadsUnread(userId).catch(() => ({ ...NO_THREADS, places: [] as UnreadPlace[] })),
    leagueUnread(userId, now).catch(() => NO_LEAGUES),
    chimmyUnread(userId, now).catch(() => ({ count: 0, places: [] as UnreadPlace[] })),
  ])
  return {
    total: dm.total + league.count + chimmy.count,
    mentions: dm.mentions + league.mentions,
    dm: dm.total,
    league: league.count,
    chimmy: chimmy.count,
    byLeague: league.byLeague,
    byThreadType: dm.byThreadType,
    places: orderPlaces([...dm.places, ...league.places, ...chimmy.places]),
  }
}

/* In every part below a list that cannot be read leaves the number standing: it is still true. */

async function threadsUnread(userId: string): Promise<ChatUnread & { places: UnreadPlace[] }> {
  const unread = await getChatUnread(userId)
  return { ...unread, places: await threadUnreadPlaces(userId, unread.threads).catch(() => []) }
}

/** The leagues whose chat is yours: a team you claimed, or a league you run. */
async function myLeagueIds(userId: string): Promise<string[]> {
  const [teams, owned] = await Promise.all([
    prisma.leagueTeam.findMany({
      where: { claimedByUserId: userId },
      select: { leagueId: true },
      distinct: ['leagueId'],
      take: MAX_LEAGUES,
    }),
    prisma.league.findMany({ where: { userId }, select: { id: true }, take: MAX_LEAGUES }),
  ])
  return Array.from(new Set([...teams.map((t) => t.leagueId), ...owned.map((l) => l.id)])).slice(0, MAX_LEAGUES)
}

async function leagueUnread(userId: string, now: Date): Promise<typeof NO_LEAGUES> {
  const leagueIds = await myLeagueIds(userId)
  if (leagueIds.length === 0) return NO_LEAGUES
  const floor = new Date(now.getTime() - LEAGUE_WINDOW_MS)
  const [marks, rows] = await Promise.all([
    getLeagueChatReadMarks(userId, leagueIds),
    prisma.leagueChatMessage.findMany({
      where: {
        leagueId: { in: leagueIds },
        createdAt: { gt: floor },
        // Never your own; league chat only (draft-only rows are the draft room's); never a private
        // @chimmy row addressed to somebody else; never a row the chat itself leaves out (a pin is
        // stored as one, and people you blocked are hidden).
        userId: { not: userId },
        user: { platformBlockedBy: { none: { blockerUserId: userId } } },
        source: null,
        type: { not: 'pin' },
        OR: [{ isPrivate: false }, { visibleToUserId: userId }],
      },
      select: { id: true, leagueId: true, createdAt: true, mentionedUserIds: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_LEAGUE_ROWS,
    }),
  ])
  const tally = tallyLeagueUnread(await withoutClosedRooms(userId, unreadSinceMarks(rows, marks)), userId)
  return { ...tally, places: await leagueUnreadPlaces(tally).catch(() => []) }
}

/**
 * 🛑 A BIG BROTHER ROOM YOU ARE NOT IN IS NOT YOUR UNREAD MESSAGE. The HOH room and the jury house are
 * rows of the same table; the chat hides them, and this now shows a line of the newest message, so an
 * unchecked row would print a private room's words on somebody else's bubble. A room whose access
 * cannot be read is left out.
 */
async function withoutClosedRooms(userId: string, unread: LeagueUnreadRow[]): Promise<LeagueUnreadRow[]> {
  if (unread.length === 0) return unread
  const inRooms = await prisma.leagueChatMessage.findMany({
    where: {
      id: { in: unread.map((r) => r.id) },
      OR: BB_PRIVATE_CHANNEL_KEYS.map((key) => ({ metadata: { path: ['bbChannel'], equals: key } })),
    },
    select: { id: true, leagueId: true, metadata: true },
  })
  if (inRooms.length === 0) return unread
  const closed = new Set<string>()
  for (const leagueId of new Set(inRooms.map((r) => r.leagueId))) {
    const access = await getBbChatAccess(leagueId, userId).catch(() => undefined)
    // null: not a Big Brother league, so the tag names no room and every message is readable.
    if (access === null) continue
    for (const r of inRooms) {
      if (r.leagueId === leagueId && !access?.readable.has(bbChannelOfMessage(r))) closed.add(r.id)
    }
  }
  return unread.filter((r) => !closed.has(r.id))
}

async function chimmyUnread(userId: string, now: Date): Promise<{ count: number; places: UnreadPlace[] }> {
  const where = {
    userId,
    type: { in: [...CHIMMY_PROACTIVE_TYPES] },
    readAt: null,
    createdAt: { gte: new Date(now.getTime() - CHIMMY_WINDOW_MS) },
  }
  const count = await prisma.platformNotification.count({ where })
  return { count, places: await chimmyUnreadPlaces(where, count).catch(() => []) }
}

/** Opening Chimmy clears its weekly checks from the bubble (and the bell). Never throws. */
export async function markChimmyProactiveSeen(userId: string, now: Date = new Date()): Promise<void> {
  if (!userId) return
  await prisma.platformNotification
    .updateMany({ where: { userId, type: { in: [...CHIMMY_PROACTIVE_TYPES] }, readAt: null }, data: { readAt: now } })
    .catch(() => {})
}
