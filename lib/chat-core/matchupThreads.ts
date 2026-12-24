import 'server-only'
import { prisma } from '@/lib/prisma'
import { createPlatformThread } from '@/lib/platform/chat-service'
import { currentSleeperWeek, sleeperRailFeed } from '@/lib/core-app/sleeperRailFeed'

/**
 * A PRIVATE ROOM FOR THE TWO PEOPLE PLAYING EACH OTHER THIS WEEK.
 *
 * The highest-intent trash talk in fantasy: you know exactly who you are talking
 * to and exactly why. Every competitor with well-liked chat ships some version
 * of this, and it needs no new table — a huddle IS a thread with two members,
 * and the pairings are already in `MatchupFact`.
 *
 * ⚠ ONLY WHERE BOTH MANAGERS ARE REAL ALLFANTASY USERS, WHICH IS RARER THAN IT
 * LOOKS. `LeagueTeam` has two columns that look like an owner and only one is:
 * `claimedByUserId` is an `AppUser.id`, while `platformUserId` holds the
 * PROVIDER's user id. Measured on production: 1,044 teams carry a
 * `platformUserId` and exactly 13 of those values are real app users, against 94
 * genuine `claimedByUserId` links. Pairing on the wrong column would put two
 * strangers — or two Sleeper ids belonging to nobody here — into a private room.
 *
 * ⚠ SO THE REACH IS SMALL TODAY, AND THAT IS A CLAIMING PROBLEM, NOT A CHAT ONE.
 * Of 275 week-one matchups in the 2026 season, 2 have both sides claimed. This
 * grows on its own as people claim their teams; nothing here needs to change.
 *
 * ⚠ IDEMPOTENT THROUGH AN EXTERNAL INDEX. `PlatformChatThread` has no natural
 * key for "this league, this season, this week, these two rosters", and adding
 * one would be a migration for a lookup. The mapping lives in the same keyed
 * store presence and trade watermarks use.
 */

const INDEX_PREFIX = 'matchup-thread:'

export type MatchupThreadResult = {
  /** Threads that already existed and were reused. */
  existing: number
  /** Threads created on this pass. */
  created: number
  /** Pairings skipped because one or both sides is not an AllFantasy user. */
  unclaimed: number
}

const EMPTY: MatchupThreadResult = { existing: 0, created: 0, unclaimed: 0 }

function indexKey(leagueId: string, season: number, week: number, a: string, b: string): string {
  /* Sorted, so the same pairing keys identically whichever side is "home". */
  const [x, y] = [a, b].sort()
  return `${INDEX_PREFIX}${leagueId}:${season}:${week}:${x}-${y}`
}

/**
 * Which of these pairings already have a room. One read for all of them.
 *
 * ⚠ THROWS ON A FAILED READ, ON PURPOSE. "No room yet" is what creates one, so answering that for a
 * read that failed would open a second room for a pairing that already has it.
 */
async function readIndexed(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set()
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { in: keys } },
    select: { cacheKey: true, data: true },
  })
  return new Set(rows.filter((r) => (r.data as { threadId?: string } | null)?.threadId).map((r) => r.cacheKey))
}

async function writeIndex(key: string, threadId: string): Promise<void> {
  const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
  await prisma.sportsDataCache
    .upsert({
      where: { cacheKey: key },
      update: { data: { threadId } as never, expiresAt },
      create: { cacheKey: key, data: { threadId } as never, expiresAt },
    })
    .catch(() => undefined)
}

/**
 * Make sure this person has a room for each of their matchups in the given week.
 *
 * Returns counts rather than threads: the caller lists threads through the
 * normal endpoint afterwards, and this exists to guarantee the rooms are there.
 * Never throws — a thread list that failed because a room could not be created
 * would be worse than a missing room.
 */
