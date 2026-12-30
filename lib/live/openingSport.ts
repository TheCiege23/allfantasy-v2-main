import 'server-only'

import { unstable_cache } from 'next/cache'

import { leagueMemberWhere } from '@/lib/league/leagueMemberWhere'
import { LIVE_SPORTS, SLATE_AFTER_MS, SLATE_BEFORE_MS } from '@/lib/live/liveScoresPage'
import { pickOpeningSport } from '@/lib/live/pickOpeningSport'
import { prisma } from '@/lib/prisma'
import type { LiveSport } from '@/lib/sport-scope'
import { normalizePreferredSports } from '@/lib/user-settings/preferredSports'

/**
 * The sports with a game on Live's slate right now, from Postgres. The same window the tabs count with, so
 * Live never opens on a tab whose badge says 0. The answer is the same for everyone, so it is kept 5 minutes.
 */
const readSportsPlayingToday = unstable_cache(
  async (): Promise<string[]> => {
    const now = Date.now()
    const rows = await prisma.sportsGame.groupBy({
      by: ['sport'],
      where: {
        sport: { in: LIVE_SPORTS },
        startTime: { gte: new Date(now - SLATE_BEFORE_MS), lte: new Date(now + SLATE_AFTER_MS) },
      },
    })
    return rows.map((row) => row.sport)
  },
  ['live-sports-playing-today'],
  { revalidate: 300 },
)

/**
 * The sport Live opens on for this viewer (`pickOpeningSport` holds the rule). Pass `leagues` when the page
 * already has them. A failed read costs only its own part of the answer; it never fails the page.
 */
export async function getOpeningSport(opts: {
  userId: string | null
  leagues?: ReadonlyArray<{ sport?: unknown; season?: unknown }>
}): Promise<LiveSport> {
  const { userId } = opts
  const [playing, leagues] = await Promise.all([
    readSportsPlayingToday().catch(() => [] as string[]),
    opts.leagues ??
      (userId
        ? prisma.league.findMany({ where: { OR: leagueMemberWhere(userId) }, select: { sport: true, season: true } }).catch(() => [])
        : []),
  ])
  const preferred =
    userId && leagues.length === 0
      ? await prisma.userProfile
          .findUnique({ where: { userId }, select: { preferredSports: true } })
          .then((profile) => normalizePreferredSports(profile?.preferredSports))
          .catch(() => null)
      : null
  return pickOpeningSport({ leagues, preferred, gamesToday: new Set(playing), tabs: LIVE_SPORTS, now: new Date() })
}
