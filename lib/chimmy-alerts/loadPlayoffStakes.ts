import 'server-only'

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { rosterIdOf, storedBracketGames } from '@/lib/league-import/sleeper/bracketPlacements'
import { playoffStakeForWeek, type PlayoffStake } from './playoffStake'

/**
 * The playoff stake (`playoffStake.ts`) of this user's team in each NFL Sleeper league, for `week`.
 *
 * One read for all of a user's leagues: the claimed team, the league's playoff settings and the stored
 * winners bracket — the same join `core-app/railPlayoffBrackets.ts` uses for the league rail. A league
 * this cannot read is simply ABSENT, which `playoffAlertAllowed` treats as "alert as before": other
 * platforms, hosted leagues, a user holding two teams in one league, and a failed query.
 */
export async function loadPlayoffStakes(userId: string, leagueIds: readonly string[], week: number): Promise<Map<string, PlayoffStake>> {
  const out = new Map<string, PlayoffStake>()
  if (leagueIds.length === 0 || !Number.isInteger(week) || week <= 0) return out
  const rows = await prisma.$queryRaw<Array<{ leagueId: string; externalId: string; start: unknown; psStart: unknown; roundType: unknown; bracket: unknown }>>(Prisma.sql`
    SELECT l.id AS "leagueId", t."externalId",
      COALESCE(l.settings->>'playoff_start_week', l.settings->>'playoff_week_start') AS start,
      s.metadata->'playoffStructure'->>'playoffWeekStart' AS "psStart",
      l.settings->>'playoff_round_type' AS "roundType",
      jsonb_build_object('winnersBracket', s.metadata->'playoffStructure'->'winnersBracket') AS bracket
    FROM leagues l
    JOIN league_dynasty_seasons s ON s."leagueId" = l.id AND s."platformLeagueId" = l."platformLeagueId"
      AND s.season = l.season AND lower(s.provider) = 'sleeper'
    JOIN league_teams t ON t."leagueId" = l.id AND t."claimedByUserId" = ${userId}
    WHERE l.id IN (${Prisma.join([...leagueIds])}) AND lower(l.platform) = 'sleeper' AND l.sport::text = 'NFL'
  `).catch(() => [])

  const byLeague = new Map<string, typeof rows>()
  for (const row of rows) byLeague.set(row.leagueId, [...(byLeague.get(row.leagueId) ?? []), row])
  for (const [leagueId, claims] of byLeague) {
    // Two claimed teams in one league: which one the alert is about is not ours to guess.
    if (claims.length !== 1) continue
    const row = claims[0]!
    out.set(leagueId, playoffStakeForWeek({
      week,
      playoffStartWeek: row.start ?? row.psStart,
      roundType: row.roundType,
      games: storedBracketGames(row.bracket),
      rosterId: rosterIdOf(row.externalId),
    }))
  }
  return out
}
