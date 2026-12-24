import 'server-only'
import { prisma } from '@/lib/prisma'

/**
 * Every weekly result on file for a set of leagues, read as columns instead of records.
 *
 * ⚠ WHY NOT `findMany` (2026-12-24). A portfolio's history is one record per team per week per season. On a
 * 100-league account that is 44,000 `WeeklyMatchup` rows and 39,000 `MatchupFact` rows, and the /core home asked for
 * all of them on every visit to name this week's opponents. Prisma builds an object for each row on the one thread
 * that is also rendering the page: 80% of everything the page read. Postgres packs a league-season into one text
 * value here, so the same data arrives as a few hundred rows and is parsed natively.
 *
 * Same rows and same columns as the reads they replaced, with no filter added. The order is fixed where it used to be
 * whatever Postgres returned, so which side of a game is listed first no longer changes between two loads. `COLLATE "C"`
 * is what keeps that cheap: on the largest account the facts took 0.56 s in the language's alphabetical order and
 * 0.14 s in plain byte order. Both reject when the database does.
 */

export type WeeklyResultRow = {
  leagueId: string
  seasonYear: number
  week: number
  rosterId: string
  matchupId: number | null
  pointsFor: number
  pointsAgainst: number
  win: number
}

export type MatchupFactRow = {
  leagueId: string
  season: number | null
  weekOrPeriod: number
  teamA: string
  teamB: string
  scoreA: number
  scoreB: number
}

type Packed = { leagueId: string; season: number | null; packed: string }

/** `platformLeagueIds`: `WeeklyMatchup.leagueId` is the PLATFORM league id, never `League.id`. */
export async function readWeeklyResults(platformLeagueIds: readonly string[]): Promise<WeeklyResultRow[]> {
  const ids = [...new Set(platformLeagueIds)]
  if (ids.length === 0) return []
  const groups = await prisma.$queryRaw<Packed[]>`
    SELECT league AS "leagueId", season,
           json_build_array(json_agg(week), json_agg("rosterId"), json_agg("matchupId"),
             json_agg("pointsFor"), json_agg("pointsAgainst"), json_agg(win))::text AS packed
      FROM (SELECT "leagueId" COLLATE "C" AS league, "seasonYear" AS season, week, "rosterId", "matchupId",
                   "pointsFor", "pointsAgainst", win
              FROM "WeeklyMatchup" WHERE "leagueId" = ANY(${ids}::text[])
             ORDER BY league, season, week, "rosterId" COLLATE "C", game) AS r
     GROUP BY league, season
     ORDER BY league, season`
  const out: WeeklyResultRow[] = []
  for (const { leagueId, season, packed } of groups) {
    const [weeks, rosters, matchups, pointsFor, pointsAgainst, wins] = JSON.parse(packed) as [
      number[], string[], Array<number | null>, number[], number[], number[],
    ]
    for (let i = 0; i < weeks.length; i += 1) {
      out.push({
        leagueId, seasonYear: season as number, week: weeks[i], rosterId: rosters[i], matchupId: matchups[i],
        pointsFor: pointsFor[i], pointsAgainst: pointsAgainst[i], win: wins[i],
      })
    }
  }
  return out
}

/** `leagueIds`: `MatchupFact.leagueId` is our internal `League.id`, one id for every season. */
export async function readMatchupFacts(leagueIds: readonly string[]): Promise<MatchupFactRow[]> {
  const ids = [...new Set(leagueIds)]
  if (ids.length === 0) return []
  const groups = await prisma.$queryRaw<Packed[]>`
    SELECT league AS "leagueId", season,
           json_build_array(json_agg("weekOrPeriod"), json_agg("teamA"), json_agg("teamB"),
             json_agg("scoreA"), json_agg("scoreB"))::text AS packed
      FROM (SELECT "leagueId" COLLATE "C" AS league, season, "weekOrPeriod", "teamA", "teamB", "scoreA", "scoreB"
              FROM dw_matchup_facts WHERE "leagueId" = ANY(${ids}::text[])
             ORDER BY league, season, "weekOrPeriod", "teamA" COLLATE "C") AS f
     GROUP BY league, season
     ORDER BY league, season`
  const out: MatchupFactRow[] = []
  for (const { leagueId, season, packed } of groups) {
    const [weeks, teamA, teamB, scoreA, scoreB] = JSON.parse(packed) as [number[], string[], string[], number[], number[]]
    for (let i = 0; i < weeks.length; i += 1) {
      out.push({
        leagueId, season, weekOrPeriod: weeks[i], teamA: teamA[i], teamB: teamB[i], scoreA: scoreA[i], scoreB: scoreB[i],
      })
    }
  }
  return out
}
