import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'

export interface SeasonRosterRecordRefresh {
  /** Season rosters whose record was brought in line with their team's. */
  rosters: number
  /** The leagues those rosters are in. */
  leagues: number
}

/**
 * Bring every imported season roster's record in line with the platform's: `RedraftRoster` takes wins,
 * losses, ties, points and rank from the `LeagueTeam` it is linked to, which every sync refreshes.
 *
 * 🛑 THE GAP THIS CLOSES. The record was written once, at import (`newSeasonRosterFields`), and nothing
 * followed the team after that. Measured on production 2026-12-23: 13,131 of 16,154 linked rosters had
 * fewer games than their team, 2,618 of them still 0-0-0, so Chimmy was told no games had been played and
 * the trade verdict read a contender as a team with no record.
 *
 * ⚠ ONE STATEMENT OVER EVERY LEAGUE, NOT A PER-LEAGUE STEP. A row that already agrees is not selected, so
 * a quiet run writes nothing, no league can take another's slot, and a record a manual re-sync or a
 * re-import moved is picked up by the next run. The scan took 265ms on production (16,204 linked rosters).
 *
 * ⚠ ONLY WHILE THE PLATFORM RUNS THE LEAGUE. A native league, or an imported one made official on
 * AllFantasy, is recomputed by `lib/redraft/standingsEngine.ts`. This is `resolveWriteAuthority` in SQL.
 * `#>>` and not `#>`: a league where a manager has switched but which is not official yet stores
 * `official: null`, which `#>` returns as a JSON null that is NOT an SQL one.
 *
 * ⚠ FEWER GAMES THAN BEFORE IS A REAL ANSWER, NO GAMES AT ALL IS NOT. Fantrax dropped 30 of one league's 64
 * teams and restated the standings without the games against them, so 22 teams went from 9 games to 4-8:
 * the team row is the platform's table and wins. But a provider that sends no standings is stored as
 * 0-0-0 with no points, and that must not erase a record we hold.
 *
 * Points against is taken only when the platform reports it (Fantrax does not). No team row holds a
 * streak, so `streak` is left alone.
 *
 * `SKIP LOCKED`: two sync lanes run this on overlapping schedules. A row somebody else is writing is left
 * for the next run instead of being waited for, so this cannot deadlock with them.
 */
export async function refreshSeasonRosterRecords(): Promise<SeasonRosterRecordRefresh> {
  const native = [...NATIVE_PLATFORM_VALUES]
  const [row] = await prisma.$queryRaw<Array<{ rosters: number; leagues: number }>>`
    WITH due AS (
      SELECT rr.id, t.wins, t.losses, t.ties, t."pointsFor", t."currentRank",
             CASE WHEN t."pointsAgainst" > 0 THEN t."pointsAgainst" ELSE rr."pointsAgainst" END AS "pointsAgainst"
      FROM leagues l
      JOIN redraft_seasons rs ON rs."leagueId" = l.id AND rs.season = l.season
      JOIN redraft_rosters rr ON rr."seasonId" = rs.id
      JOIN rosters g ON g."redraftRosterId" = rr.id AND g."leagueId" = l.id
      JOIN league_teams t ON t."leagueId" = l.id AND t."externalId" = g."playerData"->>'source_team_id'
      WHERE lower(btrim(l.platform)) <> ALL(${native}::text[])
        AND l.settings::jsonb #>> '{switching,official}' IS NULL
        AND (t.wins + t.losses + t.ties > 0 OR t."pointsFor" > 0
             OR (rr.wins + rr.losses + rr.ties = 0 AND rr."pointsFor" = 0))
        AND (rr.wins, rr.losses, rr.ties, rr."pointsFor", rr."playoffSeed", rr."pointsAgainst")
            IS DISTINCT FROM
            (t.wins, t.losses, t.ties, t."pointsFor", t."currentRank",
             CASE WHEN t."pointsAgainst" > 0 THEN t."pointsAgainst" ELSE rr."pointsAgainst" END)
      FOR UPDATE OF rr SKIP LOCKED),
    written AS (
      UPDATE redraft_rosters x
      SET wins = due.wins, losses = due.losses, ties = due.ties, "pointsFor" = due."pointsFor",
          "pointsAgainst" = due."pointsAgainst", "playoffSeed" = due."currentRank"
      FROM due WHERE x.id = due.id
      RETURNING x."leagueId")
    SELECT count(*)::int AS rosters, count(DISTINCT "leagueId")::int AS leagues FROM written
  `
  return { rosters: Number(row?.rosters ?? 0), leagues: Number(row?.leagues ?? 0) }
}

/**
 * Give a season roster still called "Unknown" its team's name, once the team has one. Returns how many it named.
 *
 * 🛑 THE GAP THIS CLOSES. A season row is named once, when the season is created. A manager who had already left was
 * "Unknown" then, and the sync that later names the team (league-import/sleeper/departedGuillyManagers.ts) writes the
 * team row only. The first fix ran inside the import, which an imported league rarely goes through again: on production
 * 2026-12-27, two days after it shipped, 269 season rows of the current season still read "Unknown" beside a team
 * with a real name, 126 of them in 15 Guilly leagues.
 *
 * So it runs here, after every sync, for the same reasons and under the same limits as the records above. Only a row
 * that says "Unknown" is touched: a name a manager or commissioner set is never replaced.
 */
export async function nameUnknownSeasonRosters(): Promise<number> {
  const native = [...NATIVE_PLATFORM_VALUES]
  return prisma.$executeRaw`
    WITH due AS (
      SELECT rr.id, btrim(t."teamName") AS team,
             CASE WHEN btrim(coalesce(t."ownerName", '')) IN ('', 'Unknown') THEN btrim(t."teamName") ELSE btrim(t."ownerName") END AS owner
      FROM redraft_rosters rr
      JOIN rosters g ON g."redraftRosterId" = rr.id
      JOIN leagues l ON l.id = g."leagueId" AND l.id = rr."leagueId"
      JOIN league_teams t ON t."leagueId" = l.id AND t."externalId" = g."playerData"->>'source_team_id'
      WHERE rr."teamName" = 'Unknown'
        AND btrim(coalesce(t."teamName", '')) NOT IN ('', 'Unknown')
        AND lower(btrim(l.platform)) <> ALL(${native}::text[])
        AND l.settings::jsonb #>> '{switching,official}' IS NULL
      FOR UPDATE OF rr SKIP LOCKED)
    UPDATE redraft_rosters x
    SET "teamName" = due.team,
        "ownerName" = CASE WHEN btrim(coalesce(x."ownerName", '')) IN ('', 'Unknown') THEN due.owner ELSE x."ownerName" END
    FROM due WHERE x.id = due.id
  `
}
