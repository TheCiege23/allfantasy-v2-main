/**
 * Hand back the teams a Yahoo import claimed for the wrong person.
 *
 * 🛑 WHAT IT REPAIRS. Until 2026-12-23 a Yahoo import stored Yahoo's hidden-guid placeholder as every
 * manager's id, and the importer's own id was the same placeholder, so the bootstrap claimed EVERY
 * team in the league for the importer (`yahooManagerIdentity.ts` has the account). Those claims are
 * not cosmetic: a league mate who imports the same league is joined to this copy by claiming their
 * own team (`claimExistingLeagueForMember`), and that join only takes a team nobody holds. With all
 * ten held by the first importer, nobody else could ever be placed on their own team.
 *
 * Nothing re-derives a claim once it is written (the bootstrap only ever ADDS one), so the leagues
 * imported before the fix stay wrong until something releases them. This is that something.
 *
 * 🛑 IT RELEASES ONLY ON POSITIVE EVIDENCE, AND ONLY THE READING ACCOUNT'S OWN CLAIMS:
 *
 *   - Yahoo itself named this account's team in THIS read (`viewerTeamId`), and the read was made
 *     with THIS account's credential (`viewerUserId`). One Yahoo account holds one team in a league,
 *     so that account's claim on any other team of the league cannot be right.
 *   - The account keeps, or is being given in this same pass, its claim on the team Yahoo named.
 *     Without that the release would leave them with no team at all, and a league with no claimed
 *     team is hidden from its own importer. Unknown is left alone, never tidied.
 *   - A team named by the account's own `LeagueManagerClaim` row is never released: a person made
 *     that claim on purpose (an invite, a proven join), and Yahoo's marker does not outrank it here.
 *   - Nobody else's claim is ever touched, whatever it is on.
 *
 * Pure. The caller does the write, conditional on the claim still being that account's.
 */
export function planYahooClaimRepair(args: {
  /** The AllFantasy account whose Yahoo credential made this read. */
  viewerUserId: string | null | undefined
  /** The team Yahoo says is that account's, in this read. */
  viewerTeamId: string | null | undefined
  /** This league's stored teams. */
  teams: ReadonlyArray<{ externalId: string; claimedByUserId: string | null }>
  /** This pass will claim `viewerTeamId` for `viewerUserId` (an import by that same account). */
  willClaimViewerTeam: boolean
  /** Teams named by that account's own `LeagueManagerClaim` rows. */
  protectedTeamIds?: ReadonlySet<string>
}): string[] {
  const userId = args.viewerUserId?.trim()
  const teamId = args.viewerTeamId?.trim()
  if (!userId || !teamId) return []

  const own = args.teams.find((team) => team.externalId === teamId)
  if (!own) return []
  const keepsOwnTeam = own.claimedByUserId === userId || (own.claimedByUserId == null && args.willClaimViewerTeam)
  if (!keepsOwnTeam) return []

  return args.teams
    .filter(
      (team) =>
        team.claimedByUserId === userId &&
        team.externalId !== teamId &&
        !args.protectedTeamIds?.has(team.externalId),
    )
    .map((team) => team.externalId)
}
