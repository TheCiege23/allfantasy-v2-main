/**
 * Whether a sport's calendar allows a public chopped league right now, and when its next scoring week
 * starts. Postgres and the repo's season tables only — never a provider.
 *
 * A sport is offered when a 12-team Guilly league drafted this week can still be chopped down to one
 * by the sport's default last chop week (the same window math the guillotine late-start rules use),
 * or when the season has not begun but week 1 starts within ABOUT_TO_START_WINDOW_MS.
 */
import { prisma } from '@/lib/prisma'
import { DEFAULT_END_WEEK_BY_SPORT } from '@/lib/guillotine/GuillotineLeagueConfig'
import { resolveGuillotineEndgame } from '@/lib/guillotine/endgameRules'
import { guillotineFantasyWeekAt } from '@/lib/guillotine/lateStartSeats'
import { guillotineChopWindow } from '@/lib/guillotine/lateStartSeatMath'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { resolveLeagueCreationSeason } from '@/lib/season-week/leagueCreationSeason'
import { sportHasWeekSignal, toScheduleSportKey } from '@/lib/season-week/sportWeekSignal'
import { normalizeSeasonType } from '@/lib/scores/gameScoreProviders'
import { ABOUT_TO_START_WINDOW_MS, PUBLIC_LEAGUE_SIZE, type PublicQuickJoinSport } from './publicQuickJoinRules'

export type SportWindow =
  | { available: true; sport: PublicQuickJoinSport; season: number; currentWeek: number; nextWeekStart: Date; maxTeams: number }
  | { available: false; sport: PublicQuickJoinSport; reason: 'calendar_unknown' | 'season_too_far' | 'too_late_in_season' }

/** When week `week` of the season starts, or null when the app cannot tell. */
async function weekStart(sport: string, season: number, week: number): Promise<Date | null> {
  const key = toScheduleSportKey(sport)
  if (!sportHasWeekSignal(key)) return resolveDailySportWeekWindow(key, season, week)?.start ?? null
  const rows = await prisma.sportsGame.findMany({
    where: { sport: key, season, week },
    select: { startTime: true, seasonType: true },
  })
  let first: Date | null = null
  for (const r of rows) {
    if (!r.startTime || normalizeSeasonType(r.seasonType) !== 'regular') continue
    if (!first || r.startTime.getTime() < first.getTime()) first = r.startTime
  }
  return first
}

export async function resolveQuickJoinSportWindow(sport: PublicQuickJoinSport, now: Date = new Date()): Promise<SportWindow> {
  const season = resolveLeagueCreationSeason(sport, now)
  const week = await guillotineFantasyWeekAt(sport, season, now)
  if (week == null) return { available: false, sport, reason: 'calendar_unknown' }
  const nextWeekStart = await weekStart(sport, season, week + 1)
  if (!nextWeekStart) return { available: false, sport, reason: week === 0 ? 'calendar_unknown' : 'too_late_in_season' }
  if (week === 0 && nextWeekStart.getTime() - now.getTime() > ABOUT_TO_START_WINDOW_MS) {
    return { available: false, sport, reason: 'season_too_far' }
  }
  const endWeek = DEFAULT_END_WEEK_BY_SPORT[sport as keyof typeof DEFAULT_END_WEEK_BY_SPORT] ?? 18
  const window = guillotineChopWindow({
    eliminationStartWeek: 1,
    eliminationEndWeek: endWeek,
    teamsPerChop: 1,
    draftWeek: week,
    endgame: resolveGuillotineEndgame({ settings: {} }),
  })
  if (window.maxTeams < PUBLIC_LEAGUE_SIZE) return { available: false, sport, reason: 'too_late_in_season' }
  return { available: true, sport, season, currentWeek: week, nextWeekStart, maxTeams: window.maxTeams }
}
