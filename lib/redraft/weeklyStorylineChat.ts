import 'server-only'

import type { PrismaClient } from '@prisma/client'

/*
 * Server only, and a file of its own ON PURPOSE (2026-12-03). This lived in ./weeklyStoryline.ts, which browser code
 * also imports for the pure story builder. Even as a dynamic import, the chat poster pulled
 * lib/league-chat/chimmyMoments.ts ('server-only') into a client bundle, and `next build` refused the whole app:
 * every production deploy failed until it moved here. Keep chat and database posting out of ./weeklyStoryline.ts.
 */

/**
 * The same story, sent to the league chat (owner, 2026-12-02: "storyline creation works and is automatically sent
 * to the league to hype the league"). It was written to the League page only; the one chat poster was a Tuesday
 * recap a native commissioner had to switch on, which is a week late for baseball. Posted here, the moment the
 * week is final, in every sport.
 *
 * Through `postChimmyMoment`, so it is sent once per week (a re-run is a duplicate and posts nothing) and obeys the
 * commissioner's "Chimmy speaks up" switch. Posted as `weekly_awards`, so the Tuesday recap sees this league as
 * already recapped and does not post a second one.
 */
export async function postNativeWeeklyStorylineToChat(prisma: PrismaClient, seasonId: string, week: number): Promise<boolean> {
  const season = await prisma.redraftSeason.findUnique({ where: { id: seasonId }, select: { leagueId: true, season: true } })
  if (!season) return false
  const story = await prisma.leagueStoryline.findFirst({
    where: { leagueId: season.leagueId, season: season.season, week, storyType: 'weekly_storyline' },
    select: { title: true, body: true },
  })
  if (!story?.title) return false
  const { postChimmyMoment } = await import('@/lib/league-chat/chimmyMoments')
  const result = await postChimmyMoment({
    leagueId: season.leagueId,
    kind: 'weekly_awards',
    dedupeKey: `storyline:${season.season}:${week}`,
    text: [story.title, story.body].filter(Boolean).join('\n'),
  })
  return result.posted
}
