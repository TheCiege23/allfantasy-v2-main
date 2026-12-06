import { managedRosterWhere } from '@/lib/league/rosterManager'
import { canCreateSurvivorInRelease, isReservedSurvivorLeague } from '@/lib/survivor/reservedRelease'
import { prisma } from '@/lib/prisma'
import { acceptedCoOwnerRosterId, coOwnerTableMissing } from '@/lib/team-coowners/access'

/** Which populated column proved membership. Useful in tests and logs. */
export type LeagueMembershipVia = 'owner' | 'redraft' | 'roster' | 'claim' | 'coowner'

export interface LeagueAccessResult {
  leagueId: string
  leagueSport: string
  isCommissioner: boolean
  isMember: boolean
  isOwner: boolean
  via: LeagueMembershipVia
}

/**
 * Distinguishes "league does not exist" from "you are not in it", which
 * `resolveLeagueAccess` cannot express (it returns null for both). Callers that
 * need the 401 -> 404 -> 403 ordering should use this.
 */
export type LeagueMembership =
  | { ok: true; access: LeagueAccessResult }
  | { ok: false; reason: 'anonymous'; status: 401 }
  | { ok: false; reason: 'not_found'; status: 404 }
  | { ok: false; reason: 'not_member'; status: 403 }

/**
 * THE canonical league-membership predicate. Keys on the uuid `League.id` space,
 * never the Sleeper numeric id.
 *
 * Membership is proved by any of four ALWAYS-POPULATED columns:
 *
 *   League.userId                  owner / commissioner
 *   RedraftLeagueMember.userId     redraft leagues
 *   Roster.platformUserId          String, NOT NULL, @@unique([leagueId, platformUserId])
 *   LeagueTeam.claimedByUserId     claim-only managers
 *
 * `LeagueTeam.platformUserId` is deliberately NOT part of the gate. It is
 * `String?`, but the sharper reason is coverage: league_teams rows describe a
 * different population than rosters. Measured against production 2026-07-20,
 * gating on it rejected 98 of 176 real Roster-backed members (55.7%). Adding it
 * here would re-introduce that false-negative class. Read it for display, never
 * for access.
 *
 * Ordered cheapest-first: the owner check needs no extra query, and each
 * subsequent lookup is skipped once membership is proved.
 */
export async function resolveLeagueMembership(
  leagueId: string,
  userId: string | undefined | null
): Promise<LeagueMembership> {
  if (!userId) return { ok: false, reason: 'anonymous', status: 401 }

  const checkReservedLeague = !canCreateSurvivorInRelease(userId)
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, sport: true, userId: true, ...(checkReservedLeague ? { settings: true as const } : {}) },
  })
  if (!league) return { ok: false, reason: 'not_found', status: 404 }

  if (checkReservedLeague && 'settings' in league && isReservedSurvivorLeague(league.settings)) {
    return { ok: false, reason: 'not_member', status: 403 }
  }
  const base = { leagueId: league.id, leagueSport: league.sport }

  if (league.userId === userId) {
    return {
      ok: true,
      access: { ...base, isCommissioner: true, isMember: true, isOwner: true, via: 'owner' },
    }
  }

  const redraftMember = await prisma.redraftLeagueMember.findUnique({
    where: { leagueId_userId: { leagueId, userId } },
    select: { role: true },
  })
  if (redraftMember) {
    return {
      ok: true,
      access: {
        ...base,
        isCommissioner: redraftMember.role === 'COMMISSIONER',
        isMember: true,
        isOwner: false,
        via: 'redraft',
      },
    }
  }

  const rosterCount = await prisma.roster.count({
    where: managedRosterWhere(leagueId, userId),
  })
  if (rosterCount > 0) {
    return {
      ok: true,
      access: { ...base, isCommissioner: false, isMember: true, isOwner: false, via: 'roster' },
    }
  }

  // Claim path is checked AFTER roster deliberately: roster-only is the largest
  // membership population, so keeping it ahead avoids a leagueTeam query on the hot
  // path. `findFirst` (not `count`) so a claimed-team commissioner is reported as one —
  // the team row carries the only commissioner signal a claim-only manager has, and
  // hardcoding `false` here locked real commissioners out of commissioner-gated routes
  // (broadcast/session, commentary/generate, media). Still keyed on `claimedByUserId`,
  // never the nullable `platformUserId`.
  const claimedTeam = await prisma.leagueTeam.findFirst({
    where: { leagueId, claimedByUserId: userId },
    select: { isCommissioner: true, isCoCommissioner: true },
  })
  if (claimedTeam) {
    return {
      ok: true,
      access: {
        ...base,
        isCommissioner: Boolean(claimedTeam.isCommissioner || claimedTeam.isCoCommissioner),
        isMember: true,
        isOwner: false,
        via: 'claim',
      },
    }
  }

  if (await acceptedCoOwnerRosterId(leagueId, userId)) {
    return { ok: true, access: { ...base, isCommissioner: false, isMember: true, isOwner: false, via: 'coowner' } }
  }

  return { ok: false, reason: 'not_member', status: 403 }
}

