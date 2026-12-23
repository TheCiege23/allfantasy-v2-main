import { prisma } from '@/lib/prisma'

type MinimalSeason = {
  id: string
  leagueId: string
}

type MinimalGenericRoster = {
  id: string
  leagueId: string
  platformUserId: string
}

type MinimalLeagueTeam = {
  id: string
  leagueId: string
  externalId: string
  ownerName: string
  teamName: string
  avatarUrl: string | null
  claimedByUserId: string | null
  platformUserId: string | null
}

type MinimalRedraftRoster = {
  id: string
  seasonId: string
  leagueId: string
  ownerId: string
  ownerName: string
  teamName: string | null
  avatarUrl: string | null
}

export type RedraftRosterLookupResult = {
  season: MinimalSeason | null
  roster: MinimalRedraftRoster | null
  resolvedBy: string | null
  repairedOwnerId: string | null
  ownerIdCandidates: string[]
  requestedOwnerIdCandidates: string[]
  requestedRosterId: string | null
  inferredLeagueId: string | null
}

function trimmed(value: string | null | undefined): string | null {
  const v = String(value ?? '').trim()
  return v || null
}

function uniqueNonEmpty(values: Array<string | null | undefined>): string[] {
  const out: string[] = []
  for (const value of values) {
    const next = trimmed(value)
    if (!next || out.includes(next)) continue
    out.push(next)
  }
  return out
}

function genericRosterIdFromOwnerId(value: string | null | undefined): string | null {
  const ownerId = trimmed(value)
  if (!ownerId) return null
  return ownerId.startsWith('roster:') ? ownerId.slice('roster:'.length).trim() || null : null
}

function preferredOwnerIdFromMappings(args: {
  claimedByUserId?: string | null
  teamPlatformUserId?: string | null
  genericRosterPlatformUserId?: string | null
  genericRosterId?: string | null
}): string {
  return (
    trimmed(args.claimedByUserId) ??
    trimmed(args.teamPlatformUserId) ??
    trimmed(args.genericRosterPlatformUserId) ??
    (trimmed(args.genericRosterId) ? `roster:${trimmed(args.genericRosterId)}` : '')
  )
}

export function buildRedraftOwnerIdCandidates(args: {
  preferredOwnerId?: string | null
  appUserId?: string | null
  claimedByUserId?: string | null
  teamPlatformUserId?: string | null
  genericRosterPlatformUserId?: string | null
  genericRosterId?: string | null
}): string[] {
  const fallbackOwnerId = args.genericRosterId ? `roster:${args.genericRosterId}` : null
  return uniqueNonEmpty([
    args.preferredOwnerId,
    args.appUserId,
    args.claimedByUserId,
    args.teamPlatformUserId,
    args.genericRosterPlatformUserId,
    fallbackOwnerId,
  ])
}

/**
 * Every owner key a team in one league currently answers to.
 *
 * 🛑 THE SET IS THE EVIDENCE, AND IT ONLY MEANS ANYTHING WHEN IT IS COMPLETE. Callers must pass
 * EVERY team in the league, not the teams they happen to be working on — a key missing from the set
 * reads as forgotten, which is the one reading that authorises a write.
 */
export function liveTeamOwnerKeys(
  teams: ReadonlyArray<{ id: string; platformUserId?: string | null; claimedByUserId?: string | null }>,
): Set<string> {
  const keys = new Set<string>()
  for (const team of teams) {
    for (const key of [team.id, team.platformUserId, team.claimedByUserId]) {
      const value = trimmed(key)
      if (value) keys.add(value)
    }
  }
  return keys
}

/**
 * Is this redraft roster keyed to somebody the league no longer has?
 *
 * `RedraftRoster.ownerId` is written once, when the season is materialized, and nothing re-keys it
 * when a team changes manager — so a team's redraft roster can stay keyed to the manager who held
 * it that day. `maybeRepairRedraftRosterOwner` refuses those on purpose: a real manager id is not
 * something to overwrite on a guess.
 *
 * This is the missing evidence. A key carried by NO team in the league cannot be the id of anyone
 * currently in it, so re-pointing it at the team that demonstrably owns the row takes nothing from
 * anybody. It is evidence of ABSENCE, not proof the id is a former manager — so a caller must still
 * refuse on any ambiguity about WHICH team the row belongs to.
 *
 * ⚠ An empty key is NOT stranded. It identifies nothing, so nothing here can reason about it, and
 * the safe answer to a value we cannot reason about is to leave it alone.
 */
export function isStrandedRedraftOwnerId(
  ownerId: string | null | undefined,
  liveKeys: ReadonlySet<string>,
): boolean {
  const id = trimmed(ownerId)
  if (!id) return false
  return !liveKeys.has(id)
}

