import 'server-only'

import { prisma } from '@/lib/prisma'
import type { NhlTimeOnIceTier } from './importedPointsScoring'

type ObservedNhlRates = {
  id: string
  minutes: number | null
  intervals: number | null
  gameWinningGoals: number | null
  goalieGoals: number | null
  goalieAssists: number | null
  goaliePenaltyMinutes: number | null
  goalieMinutes: number | null
  goalieSaves: number | null
  goalieShots: number | null
  goalieGoalsAgainst: number | null
}

/** Rates use completed regular-season boxes. Sparse official enrichments never supply implicit zeroes. */
export async function loadObservedNhlTradeRates(season: number, now: Date, tier?: NhlTimeOnIceTier) {
  const rows = await prisma.$queryRaw<ObservedNhlRates[]>`
    WITH boxes AS (
      SELECT stats."playerId" AS id, stats.normalized_stat_map AS line,
        stats.normalized_stat_map -> 'stats' AS box, stats.normalized_stat_map ->> 'group' AS role
      FROM player_game_stats AS stats
      JOIN "SportsGame" AS game ON game.sport = stats."sportType"
        AND game.source = 'rolling_insights' AND game."externalId" = stats.provider_game_id
      WHERE stats."sportType" = 'NHL' AND stats.season = ${season}
        AND stats.source = 'rolling_insights_live' AND stats.normalized_stat_map ->> 'seasonType' = 'regular'
        AND lower(game.status) IN ('final', 'completed') AND game."startTime" < ${now}
    ), evidence AS (
      SELECT *,
        CASE WHEN jsonb_typeof(box -> 'time_on_ice_minutes') = 'number'
          AND box -> 'time_on_ice_minutes' > '0'::jsonb AND box -> 'time_on_ice_minutes' <= '65'::jsonb
          THEN (box ->> 'time_on_ice_minutes')::double precision END AS clock,
        CASE WHEN role = 'skaters' AND line -> 'officialGameWinningGoals' ->> 'source' = 'nhl_stats_rest_game_summary_v1'
          AND box -> 'game_winning_goals' IN ('0'::jsonb, '1'::jsonb)
          THEN (box ->> 'game_winning_goals')::double precision END AS gwg,
        role = 'goalies' AND line -> 'officialGoalieGameStats' ->> 'source' = 'nhl_stats_rest_goalie_summary_v1'
          AND jsonb_typeof(box -> 'goalie_goals') = 'number'
          AND jsonb_typeof(box -> 'goalie_assists') = 'number'
          AND jsonb_typeof(box -> 'goalie_penalty_minutes') = 'number' AS official_goalie,
        role = 'goalies' AND jsonb_typeof(box -> 'saves') = 'number'
          AND jsonb_typeof(box -> 'shots_against') = 'number'
          AND jsonb_typeof(box -> 'goals_allowed') = 'number' AS goalie_ratios
      FROM boxes
    ), grouped AS (
      SELECT id, role,
        count(clock) AS clocks, avg(clock) AS minutes,
        avg(floor(least(clock, ${tier?.end ?? 65}::double precision) / ${tier?.interval ?? 65}::double precision))
          FILTER (WHERE clock IS NOT NULL) AS intervals,
        count(gwg) AS gwg_games, avg(gwg) AS gwg,
        count(*) FILTER (WHERE official_goalie) AS official_games,
        avg(CASE WHEN official_goalie THEN (box ->> 'goalie_goals')::double precision END) AS goalie_goals,
        avg(CASE WHEN official_goalie THEN (box ->> 'goalie_assists')::double precision END) AS goalie_assists,
        avg(CASE WHEN official_goalie THEN (box ->> 'goalie_penalty_minutes')::double precision END) AS goalie_penalty_minutes,
        count(*) FILTER (WHERE goalie_ratios AND clock IS NOT NULL) AS ratio_games,
        avg(clock) FILTER (WHERE goalie_ratios) AS goalie_minutes,
        avg(CASE WHEN goalie_ratios AND clock IS NOT NULL THEN (box ->> 'saves')::double precision END) AS goalie_saves,
        avg(CASE WHEN goalie_ratios AND clock IS NOT NULL THEN (box ->> 'shots_against')::double precision END) AS goalie_shots,
        avg(CASE WHEN goalie_ratios AND clock IS NOT NULL THEN (box ->> 'goals_allowed')::double precision END) AS goalie_goals_against
      FROM evidence
      WHERE role IN ('skaters', 'goalies')
      GROUP BY id, role
    )
    SELECT id,
      CASE WHEN role = 'skaters' AND clocks >= 5 THEN minutes END AS minutes,
      CASE WHEN role = 'skaters' AND clocks >= 5 THEN intervals END AS intervals,
      CASE WHEN gwg_games >= 5 THEN gwg END AS "gameWinningGoals",
      CASE WHEN official_games >= 5 THEN goalie_goals END AS "goalieGoals",
      CASE WHEN official_games >= 5 THEN goalie_assists END AS "goalieAssists",
      CASE WHEN official_games >= 5 THEN goalie_penalty_minutes END AS "goaliePenaltyMinutes",
      CASE WHEN ratio_games >= 5 THEN goalie_minutes END AS "goalieMinutes",
      CASE WHEN ratio_games >= 5 THEN goalie_saves END AS "goalieSaves",
      CASE WHEN ratio_games >= 5 THEN goalie_shots END AS "goalieShots",
      CASE WHEN ratio_games >= 5 THEN goalie_goals_against END AS "goalieGoalsAgainst"
    FROM grouped
  `
  return new Map(rows.map((row) => [row.id, row]))
}