export async function ensureMatchupThreadsForUser(
  userId: string | null | undefined,
  opts: { season: number; week: number },
): Promise<MatchupThreadResult> {
  if (!userId || !Number.isFinite(opts.season) || !Number.isFinite(opts.week)) return EMPTY

  try {
    /* The teams this person actually owns — the real link, never platformUserId. */
    const myTeams = await prisma.leagueTeam.findMany({
      where: { claimedByUserId: userId },
      select: { leagueId: true, externalId: true },
      take: 50,
    })
    if (myTeams.length === 0) return EMPTY

    const byLeague = new Map<string, Set<string>>()
    for (const t of myTeams) {
      if (!byLeague.has(t.leagueId)) byLeague.set(t.leagueId, new Set())
      byLeague.get(t.leagueId)!.add(t.externalId)
    }

    const facts = await prisma.matchupFact.findMany({
      where: {
        leagueId: { in: [...byLeague.keys()] },
        season: opts.season,
        weekOrPeriod: opts.week,
      },
      select: { leagueId: true, teamA: true, teamB: true },
      take: 200,
    })

    const mine = facts.flatMap((fact) => {
      const slots = byLeague.get(fact.leagueId)
      const iAmA = slots?.has(fact.teamA) ?? false
      if (!iAmA && !slots?.has(fact.teamB)) return []
      return [{
        leagueId: fact.leagueId,
        opponentSlot: iAmA ? fact.teamB : fact.teamA,
        key: indexKey(fact.leagueId, opts.season, opts.week, fact.teamA, fact.teamB),
      }]
    })

    /*
     * Two reads for the whole week, not two per matchup. Somebody in 50 leagues paid 100 round trips,
     * one after another, on every single list read — and an opponent with no AllFantasy account is
     * never indexed, so those were re-checked every time too.
     */
    const indexed = await readIndexed(mine.map((m) => m.key))
    const missing = mine.filter((m) => !indexed.has(m.key))
    const existing = mine.length - missing.length
    if (missing.length === 0) return { existing, created: 0, unclaimed: 0 }

    const opponents = await prisma.leagueTeam.findMany({
      where: { OR: missing.map((m) => ({ leagueId: m.leagueId, externalId: m.opponentSlot })) },
      select: { leagueId: true, externalId: true, claimedByUserId: true, ownerName: true, teamName: true },
    })
    const opponentAt = new Map(opponents.map((o) => [`${o.leagueId}:${o.externalId}`, o]))

    let created = 0
    let unclaimed = 0

    for (const { leagueId, opponentSlot, key } of missing) {
      const opponent = opponentAt.get(`${leagueId}:${opponentSlot}`)

      /*
       * No claimed opponent means there is nobody on the other side of the room.
       * Counted rather than silently dropped, because "why do I have no matchup
       * chat" has a real answer and it is this.
       */
      if (!opponent?.claimedByUserId || opponent.claimedByUserId === userId) {
        unclaimed += 1
        continue
      }

      const thread = await createPlatformThread({
        creatorUserId: userId,
        threadType: 'group',
        title: `Week ${opts.week} · ${opponent.teamName || opponent.ownerName || 'your opponent'}`,
        memberUserIds: [opponent.claimedByUserId],
      })

      if (!thread?.id) continue

      await writeIndex(key, thread.id)
      created += 1
    }

    return { existing, created, unclaimed }
  } catch {
    return EMPTY
  }
}

/** How often one person's rooms are checked, and how long the shared "what week is it" answer is kept. */
const REFRESH_EVERY_MS = 10 * 60_000
const MAX_TRACKED = 5000
const lastRefresh = new Map<string, number>()

/**
 * This week's rooms for somebody who just opened their conversations.
 *
 * 🛑 NEVER AWAIT THIS BEFORE ANSWERING A LIST (2026-12-24). The list used to: every read — the open
 * drawer makes one every 8 seconds — first asked Sleeper what week it is and then walked every
 * matchup, so a slow moment anywhere in that chain took the reader's DMs down with it ("signal timed
 * out"). The rooms are a bonus; the messages are not. A new room shows up on the next poll.
 *
 * At most once per person every ten minutes, through the shared cached NFL week. Never throws.
 */
export async function refreshMatchupRooms(userId: string, now: number = Date.now()): Promise<void> {
  if (!userId) return
  const last = lastRefresh.get(userId)
  if (last != null && now - last < REFRESH_EVERY_MS) return
  if (lastRefresh.size >= MAX_TRACKED) lastRefresh.clear()
  lastRefresh.set(userId, now)
  try {
    /* Null outside the regular season: a room for the wrong week is worse than none. */
    const week = currentSleeperWeek(await sleeperRailFeed('state/nfl', REFRESH_EVERY_MS))
    if (week) await ensureMatchupThreadsForUser(userId, week)
  } catch {
    // The week is unknown right now: ask again on the next read rather than in ten minutes.
    lastRefresh.delete(userId)
  }
}