async function findSeasonByLeagueId(leagueId: string | null): Promise<MinimalSeason | null> {
  if (!leagueId) return null
  return prisma.redraftSeason.findFirst({
    where: { leagueId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, leagueId: true },
  })
}

async function findGenericRosterByOpaqueRef(opaqueRosterId: string | null): Promise<MinimalGenericRoster | null> {
  if (!opaqueRosterId) return null
  const id = genericRosterIdFromOwnerId(opaqueRosterId) ?? opaqueRosterId
  return prisma.roster.findFirst({
    where: { id },
    select: {
      id: true,
      leagueId: true,
      platformUserId: true,
    },
  })
}

async function findLeagueTeamByOpaqueRef(args: {
  opaqueRosterId: string | null
  leagueId?: string | null
}): Promise<MinimalLeagueTeam | null> {
  const opaqueRosterId = trimmed(args.opaqueRosterId)
  if (!opaqueRosterId) return null

  const select = {
    id: true,
    leagueId: true,
    externalId: true,
    ownerName: true,
    teamName: true,
    avatarUrl: true,
    claimedByUserId: true,
    platformUserId: true,
  } as const

  const byId = await prisma.leagueTeam.findFirst({
    where: { id: opaqueRosterId },
    select,
  })
  if (byId) return byId

  const leagueId = trimmed(args.leagueId)
  if (!leagueId) return null

  return prisma.leagueTeam.findFirst({
    where: {
      leagueId,
      externalId: opaqueRosterId,
    },
    select,
  })
}

async function maybeRepairRedraftRosterOwner(args: {
  roster: MinimalRedraftRoster
  seasonId: string
  team?: MinimalLeagueTeam | null
  genericRoster?: MinimalGenericRoster | null
}): Promise<{ roster: MinimalRedraftRoster; repairedOwnerId: string | null }> {
  const preferredOwnerId = preferredOwnerIdFromMappings({
    claimedByUserId: args.team?.claimedByUserId,
    teamPlatformUserId: args.team?.platformUserId,
    genericRosterPlatformUserId: args.genericRoster?.platformUserId,
    genericRosterId: args.genericRoster?.id ?? genericRosterIdFromOwnerId(args.roster.ownerId),
  })

  const currentOwnerId = trimmed(args.roster.ownerId)
  if (!preferredOwnerId || !currentOwnerId || preferredOwnerId === currentOwnerId) {
    return { roster: args.roster, repairedOwnerId: null }
  }

  const safeToRepair =
    currentOwnerId.startsWith('roster:') ||
    currentOwnerId === trimmed(args.team?.platformUserId) ||
    currentOwnerId === trimmed(args.genericRoster?.platformUserId) ||
    // The team's own row id names no manager, so whoever claimed the team takes it from nobody.
    (currentOwnerId === trimmed(args.team?.id) && preferredOwnerId === trimmed(args.team?.claimedByUserId))

  if (!safeToRepair) {
    return { roster: args.roster, repairedOwnerId: null }
  }

  const conflict = await prisma.redraftRoster.findFirst({
    where: {
      seasonId: args.seasonId,
      ownerId: preferredOwnerId,
      NOT: { id: args.roster.id },
    },
    select: { id: true },
  })
  if (conflict) {
    return { roster: args.roster, repairedOwnerId: null }
  }

  const updated = await prisma.redraftRoster.update({
    where: { id: args.roster.id },
    data: {
      ownerId: preferredOwnerId,
      ...(args.team
        ? {
            ownerName: args.team.ownerName,
            teamName: args.team.teamName,
            avatarUrl: args.team.avatarUrl ?? null,
          }
        : {}),
    },
    select: {
      id: true,
      seasonId: true,
      leagueId: true,
      ownerId: true,
      ownerName: true,
      teamName: true,
      avatarUrl: true,
    },
  })

  return {
    roster: updated,
    repairedOwnerId: preferredOwnerId,
  }
}

/**
 * The season roster a team answers to.
 *
 * 🛑 THE TEAM'S OWN ROW ID IS ASKED FOR FIRST. It is the key of a team that had no manager, and of every
 * team whose manager runs several (`seasonRosterOwnerKeys`). For the second kind the platform id is also
 * a candidate, and it can be the key of that manager's OTHER team — asked for together, the database
 * answers with either.
 */
async function findSeasonRosterFor(
  seasonId: string,
  team: MinimalLeagueTeam | null,
  ownerIds: string[],
): Promise<MinimalRedraftRoster | null> {
  const find = (ids: string[]) =>
    prisma.redraftRoster.findFirst({
      where: { seasonId, ownerId: { in: ids } },
      select: {
        id: true,
        seasonId: true,
        leagueId: true,
        ownerId: true,
        ownerName: true,
        teamName: true,
        avatarUrl: true,
      },
    })
  return (team ? await find([team.id]) : null) ?? (await find(ownerIds))
}

