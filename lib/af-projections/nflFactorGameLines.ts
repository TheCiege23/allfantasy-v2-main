import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { FactorGameLineRow } from './factors/factorTables'

/** What the learned factors read off one NFL game line, in order: player, game, days since 1970, season, week, team, points, snaps, snaps under `stats`. */
type PackedLine = [string, string, number | null, number, number, string | null, number, unknown, unknown]

const DAY_MS = 86_400_000

/**
 * The recent NFL game lines the learned factors look at, cut down in the database.
 *
 * ⚠ WHY NOT THE ROWS THEMSELVES (2026-12-26). The factors need a player's points, team, date and offensive snaps, and
 * the read brought back every stat of 22,000 lines, 8 MB, to look at one of them. Turning those rows into objects was
 * about two thirds of building the NFL week, on the web server's only thread, every five minutes. This asks for those
 * fields only, packed into one value. Which lines, and what is worked out from them, is unchanged: the same window and
 * the same "not scored" rule as `liveFactorAdjustments`, whose maths still does the rest.
 *
 * `season >= last year` loses nothing: the window is 120 days, and an NFL game that recent belongs to this year's season
 * or last year's. Without it Postgres walked every game these players ever had, 126,000 lines, to keep 22,000 (3.8 s
 * from disk, 2026-12-26); with it the index skips the older seasons.
 */
export function nflFactorLinesSql(ids: readonly string[], now: Date): Prisma.Sql {
  const since = new Date(now.getTime() - 120 * DAY_MS).toISOString().slice(0, 10)
  return Prisma.sql`
    SELECT coalesce(json_agg(json_build_array(
      "playerId",
      coalesce(nullif(provider_game_id, ''), split_part("gameId", ':', 1)),
      game_date - date '1970-01-01',
      season, "weekOrRound", team, "fantasyPoints",
      normalized_stat_map->'off_snp',
      normalized_stat_map->'stats'->'off_snp'
    )), '[]'::json)::text AS lines
    FROM player_game_stats
    WHERE "playerId" = ANY(${[...ids]}::text[]) AND "sportType" IN ('NFL', 'nfl')
      AND season >= ${now.getUTCFullYear() - 1} AND (game_date >= ${since}::date OR game_date IS NULL)
      AND normalized_stat_map->>'scored' IS DISTINCT FROM 'false'`
}

export async function readNflFactorLines(ids: readonly string[], now: Date): Promise<FactorGameLineRow[]> {
  const [row] = await prisma.$queryRaw<Array<{ lines: string }>>(nflFactorLinesSql(ids, now))
  return (JSON.parse(row?.lines ?? '[]') as PackedLine[]).map(([playerId, game, day, season, weekOrRound, team, fantasyPoints, snaps, nestedSnaps]) => ({
    playerId, gameId: game, providerGameId: game, gameDate: day == null ? null : new Date(day * DAY_MS), season, weekOrRound, team, fantasyPoints,
    normalizedStatMap: { off_snp: snaps, stats: { off_snp: nestedSnaps } },
  }))
}
