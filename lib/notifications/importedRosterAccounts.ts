import { NATIVE_PLATFORMS } from '@/lib/league/isNativeLeague'
import { matchTeamIdForRoster, readSourceTeamId, type TeamIdentityRow } from '@/lib/leagues/rosterTeamIdentity'
import { prisma } from '@/lib/prisma'
import { FINISHED_SEASON_STATUSES, LATEST_SEASON_OF_LEAGUE_SQL } from './playerNewsRecipients'

/**
 * Whose team is this, in a league imported from another platform? Season roster id -> AllFantasy account.
 *
 * `redraft_rosters.ownerId` is an account only in leagues hosted here. In an imported league it is the
 * platform's own manager or team id, so a message sent to it reaches nobody. Measured 2026-12-30: of 1,327
 * imported teams an AllFantasy account has claimed, 35 were reachable that way.
 *
 * The person is whoever claimed the team (`LeagueTeam.claimedByUserId`), and the team is the one
 * `matchTeamIdForRoster` names, the same rule every other reader uses. A team nobody claimed is not here.
 *
 * Throws when it cannot read: "nobody claimed anything" and "could not look" must not be the same answer.
 */

type CandidateRow = {
  seasonRosterId: string
  leagueId: string
  platformUserId: string | null
  sourceTeamId: string | null
  importTeamId: string | null
  teamId: string
  externalId: string
  teamPlatformUserId: string | null
  claimedByUserId: string | null
}

/*
 * 🛑 THE TEAM CONDITION ONLY NARROWS WHAT IS READ; `matchTeamIdForRoster` DECIDES. It keeps every row the rule
 * could give to a claimed team, about 1,300 instead of the 14,000 rosters in those leagues.
 *
 * ⚠ TWO KEYS OF `playerData`, NEVER THE BLOB. This runs every fifteen minutes, on the service that is most of
 * the database's traffic.
 */
const CANDIDATES_SQL = `
  SELECT r."redraftRosterId" AS "seasonRosterId", r."leagueId", r."platformUserId",
         r."playerData"->>'source_team_id' AS "sourceTeamId",
         r."playerData"->'import'->>'sourceTeamId' AS "importTeamId",
         t.id AS "teamId", t."externalId", t."platformUserId" AS "teamPlatformUserId", t."claimedByUserId"
    FROM league_teams t
    JOIN leagues l ON l.id = t."leagueId"
    JOIN rosters r ON r."leagueId" = t."leagueId"
    JOIN redraft_rosters rr ON rr.id = r."redraftRosterId"
    JOIN redraft_seasons s ON s.id = rr."seasonId"
   WHERE t."claimedByUserId" IS NOT NULL
     AND lower(l.platform) <> ALL($1::text[])
     AND s.status <> ALL($2::text[])
     AND l.season = ${LATEST_SEASON_OF_LEAGUE_SQL}
     AND (t."externalId" IN (r."playerData"->>'source_team_id', r."playerData"->'import'->>'sourceTeamId')
       OR t."platformUserId" = r."platformUserId"
       OR t."claimedByUserId" = r."platformUserId")`

/** Season roster id -> account, read at most once: for a sender that asks again for every player in a run. */
export type ClaimedImportedRosters = () => Promise<Map<string, string>>

/** Read when first asked. A failed read is tried again by the next caller, never remembered as "nobody". */
export function claimedImportedRostersOnce(): ClaimedImportedRosters {
  let read: Promise<Map<string, string>> | null = null
  return () => (read ??= loadClaimedImportedRosters().catch((e) => { read = null; throw e }))
}

export async function loadClaimedImportedRosters(): Promise<Map<string, string>> {
  const rows = await prisma.$queryRawUnsafe<CandidateRow[]>(
    CANDIDATES_SQL,
    [...NATIVE_PLATFORMS],
    [...FINISHED_SEASON_STATUSES],
  )

  const teamsByLeague = new Map<string, Map<string, TeamIdentityRow>>()
  const rosters = new Map<
    string,
    { leagueId: string; platformUserId: string | null; playerData: unknown; namesClaimedTeam: boolean }
  >()
  for (const row of rows) {
    const teams = teamsByLeague.get(row.leagueId) ?? new Map<string, TeamIdentityRow>()
    teams.set(row.teamId, {
      id: row.teamId,
      externalId: row.externalId,
      platformUserId: row.teamPlatformUserId,
      claimedByUserId: row.claimedByUserId,
    })
    teamsByLeague.set(row.leagueId, teams)
    const roster = rosters.get(row.seasonRosterId) ?? {
      leagueId: row.leagueId,
      platformUserId: row.platformUserId,
      playerData: { source_team_id: row.sourceTeamId, import: { sourceTeamId: row.importTeamId } },
      namesClaimedTeam: false,
    }
    if (readSourceTeamId(roster) === row.externalId) roster.namesClaimedTeam = true
    rosters.set(row.seasonRosterId, roster)
  }

  /*
   * A roster that names a claimed team is settled by the rule's first step. Any other was picked up on a manager
   * id, and one manager can run two teams: the rule must see the whole league, or the unclaimed team's players
   * would be announced to whoever claimed the other one.
   */
  const unsettled = [...new Set([...rosters.values()].filter((r) => !r.namesClaimedTeam).map((r) => r.leagueId))]
  if (unsettled.length) {
    const all = await prisma.leagueTeam.findMany({
      where: { leagueId: { in: unsettled } },
      select: { id: true, leagueId: true, externalId: true, platformUserId: true, claimedByUserId: true },
    })
    for (const team of all) teamsByLeague.get(team.leagueId)?.set(team.id, team)
  }

  const accounts = new Map<string, string>()
  for (const [seasonRosterId, roster] of rosters) {
    const teams = teamsByLeague.get(roster.leagueId)!
    const teamId = matchTeamIdForRoster(roster, [...teams.values()])
    const account = teamId ? teams.get(teamId)?.claimedByUserId : null
    if (account) accounts.set(seasonRosterId, account)
  }
  return accounts
}
