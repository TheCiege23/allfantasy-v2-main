import { prisma } from '@/lib/prisma'
import { finalizeWeekWithRefresh } from '@/lib/redraft/weekFinalizer'
import { syncPlayerWeeklyScoresForRedraftSeason } from '@/lib/redraft/playerWeeklyScoreService'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { isNativePlatform } from '@/lib/league/isNativeLeague'

/**
 * Survivor competes by tribe. A week without head-to-head fixtures cannot be
 * discovered by the normal matchup sweep. Only ask the common finalizer to
 * seal the active island's elapsed week. This never advances a council.
 */
export async function finalizeSurvivorWeek(leagueId: string, seasonId: string, throughWeek: number) {
  const season = await prisma.redraftSeason.findFirst({
    where: { id: seasonId, leagueId, sport: 'NBA', status: 'active', league: { survivorMode: true } },
    select: { season: true, currentWeek: true, league: { select: { platform: true, season: true,
      survivorGameState: { select: { currentWeek: true, pausedSnapshot: true, weekScoringFinalAt: true, activeCouncilId: true } },
    } } },
  })
  const game = season?.league.survivorGameState
  if (!season || !game || game.pausedSnapshot != null || game.weekScoringFinalAt || game.activeCouncilId ||
      !isNativePlatform(season.league.platform) || season.season !== season.league.season) return 'inactive'
  const week = game.currentWeek
  if (week < 1 || week !== season.currentWeek || week > throughWeek) return 'week_mismatch'
  const window = resolveDailySportWeekWindow('NBA', season.season, week)
  const today = easternCalendarDay(new Date())
  if (!window || !today || today < window.end) return 'week_open'
  if (await prisma.redraftMatchup.count({ where: { seasonId, week } })) return 'matchup_sweep'
  const result = await finalizeWeekWithRefresh({ seasonId, week, coverageFloor: 1 }, {
    async syncWeekStats() {
      const synced = await syncPlayerWeeklyScoresForRedraftSeason({ seasonId, week, actorId: 'system:score-sync-backfill' })
      return { providerRows: synced.weekStatsFromProvider }
    },
  })
  if (result.alreadyFinal) return 'already_sealed'
  return result.refusal ?? (result.finalized ? 'sealed' : 'waiting')
}
