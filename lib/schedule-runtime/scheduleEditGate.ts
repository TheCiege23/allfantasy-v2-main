/**
 * May this league's schedule be edited here at all? (2026-12-24)
 *
 * 🛑 THE SAVES NEVER ASKED. Swapping two teams, setting a custom week, Rivalry Week and the real NFL schedule wrote
 * straight to the league's matchups. The only thing keeping them off a Zombie league was that its commissioner is
 * not shown the cards, so any request from that commissioner could rewrite weeks the format's own engine had made.
 *
 * `POST /api/redraft/schedule` is the one door to all of them, so it asks here once, before any action that changes
 * a matchup or moves the week. The rule is the schedule runtime's own (`runsStandardWeeklySeason`), plus one case:
 * a Survivor league saved as redraft. It keeps the hourly roller, because nothing else moves its week, but its teams
 * play for immunity and votes, so there is no schedule for a commissioner to edit.
 */
import { prisma } from '@/lib/prisma'
import { deriveLeagueFormat } from '@/lib/league-runtime/leagueFormat'
import { ensureDailySportSeasonStart } from '@/lib/season-week/deriveDailySportSeasonStart'
import { runsStandardWeeklySeason, weeklySeasonFormat } from '@/lib/season-week/standardSeasonScope'

export const OWN_WEEKS_EDIT_REFUSAL = "This league's format sets its own weeks, so its schedule can't be changed here."

export async function leagueScheduleIsEditable(season: { leagueId: string; season: number }): Promise<boolean> {
  const league = await prisma.league.findUnique({
    where: { id: season.leagueId },
    select: { sport: true, leagueType: true, leagueVariant: true, isDynasty: true },
  })
  if (!league) return false
  // Soccer's season counts only once its dates are loaded, as in the runtime: without this a fresh server refuses it.
  if (String(league.sport).toUpperCase() === 'SOCCER') {
    await ensureDailySportSeasonStart('SOCCER', season.season, { db: prisma }).catch(() => null)
  }
  if (String(league.leagueVariant ?? '').trim().toLowerCase() === 'survivor') return false
  const format = weeklySeasonFormat({ format: deriveLeagueFormat(league), variant: league.leagueVariant })
  return runsStandardWeeklySeason(league.sport, format, season.season)
}