/**
 * The provider-side ids (`League.platformLeagueId`) of every league this viewer belongs to, or
 * `null` for a signed-out viewer.
 *
 * For reads that SPAN leagues and so have no single id to pass to `resolveLeagueMembership` —
 * the player card's trade history is the first. Without the viewer's own set, such a read returns
 * every league's rows.
 *
 * ⚠ THE FOUR PATHS ARE `resolveLeagueMembership`'s, AND MUST STAY SO. If that predicate gains or
 * loses a path, change this one in the same commit; a narrower copy silently hides the
 * roster-backed population, which is the largest.
 *
 * ⚠ RETURNS `platformLeagueId`, NOT `League.id`. `LeagueTradeHistory` stores the provider's id
 * (as `sleeperLeagueId`), so joining on our uuid would match nothing and read as "no trades".
 */
export async function memberLeaguePlatformIdsFor(userId: string | undefined | null): Promise<string[] | null> {
  if (!userId) return null

  const rows = await prisma.league.findMany({
    where: {
      OR: [
        { userId },
        { redraftMembers: { some: { userId } } },
        { rosters: { some: { OR: [{ platformUserId: userId }, { managerUserId: userId }] } } },
        { teams: { some: { claimedByUserId: userId } } },
      ],
    },
    select: { platformLeagueId: true },
  })

  const invitations = await prisma.teamCoOwner?.findMany({
    where: { userId, acceptedAt: { not: null } },
    select: { leagueId: true, league: { select: { platformLeagueId: true } } },
  }).catch((error: unknown) => { if (coOwnerTableMissing(error)) return []; throw error }) ?? []
  const verified = await Promise.all(invitations.map(async (invitation) =>
    await acceptedCoOwnerRosterId(invitation.leagueId, userId) ? invitation.league.platformLeagueId : null,
  ))
  return [...new Set([...rows.map((r) => r.platformLeagueId), ...verified].filter((id): id is string => Boolean(id)))]
}

/**
 * Back-compatible shape for existing callers: null means "no access", collapsing
 * anonymous / not-found / not-member. Prefer `resolveLeagueMembership` in new code.
 */
export async function resolveLeagueAccess(
  leagueId: string,
  userId: string | undefined | null
): Promise<LeagueAccessResult | null> {
  const result = await resolveLeagueMembership(leagueId, userId)
  return result.ok ? result.access : null
}

export async function assertLeagueMember(
  leagueId: string,
  userId: string | undefined | null
): Promise<LeagueAccessResult> {
  const result = await resolveLeagueMembership(leagueId, userId)
  if (!result.ok) {
    // Deliberately always 403, matching the previous implementation exactly.
    // It collapsed anonymous / not-found / not-member into one 403, and ~28
    // callers depend on that status; widening it to 404 here would silently
    // change their responses and leak league existence. Routes that need the
    // 401 -> 404 -> 403 ordering call resolveLeagueMembership directly.
    const err = new Error('Forbidden') as Error & { status?: number }
    err.status = 403
    throw err
  }
  return result.access
}
