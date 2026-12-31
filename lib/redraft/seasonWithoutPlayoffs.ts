/**
 * Leagues whose season has no playoffs: every week is a regular week, and the season ends on its last one.
 *
 * One rule, read when the season is created (`ensureRedraftSeason` starts the "playoffs" one week past the season's
 * end) and when its schedule is shown. The schedule used to read that stored week back as a real one and told a
 * season-long points league "Playoffs prep starts week 18" (2026-12-25).
 *
 * ⚠ `playoffStartWeek > totalWeeks` on its own does not mean this. An imported season is stored that way too, and
 * most imported leagues do have playoffs. Ask the league.
 */
import { isBestBallNoPlayoffLeague } from '@/lib/bestball/noPlayoffSeason'
import { isBigBrotherLeagueLike } from '@/lib/big-brother/isBigBrotherLeagueLike'
import { isNativeTournamentLeague } from '@/lib/bestball/tournamentCalendar'
import { readSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { readConferenceSeasonPlan } from '@/lib/tournament/divisions/conferenceSeasonPlan'
import { isZombieLeagueLike } from '@/lib/zombie/isZombieLeagueLike'

export type SeasonPlayoffShapeLeague = {
  leagueType?: string | null
  leagueVariant?: string | null
  bbContestId?: string | null
  bestBallMode?: boolean | null
  settings?: unknown
}

/** Guillotine and Survivor Guilly are decided by their own configuration, which the caller already loads. */
export function seasonHasNoPlayoffs(league: SeasonPlayoffShapeLeague): boolean {
  return (
    isZombieLeagueLike(league) ||
    // The jury picks the winner one week before the end (lib/big-brother/seasonPlan.ts).
    isBigBrotherLeagueLike(league) ||
    Boolean(readSurvivorFullSeasonPlan(league.settings)) ||
    Boolean(readConferenceSeasonPlan(league.settings)) ||
    isNativeTournamentLeague(league) ||
    (league.settings as Record<string, unknown> | null)?.scoring_mode === 'roto' ||
    isBestBallNoPlayoffLeague(league)
  )
}
