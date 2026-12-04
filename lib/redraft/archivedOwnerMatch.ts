/**
 * Who an IMPORTED season's manager is in this league today (owner, 2026-12-03).
 *
 * A league whose earlier seasons came from an import keeps them in `LeagueSeason.teamRecords`
 * (`parseTeamRecords`), keyed by the PROVIDER's owner id (a Sleeper `user_id`, say). A native roster is keyed by
 * the AllFantasy user id, so the two never met and an imported league's playoff story had no history angles at
 * all. This maps one to the other from links we already store, strongest first, and never guesses:
 *
 *   0. the row's `ownerId` already IS a current manager's user id (a native archive): kept as it is;
 *   1. the league's own `LeagueTeam` rows: a `platformUserId` on exactly ONE team of this league, which an
 *      AllFantasy user has claimed (`claimedByUserId`);
 *   2. `PlatformIdentity` (`platformUserId` -> `userId`), the account link a user made for that provider;
 *   3. `UserProfile.sleeperUserId` -> `userId`, the Sleeper link on the profile.
 *   Every link that answers must answer the SAME user; two different users is ambiguous and nothing is used.
 *   4. Only when no link answers at all: the TEAM NAME, when it appears exactly once in that archived season and
 *      exactly once among this season's teams (case and spacing ignored).
 *
 * A provider roster slot (`LeagueTeam.externalId` against the row's `rosterId`) is deliberately NOT a link: a
 * slot outlives its manager, and the slot's manager today need not be the one who played that season.
 * Two archived rows of one season that land on the same user are both dropped. PURE.
 */

export type ArchivedOwnerRow = { ownerId?: string | null; teamName?: string | null }

export type ManagerIdentityLinks = {
  /** This season's teams: the AllFantasy user id each is keyed by, and its team name. */
  currentTeams: ReadonlyArray<{ ownerId: string; teamName: string | null }>
  /** This league's `LeagueTeam` rows. */
  leagueTeams: ReadonlyArray<{ platformUserId: string | null; claimedByUserId: string | null }>
  /** `PlatformIdentity` rows for the provider ids in question. */
  platformIdentities: ReadonlyArray<{ platformUserId: string; userId: string }>
  /** `UserProfile` rows for the provider ids in question. */
  profiles: ReadonlyArray<{ sleeperUserId: string | null; userId: string }>
}

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
export const teamNameKey = (name: unknown): string | null => {
  const t = clean(name)
  return t ? t.toLowerCase().replace(/\s+/g, ' ') : null
}

/** One answer per row, index-aligned: the AllFantasy user id, or null when nothing stored says who it is. */
export function matchArchivedOwners(rows: readonly ArchivedOwnerRow[], links: ManagerIdentityLinks): Array<string | null> {
  const current = new Set(links.currentTeams.map((t) => t.ownerId))

  const linked = (providerId: string): string | null => {
    const users = new Set<string>()
    const teams = links.leagueTeams.filter((t) => clean(t.platformUserId) === providerId)
    // A provider id on two teams of this league cannot say which of them this row was.
    if (teams.length > 1) return null
    const claimed = clean(teams[0]?.claimedByUserId)
    if (claimed) users.add(claimed)
    for (const p of links.platformIdentities) if (clean(p.platformUserId) === providerId && clean(p.userId)) users.add(p.userId.trim())
    for (const p of links.profiles) if (clean(p.sleeperUserId) === providerId && clean(p.userId)) users.add(p.userId.trim())
    return users.size === 1 ? [...users][0]! : null
  }
  const anyLink = (providerId: string): boolean =>
    links.leagueTeams.some((t) => clean(t.platformUserId) === providerId) ||
    links.platformIdentities.some((p) => clean(p.platformUserId) === providerId) ||
    links.profiles.some((p) => clean(p.sleeperUserId) === providerId)

  const archivedNames = new Map<string, number>()
  for (const r of rows) {
    const k = teamNameKey(r.teamName)
    if (k) archivedNames.set(k, (archivedNames.get(k) ?? 0) + 1)
  }
  const currentByName = new Map<string, string[]>()
  for (const t of links.currentTeams) {
    const k = teamNameKey(t.teamName)
    if (k) currentByName.set(k, [...(currentByName.get(k) ?? []), t.ownerId])
  }

  const out = rows.map((r): string | null => {
    const owner = clean(r.ownerId)
    if (owner && current.has(owner)) return owner
    if (owner && anyLink(owner)) return linked(owner)
    const k = teamNameKey(r.teamName)
    if (!k || archivedNames.get(k) !== 1) return null
    const owners = currentByName.get(k) ?? []
    return owners.length === 1 ? owners[0]! : null
  })

  // One user, one row per season: two rows that land on the same user are both left unmatched.
  const counts = new Map<string, number>()
  for (const id of out) if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  return out.map((id) => (id && counts.get(id) === 1 ? id : null))
}