export type RedraftRosterLookupArgs = {
  userId: string
  requestedRosterId?: string | null
  seasonId?: string | null
  leagueId?: string | null
}

/**
 * Internal: the owner-repair the write-capable resolver would apply to the resolved roster, captured
 * by the read-only core so the write wrapper can act on it WITHOUT the core itself ever writing.
 * Null when there is no resolved roster to repair.
 */
type RedraftRosterRepairContext = {
  roster: MinimalRedraftRoster
  seasonId: string
  team: MinimalLeagueTeam | null
  genericRoster: MinimalGenericRoster | null
  /** `resolvedBy` to use IF (and only if) a repair actually writes. Undefined = keep base resolvedBy. */
  resolvedByOnRepair?: string
}

/**
 * Pure read-only resolution core. Performs ONLY lookups (no writes, no owner repair, no mutation) and
 * returns the resolved `RedraftRosterLookupResult` (with `repairedOwnerId: null`) alongside the
 * repair context the write-capable wrapper may later act on. Shared by both public entry points so the
 * read-only and write-capable paths resolve identity identically.
 */
async function resolveRedraftRosterLookupCore(args: RedraftRosterLookupArgs): Promise<{
  result: RedraftRosterLookupResult
  repairContext: RedraftRosterRepairContext | null
}> {
  const requestedRosterId = trimmed(args.requestedRosterId)
  const explicitSeasonId = trimmed(args.seasonId)
  const explicitLeagueId = trimmed(args.leagueId)

  let season: MinimalSeason | null = explicitSeasonId
    ? await prisma.redraftSeason.findFirst({
        where: { id: explicitSeasonId },
        select: { id: true, leagueId: true },
      })
    : null

  const exactRedraftRoster = requestedRosterId
    ? await prisma.redraftRoster.findFirst({
        where: { id: requestedRosterId },
        select: {
          id: true,
          seasonId: true,
          leagueId: true,
          ownerId: true,
          ownerName: true,
          teamName: true,
          avatarUrl: true,
        },
      })
    : null

  if (!season && exactRedraftRoster) {
    season = { id: exactRedraftRoster.seasonId, leagueId: exactRedraftRoster.leagueId }
  }

  const requestedGenericRoster = await findGenericRosterByOpaqueRef(requestedRosterId)
  let inferredLeagueId =
    explicitLeagueId ??
    season?.leagueId ??
    exactRedraftRoster?.leagueId ??
    requestedGenericRoster?.leagueId ??
    null

  const requestedTeam = await findLeagueTeamByOpaqueRef({
    opaqueRosterId: requestedRosterId,
    leagueId: inferredLeagueId,
  })

  inferredLeagueId =
    explicitLeagueId ??
    season?.leagueId ??
    exactRedraftRoster?.leagueId ??
    requestedGenericRoster?.leagueId ??
    requestedTeam?.leagueId ??
    null

  if (!season) {
    season = await findSeasonByLeagueId(inferredLeagueId)
  }

  inferredLeagueId = explicitLeagueId ?? season?.leagueId ?? inferredLeagueId

  if (exactRedraftRoster && (!season || exactRedraftRoster.seasonId === season.id)) {
    return {
      result: {
        season: season ?? { id: exactRedraftRoster.seasonId, leagueId: exactRedraftRoster.leagueId },
        roster: exactRedraftRoster,
        resolvedBy: 'requested_redraft_roster_id',
        repairedOwnerId: null,
        ownerIdCandidates: [],
        requestedOwnerIdCandidates: [],
        requestedRosterId,
        inferredLeagueId,
      },
      repairContext: {
        roster: exactRedraftRoster,
        seasonId: exactRedraftRoster.seasonId,
        team: requestedTeam,
        genericRoster: requestedGenericRoster,
      },
    }
  }

  if (!season) {
    return {
      result: {
        season: null,
        roster: null,
        resolvedBy: null,
        repairedOwnerId: null,
        ownerIdCandidates: [],
        requestedOwnerIdCandidates: [],
        requestedRosterId,
        inferredLeagueId,
      },
      repairContext: null,
    }
  }

  const requestedOwnerIdCandidates = buildRedraftOwnerIdCandidates({
    claimedByUserId: requestedTeam?.claimedByUserId,
    teamPlatformUserId: requestedTeam?.platformUserId,
    genericRosterPlatformUserId: requestedGenericRoster?.platformUserId,
    genericRosterId: requestedGenericRoster?.id ?? genericRosterIdFromOwnerId(requestedRosterId),
  })

  if (requestedOwnerIdCandidates.length > 0) {
    const requestedMappedRoster = await findSeasonRosterFor(season.id, requestedTeam, requestedOwnerIdCandidates)

    if (requestedMappedRoster) {
      return {
        result: {
          season,
          roster: requestedMappedRoster,
          resolvedBy: 'requested_identity_map',
          repairedOwnerId: null,
          ownerIdCandidates: [],
          requestedOwnerIdCandidates,
          requestedRosterId,
          inferredLeagueId,
        },
        repairContext: {
          roster: requestedMappedRoster,
          seasonId: season.id,
          team: requestedTeam,
          genericRoster: requestedGenericRoster,
        },
      }
    }
  }

  const viewerTeam = await prisma.leagueTeam.findFirst({
    where: {
      leagueId: season.leagueId,
      OR: [{ claimedByUserId: args.userId }, { platformUserId: args.userId }],
    },
    select: {
      id: true,
      leagueId: true,
      externalId: true,
      ownerName: true,
      teamName: true,
      avatarUrl: true,
      claimedByUserId: true,
      platformUserId: true,
    },
  })

  const viewerPlatformIds = uniqueNonEmpty([args.userId, viewerTeam?.platformUserId])
  const viewerGenericRoster =
    viewerPlatformIds.length > 0
      ? await prisma.roster.findFirst({
          where: {
            leagueId: season.leagueId,
            platformUserId: { in: viewerPlatformIds },
          },
          select: {
            id: true,
            leagueId: true,
            platformUserId: true,
          },
        })
      : null

  const ownerIdCandidates = buildRedraftOwnerIdCandidates({
    preferredOwnerId: args.userId,
    appUserId: args.userId,
    claimedByUserId: viewerTeam?.claimedByUserId,
    teamPlatformUserId: viewerTeam?.platformUserId,
    genericRosterPlatformUserId: viewerGenericRoster?.platformUserId,
    genericRosterId: viewerGenericRoster?.id,
  })

  if (ownerIdCandidates.length === 0) {
    return {
      result: {
        season,
        roster: null,
        resolvedBy: null,
        repairedOwnerId: null,
        ownerIdCandidates,
        requestedOwnerIdCandidates,
        requestedRosterId,
        inferredLeagueId,
      },
      repairContext: null,
    }
  }

  const viewerRoster = await findSeasonRosterFor(season.id, viewerTeam, ownerIdCandidates)

  if (!viewerRoster) {
    return {
      result: {
        season,
        roster: null,
        resolvedBy: null,
        repairedOwnerId: null,
        ownerIdCandidates,
        requestedOwnerIdCandidates,
        requestedRosterId,
        inferredLeagueId,
      },
      repairContext: null,
    }
  }

  return {
    result: {
      season,
      roster: viewerRoster,
      resolvedBy: 'viewer_owner_candidates',
      repairedOwnerId: null,
      ownerIdCandidates,
      requestedOwnerIdCandidates,
      requestedRosterId,
      inferredLeagueId,
    },
    repairContext: {
      roster: viewerRoster,
      seasonId: season.id,
      team: viewerTeam,
      genericRoster: viewerGenericRoster,
      resolvedByOnRepair: 'viewer_owner_repaired',
    },
  }
}

