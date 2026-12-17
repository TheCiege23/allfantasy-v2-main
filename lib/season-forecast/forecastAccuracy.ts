import 'server-only'

import { prisma } from '@/lib/prisma'

/**
 * Grades every stored playoff forecast against who really finished in a playoff place.
 *
 * Only leagues whose regular season is over count, and only forecasts made close to their own week, so a
 * forecast rebuilt later never gets credit for results it already knew. Leagues with divisions are left out:
 * a division winner can take a place without the record for it, and the standings here do not say who won.
 *
 * Stored as one row per season in `sportsDataCache`. Nothing shows it to members.
 */

const KEY = (season: number) => `forecast_accuracy:${season}`
const REGRADE_AFTER_MS = 6 * 24 * 60 * 60 * 1000
/** A season's grades are read long after it ends. */
const KEEP_MS = 5 * 365 * 24 * 60 * 60 * 1000

/** One week and one ten-point band of stated chance (0 is 0 to 10%, 9 is 90 to 100%). */
export interface ForecastGradeCell {
  week: number
  band: number
  teams: number
  stated: number
  happened: number
  squaredError: number
  /** The same error if every team were given its league's average chance. */
  guessSquaredError: number
}

export interface ForecastAccuracyRecord {
  version: 1
  season: number
  gradedAt: string
  /** Brier score: the average squared gap between the stated chance and what happened. 0 is perfect. */
  byWeek: Array<{ week: number; teams: number; brier: number; guessBrier: number }>
  /** When we said about this much, how often did it happen? Percentages. */
  byChance: Array<{ from: number; teams: number; stated: number; happened: number }>
}

const round = (value: number, places: number) => Number(value.toFixed(places))

function total(cells: ForecastGradeCell[], key: 'teams' | 'stated' | 'happened' | 'squaredError' | 'guessSquaredError') {
  return cells.reduce((sum, cell) => sum + cell[key], 0)
}

export function summarizeForecastGrades(season: number, cells: ForecastGradeCell[], now: Date): ForecastAccuracyRecord {
  const group = (key: 'week' | 'band') =>
    [...new Set(cells.map((c) => c[key]))].sort((a, b) => a - b).map((value) => [value, cells.filter((c) => c[key] === value)] as const)
  return {
    version: 1,
    season,
    gradedAt: now.toISOString(),
    byWeek: group('week').map(([week, rows]) => {
      const teams = total(rows, 'teams')
      return {
        week,
        teams,
        brier: round(total(rows, 'squaredError') / teams, 4),
        guessBrier: round(total(rows, 'guessSquaredError') / teams, 4),
      }
    }),
    byChance: group('band').map(([band, rows]) => {
      const teams = total(rows, 'teams')
      return {
        from: band * 10,
        teams,
        stated: round((total(rows, 'stated') / teams) * 100, 1),
        happened: round((total(rows, 'happened') / teams) * 100, 1),
      }
    }),
  }
}

async function readGradeCells(season: number): Promise<ForecastGradeCell[]> {
  return prisma.$queryRaw<ForecastGradeCell[]>`
    WITH forecast AS (
      SELECT s."leagueId", s.week, s."teamForecasts"
      FROM season_forecast_snapshots s
      JOIN (
        SELECT week, MIN("generatedAt") AS opened
        FROM season_forecast_snapshots WHERE season = ${season} GROUP BY week
      ) w ON w.week = s.week
      WHERE s.season = ${season} AND s."generatedAt" < w.opened + INTERVAL '10 days'
    ),
    league AS (
      SELECT DISTINCT ON (l."platformLeagueId")
        l.id, l."platformLeagueId", l."playoffTeams", l."playoffStartWeek" - 1 AS weeks,
        COALESCE(l.settings->>'league_average_match', '0') IN ('1', 'true') OR l."medianGame" AS median
      FROM leagues l
      WHERE l."platformLeagueId" IN (SELECT "leagueId" FROM forecast)
        AND l.season = ${season} AND l."playoffStartWeek" >= 2 AND l."playoffTeams" > 0
        AND COALESCE(l.settings->>'standings_divisions', '0') IN ('0', '1', '')
      ORDER BY l."platformLeagueId", l."lastSyncedAt" DESC NULLS LAST
    ),
    finish AS (
      SELECT l."platformLeagueId", t."externalId", l."playoffTeams",
        l.weeks * CASE WHEN l.median THEN 2 ELSE 1 END AS games_due,
        MAX(t.wins + t.losses + t.ties) OVER w AS games_played,
        COUNT(*) OVER w AS teams,
        ROW_NUMBER() OVER (PARTITION BY l.id ORDER BY t.wins + t.ties * 0.5 DESC, t."pointsFor" DESC) AS seed
      FROM league l JOIN league_teams t ON t."leagueId" = l.id
      WINDOW w AS (PARTITION BY l.id)
    ),
    graded AS (
      SELECT f.week,
        (e->>'playoffProbability')::float8 / 100 AS stated,
        CASE WHEN x.seed <= x."playoffTeams" THEN 1 ELSE 0 END AS made,
        LEAST(1, x."playoffTeams"::float8 / x.teams) AS guess
      FROM forecast f
      CROSS JOIN LATERAL jsonb_array_elements(f."teamForecasts"::jsonb) e
      JOIN finish x ON x."platformLeagueId" = f."leagueId" AND x."externalId" = e->>'teamId'
      WHERE x.games_played >= x.games_due
    )
    SELECT week, LEAST(9, FLOOR(stated * 10))::int AS band,
      COUNT(*)::int AS teams,
      SUM(stated)::float8 AS stated, SUM(made)::float8 AS happened,
      SUM(POWER(stated - made, 2))::float8 AS "squaredError",
      SUM(POWER(guess - made, 2))::float8 AS "guessSquaredError"
    FROM graded GROUP BY 1, 2`
}

/** Grades a season at most once a week. Returns null when nothing new was graded. */
export async function gradeSeasonForecasts(season: number, now = new Date()): Promise<ForecastAccuracyRecord | null> {
  const cacheKey = KEY(season)
  const stored = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { data: true } })
  const gradedAt = Date.parse((stored?.data as { gradedAt?: string } | null)?.gradedAt ?? '')
  if (now.getTime() - gradedAt < REGRADE_AFTER_MS) return null

  const cells = await readGradeCells(season)
  if (cells.length === 0) return null

  const record = summarizeForecastGrades(season, cells, now)
  const data = record as unknown as object
  const expiresAt = new Date(now.getTime() + KEEP_MS)
  await prisma.sportsDataCache.upsert({
    where: { cacheKey },
    update: { data, expiresAt },
    create: { cacheKey, data, expiresAt },
  })
  return record
}
