/**
 * Which season roster (`RedraftRoster`) belongs to which team of an imported league, and which teams
 * have none.
 *
 * 🛑 WHAT WENT WRONG. The season is created once, one `RedraftRoster` per team, keyed
 * `ownerId = LeagueTeam.platformUserId || LeagueTeam.id` and unique on `(seasonId, ownerId)`. When two
 * teams carry the SAME manager id the second insert fails, the rest are abandoned with it, and the
 * season exists — so every later import and sync finds "a season" and never adds the missing rows.
 * Measured read-only on production 2026-12-23:
 *
 *   - Yahoo hid every manager's guid behind one placeholder, so four Yahoo leagues held 1 season
 *     roster for 10, 10, 10 and 18 teams;
 *   - an ESPN league where one manager runs two teams held 9 for 10;
 *   - a fifth Yahoo league, whose teams were re-created under new ids, held 10 season rosters keyed to
 *     team rows that no longer exist, none of them linked to anything.
 *
 * A team with no season roster has no lineup, record or players on every surface that reads the season
 * tables (Trade Decision OS, waivers, Chimmy's standings).
 *
 * ── HOW A SEASON ROSTER IS MATCHED TO A TEAM, STRONGEST EVIDENCE FIRST ──────────────────────
 *   1. the stored link (`Roster.redraftRosterId`) from the roster that names this team;
 *   2. an owner key that exactly ONE current team answers to. A key several teams share says nothing
 *      about which of them the row belongs to;
 *   3. the team name, then the owner name, when it is unique on both sides.
 *
 * A stage never takes a row an earlier stage gave to another team. When rows are left over that could
 * belong to a team still without one, nothing is created for it: a guess there would leave the league
 * with two season rosters for one team. That case is reported, not resolved.
 *
 * Pure: no IO, no prisma. `completeImportedSeasonRosters` reads, locks and writes.
 */

export type SeasonPlanTeam = {
  id: string
  externalId: string
  teamName?: string | null
  ownerName?: string | null
  platformUserId?: string | null
  claimedByUserId?: string | null
}

/** A league `Roster` row, reduced to what ties it to a team and to a season roster. */
export type SeasonPlanLeagueRoster = {
  id: string
  platformUserId?: string | null
  /** The provider team id the import recorded on the row. */
  sourceTeamId?: string | null
  redraftRosterId?: string | null
}

export type SeasonPlanSeasonRoster = {
  id: string
  ownerId: string
  teamName?: string | null
  ownerName?: string | null
}

export type SeasonRosterPlan = {
  /** Season rosters that are this team's, but are keyed or labelled as somebody else's. */
  adopt: Array<{ seasonRosterId: string; teamId: string; ownerId: string }>
  /** Teams with no season roster. */
  create: Array<{ teamId: string; ownerId: string }>
  /** Teams left without one because a leftover row might be theirs and nothing says which. */
  unresolved: number
}

function clean(value: string | null | undefined): string {
  return String(value ?? '').trim()
}

function nameKey(value: string | null | undefined): string {
  return clean(value).toLowerCase().replace(/\s+/g, ' ')
}

/** Values that occur exactly once, mapped to the row that carries them. */
function uniqueBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T> {
  const seen = new Map<string, T | null>()
  for (const row of rows) {
    const key = keyOf(row)
    if (key) seen.set(key, seen.has(key) ? null : row)
  }
  const out = new Map<string, T>()
  for (const [key, row] of seen) if (row !== null) out.set(key, row)
  return out
}

/**
 * The owner key a NEW season roster is stored under, for each of `teams`: the manager's own id, or the
 * team's own row id when it has no manager.
 *
 * 🛑 AN ID SEVERAL TEAMS SHARE IS NOBODY'S KEY. Only one row per season can hold it, so the second
 * insert failed; and giving it to one of them sends the manager to that team whichever one is theirs,
 * because readers look a season roster up by its key. Those teams are keyed by their own row, like a
 * managerless team, and `resolveRedraftRosterLookup` asks for that key first.
 */
export function seasonRosterOwnerKeys(args: {
  /** Every current team of the league: a shared id is only visible when all of them are here. */
  allTeams: readonly SeasonPlanTeam[]
  /** The teams that need a key. */
  teams: readonly SeasonPlanTeam[]
  /** Keys season rosters in this season already hold. */
  taken?: ReadonlySet<string>
}): Map<string, string> {
  const managerIds = uniqueBy(args.allTeams, (t) => clean(t.platformUserId))
  const out = new Map<string, string>()
  for (const team of args.teams) {
    const id = clean(team.platformUserId)
    out.set(team.id, managerIds.has(id) && !args.taken?.has(id) ? id : team.id)
  }
  return out
}

