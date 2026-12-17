import { statedMedianGame } from '@/lib/core-app/medianGame'

/**
 * The league rules playoff odds depend on: how many teams get in, when the regular season ends, who
 * rests in round one, and whether each week also counts a game against the league median.
 *
 * Graded on 2026's real finishes, assuming half the league gets in doubled the error for every league
 * with another number of places. The league's own rules decide; the defaults are only for a league that
 * states none.
 */

const DEFAULT_REGULAR_SEASON_WEEKS = 14

export interface LeaguePlayoffRules {
  playoffTeams?: number | null
  playoffStartWeek?: number | null
  medianGame?: boolean | null
  settings?: unknown
}

export interface PlayoffShape {
  totalWeeks: number
  playoffSpots: number
  byeSpots: number
  medianGame: boolean
}

/** A start week or team count of 0 is how a league says it has no playoffs (chopped leagues, season totals). */
export function leagueHasNoPlayoffs(rules: LeaguePlayoffRules | null | undefined): boolean {
  return rules?.playoffStartWeek === 0 || rules?.playoffTeams === 0
}

export function regularSeasonWeeks(rules: LeaguePlayoffRules | null | undefined): number {
  const start = rules?.playoffStartWeek
  return typeof start === 'number' && start >= 2 ? start - 1 : DEFAULT_REGULAR_SEASON_WEEKS
}

/** A bracket is filled up to the next power of two with first-round rests: 6 teams rest 2, 7 rest 1, 8 rest none. */
export function firstRoundByes(playoffSpots: number): number {
  if (playoffSpots < 3) return 0
  return 2 ** Math.ceil(Math.log2(playoffSpots)) - playoffSpots
}

/** Null when the league has no playoffs, so there are no playoff odds to state. */
export function leaguePlayoffShape(
  rules: LeaguePlayoffRules | null | undefined,
  teamCount: number,
): PlayoffShape | null {
  if (leagueHasNoPlayoffs(rules)) return null
  const stated = rules?.playoffTeams
  const playoffSpots =
    typeof stated === 'number' && stated > 0
      ? Math.min(stated, teamCount)
      : Math.max(2, Math.floor(teamCount / 2))
  return {
    totalWeeks: regularSeasonWeeks(rules),
    playoffSpots,
    byeSpots: firstRoundByes(playoffSpots),
    medianGame: statedMedianGame(rules?.settings) ?? rules?.medianGame === true,
  }
}
