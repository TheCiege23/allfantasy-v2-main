import 'server-only'

import { prisma } from '@/lib/prisma'

/** A forecast rate from completed regular-season skater boxes with an observed clock. */
export async function loadNhlSkaterMinutes(season: number, now: Date) {
  const rows = await prisma.$queryRaw<Array<{ id: string; minutes: number }>>`
    SELECT stats."playerId" AS id,
      AVG((stats.normalized_stat_map -> 'stats' ->> 'time_on_ice_minutes')::double precision) AS minutes
    FROM player_game_stats AS stats
    JOIN "SportsGame" AS game
      ON game.sport = stats."sportType"
      AND game.source = 'rolling_insights'
      AND game."externalId" = stats.provider_game_id
    WHERE stats."sportType" = 'NHL'
      AND stats.season = ${season}
      AND stats.source = 'rolling_insights_live'
      AND stats.normalized_stat_map ->> 'seasonType' = 'regular'
      AND stats.normalized_stat_map ->> 'group' = 'skaters'
      AND lower(game.status) IN ('final', 'completed')
      AND game."startTime" < ${now}
      AND jsonb_typeof(stats.normalized_stat_map -> 'stats' -> 'time_on_ice_minutes') = 'number'
      AND stats.normalized_stat_map -> 'stats' -> 'time_on_ice_minutes' > '0'::jsonb
      AND stats.normalized_stat_map -> 'stats' -> 'time_on_ice_minutes' <= '65'::jsonb
    GROUP BY stats."playerId"
    HAVING count(*) >= 5
  `
  return new Map(rows.map(({ id, minutes }) => [id, minutes]))
}