/**
 * READ-ONLY identity/roster resolver. Performs lookups ONLY — never writes, never repairs an owner,
 * never mutates, syncs, or backfills. Returns the resolved roster exactly as stored (`repairedOwnerId`
 * is always null). This is the seam Decision OS / Canonical World bridge work must call; it cannot
 * violate the shadow read-only invariant. See {@link resolveRedraftRosterLookup} for the legacy
 * write-capable variant.
 */
export async function resolveRedraftRosterLookupReadOnly(
  args: RedraftRosterLookupArgs,
): Promise<RedraftRosterLookupResult> {
  const { result } = await resolveRedraftRosterLookupCore(args)
  return result
}

/**
 * WRITE-CAPABLE legacy resolver. Resolves identity via the read-only core, then applies the existing
 * owner-repair side effect (`prisma.redraftRoster.update` via {@link maybeRepairRedraftRosterOwner})
 * to preserve current production behavior for the legacy routes that depend on it (keeper/context,
 * redraft/roster). Decision OS bridge code MUST NOT call this — use
 * {@link resolveRedraftRosterLookupReadOnly} instead.
 */
export async function resolveRedraftRosterLookup(
  args: RedraftRosterLookupArgs,
): Promise<RedraftRosterLookupResult> {
  const { result, repairContext } = await resolveRedraftRosterLookupCore(args)
  if (!repairContext) return result

  const repaired = await maybeRepairRedraftRosterOwner({
    roster: repairContext.roster,
    seasonId: repairContext.seasonId,
    team: repairContext.team,
    genericRoster: repairContext.genericRoster,
  })

  return {
    ...result,
    roster: repaired.roster,
    repairedOwnerId: repaired.repairedOwnerId,
    resolvedBy:
      repaired.repairedOwnerId && repairContext.resolvedByOnRepair
        ? repairContext.resolvedByOnRepair
        : result.resolvedBy,
  }
}