export function planSeasonRosterCompletion(args: {
  /** The league's CURRENT teams. An archived team is not one, and gets nothing. */
  teams: readonly SeasonPlanTeam[]
  leagueRosters: readonly SeasonPlanLeagueRoster[]
  /** This season's rows only. */
  seasonRosters: readonly SeasonPlanSeasonRoster[]
}): SeasonRosterPlan {
  const { teams, leagueRosters, seasonRosters } = args
  const teamByExternalId = new Map(teams.map((t) => [t.externalId, t]))
  const seasonRosterById = new Map(seasonRosters.map((r) => [r.id, r]))

  const rostersOf = new Map<string, SeasonPlanLeagueRoster[]>()
  for (const roster of leagueRosters) {
    const team = teamByExternalId.get(clean(roster.sourceTeamId))
    if (team) rostersOf.set(team.id, [...(rostersOf.get(team.id) ?? []), roster])
  }

  /*
   * Every key a current team answers to (mirrors `buildRedraftOwnerIdCandidates`, plus the team row's
   * own id) -> the one team it identifies, or null when several share it.
   */
  const teamByKey = new Map<string, string | null>()
  for (const team of teams) {
    const keys = [
      team.id,
      clean(team.platformUserId),
      clean(team.claimedByUserId),
      ...(rostersOf.get(team.id) ?? []).flatMap((r) => [clean(r.platformUserId), `roster:${r.id}`]),
    ].filter(Boolean)
    for (const key of keys) teamByKey.set(key, teamByKey.has(key) && teamByKey.get(key) !== team.id ? null : team.id)
  }

  const bound = new Map<string, SeasonPlanSeasonRoster>()
  /* Spoken for: bound to a team, or tied to something that is not a current team. Never free. */
  const spoken = new Set<string>()
  const bind = (teamId: string, row: SeasonPlanSeasonRoster) => {
    bound.set(teamId, row)
    spoken.add(row.id)
  }

  // 1. The stored link.
  for (const roster of leagueRosters) {
    const row = roster.redraftRosterId ? seasonRosterById.get(roster.redraftRosterId) : undefined
    if (!row || spoken.has(row.id)) continue
    const team = teamByExternalId.get(clean(roster.sourceTeamId))
    if (team && !bound.has(team.id)) bind(team.id, row)
    else spoken.add(row.id)
  }

  // 2. A key exactly one team answers to.
  for (const row of seasonRosters) {
    if (spoken.has(row.id)) continue
    const teamId = teamByKey.get(clean(row.ownerId))
    if (!teamId) continue
    // Its team already has one: a duplicate of that team, not a spare for another.
    if (bound.has(teamId)) spoken.add(row.id)
    else bind(teamId, row)
  }

  // 3. A name that is unique on both sides.
  for (const field of ['teamName', 'ownerName'] as const) {
    const openTeams = uniqueBy(teams.filter((t) => !bound.has(t.id)), (t) => nameKey(t[field]))
    const openRows = uniqueBy(seasonRosters.filter((r) => !spoken.has(r.id)), (r) => nameKey(r[field]))
    for (const [key, team] of openTeams) {
      const row = openRows.get(key)
      if (row) bind(team.id, row)
    }
  }

  // Names as they stand now, to spot a row labelled as one team and holding another's players.
  const teamByName = uniqueBy(teams, (t) => nameKey(t.teamName))

  /*
   * Which bound rows to correct. A key is replaced only when no current team answers to it: one of this
   * team's own is right already, and one of another live team's is that team's business. So a key given
   * up here is never one that is handed out below, and the writes need no order.
   */
  const rekey: SeasonPlanTeam[] = []
  const relabel: SeasonPlanTeam[] = []
  for (const team of teams) {
    const row = bound.get(team.id)
    if (!row) continue
    if (!teamByKey.has(clean(row.ownerId))) {
      rekey.push(team)
      continue
    }
    const named = teamByName.get(nameKey(row.teamName))
    if (named && named.id !== team.id) relabel.push(team)
  }

  const free = seasonRosters.filter((r) => !spoken.has(r.id))
  const missing = teams.filter((t) => !bound.has(t.id))
  const toCreate = free.length === 0 ? missing : []

  const keys = seasonRosterOwnerKeys({
    allTeams: teams,
    teams: [...rekey, ...toCreate],
    taken: new Set(seasonRosters.map((r) => clean(r.ownerId))),
  })

  return {
    adopt: [
      ...rekey.map((t) => ({ seasonRosterId: bound.get(t.id)!.id, teamId: t.id, ownerId: keys.get(t.id)! })),
      ...relabel.map((t) => ({ seasonRosterId: bound.get(t.id)!.id, teamId: t.id, ownerId: bound.get(t.id)!.ownerId })),
    ],
    create: toCreate.map((t) => ({ teamId: t.id, ownerId: keys.get(t.id)! })),
    unresolved: missing.length - toCreate.length,
  }
}

/** What a new season roster starts from: the team as the provider last reported it. */
export function newSeasonRosterFields(team: {
  ownerName: string
  teamName: string | null
  avatarUrl: string | null
  wins?: number | null
  losses?: number | null
  ties?: number | null
  pointsFor?: number | null
  currentRank?: number | null
}) {
  return {
    ownerName: team.ownerName,
    teamName: team.teamName,
    avatarUrl: team.avatarUrl,
    wins: team.wins ?? 0,
    losses: team.losses ?? 0,
    ties: team.ties ?? 0,
    pointsFor: team.pointsFor ?? 0,
    playoffSeed: team.currentRank ?? null,
  }
}
