import { rosterSourceTeamId } from '@/lib/league-import/importedRosterIdentity'
import { commissionerAccessResponse, type CommissionerNeed } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getLeagueRole } from '@/lib/league/permissions'
import { teamlessCoCommissionerIds } from '@/lib/league/tournamentCoCommissioners'
import { isOrphanPlatformUserId } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import { trackDiscoveryOrphanAdoption } from '@/lib/discovery-analytics/server'
import { assignLeagueSeat, releaseLeagueSeat } from '@/lib/league/leagueSeats'
import { endManagedForNewOwners } from '@/lib/inactive-manager/inactiveManagerService'

type SessionWithUser = { user?: { id?: string } } | null

/** GET: list managers/rosters. DELETE: remove manager. PATCH: assign user to roster (orphan adoption). */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as SessionWithUser
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params

  const role = await getLeagueRole(leagueId, userId)
  if (role !== 'commissioner' && role !== 'co_commissioner') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const [leagueRow, teamRows, rosters] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    prisma.leagueTeam.findMany({
      where: { leagueId },
      select: {
        id: true,
        externalId: true,
        ownerName: true,
        teamName: true,
        avatarUrl: true,
        isCommissioner: true,
        isCoCommissioner: true,
        isOrphan: true,
        role: true,
        platformUserId: true,
        claimedByUserId: true,
      },
    }),
    prisma.roster.findMany({
      where: { leagueId },
      select: { id: true, platformUserId: true, playerData: true },
    }),
  ])
  // Co-commissioners the tournament that created this league granted (no team needed). A team's own
  // flag only covers people holding a seat, so the list would otherwise show them as plain managers.
  const tournamentCoIds = new Set(teamlessCoCommissionerIds(leagueRow?.settings))
  const teams = teamRows.map(({ claimedByUserId, ...t }) => ({
    ...t,
    isCoCommissioner: t.isCoCommissioner || (!t.isCommissioner && Boolean(claimedByUserId) && tournamentCoIds.has(claimedByUserId as string)),
  }))
  const candidateUserIds = Array.from(
    new Set([
      ...rosters.map((r) => r.platformUserId).filter((id): id is string => Boolean(id)),
      ...tournamentCoIds,
    ]),
  )
  const appUsers = candidateUserIds.length
    ? await prisma.appUser.findMany({
        where: { id: { in: candidateUserIds } },
        select: { id: true, username: true, displayName: true },
      })
    : []
  const appUserById = new Map(appUsers.map((u) => [u.id, u]))
  const teamByExtId = new Map(teams.map((t) => [t.externalId, t]))
  // Imported seats retain their provider team ID even after a local account claims them.
  const managers = rosters.map((r) => {
    const sourceId = rosterSourceTeamId(r.playerData)
    const team = sourceId ? teamByExtId.get(sourceId) :
      teamByExtId.get(r.platformUserId) ?? teamByExtId.get(r.id)
    const appUser = r.platformUserId ? appUserById.get(r.platformUserId) : null
    return {
      rosterId: r.id,
      userId: r.platformUserId,
      username: appUser?.username ?? null,
      displayName: team?.ownerName ?? appUser?.displayName ?? team?.teamName ?? r.platformUserId,
      leagueTeamId: team?.id ?? null,
      isCommissioner: team?.isCommissioner ?? false,
      isCoCommissioner: Boolean(team?.isCoCommissioner) || (!team?.isCommissioner && Boolean(r.platformUserId) && tournamentCoIds.has(r.platformUserId as string)),
      isOrphanTeam: team?.isOrphan ?? false,
      teamRole: team?.role ?? 'member',
    }
  })
  // Every tournament co-commissioner, seat or not, so a screen can list the people who run the league.
  const tournamentCoCommissioners = [...tournamentCoIds].map((id) => {
    const u = appUserById.get(id)
    return {
      userId: id,
      username: u?.username ?? null,
      displayName: u?.displayName ?? u?.username ?? null,
      hasTeam: rosters.some((r) => r.platformUserId === id),
    }
  })

  return NextResponse.json({
    teams,
    rosters: rosters.map((r) => ({ id: r.id, platformUserId: r.platformUserId })),
    managers,
    tournamentCoCommissioners,
  })
}

/**
 * Releasing or reassigning a seat is league setup — except a commissioner's own seat (the owner's team, or a team
 * flagged commissioner or co-commissioner), which only the head commissioner may touch. Both handlers let ANY
 * co-commissioner through, including one limited to chat, and a co-commissioner could release the head commissioner's
 * team (2026-11-16).
 */
async function seatNeed(leagueId: string, rosterId: string): Promise<CommissionerNeed> {
  const [league, roster, team] = await Promise.all([
    prisma.league.findFirst({ where: { id: leagueId }, select: { userId: true } }),
    prisma.roster.findFirst({ where: { id: rosterId, leagueId }, select: { platformUserId: true } }),
    prisma.leagueTeam.findFirst({ where: { leagueId, externalId: rosterId }, select: { isCommissioner: true, isCoCommissioner: true } }),
  ])
  const ownersSeat = Boolean(league?.userId && roster?.platformUserId === league.userId)
  return ownersSeat || team?.isCommissioner || team?.isCoCommissioner ? 'head' : 'league'
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as SessionWithUser
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params

  const rosterId = req.nextUrl.searchParams?.get('rosterId') ?? (await req.json().catch(() => ({}))).rosterId
  if (!rosterId) return NextResponse.json({ error: 'rosterId required' }, { status: 400 })
  const refused = await commissionerAccessResponse(leagueId, userId, await seatNeed(leagueId, rosterId))
  if (refused) return refused

  // Releases every record of the seat — roster, team, entry slot, membership, season roster.
  // Renaming the roster's owner alone left the removed manager's team claim, membership and
  // season ownership in place, so they kept access to and control of the team.
  const released = await prisma.$transaction((tx) => releaseLeagueSeat(tx, { leagueId, rosterId }))
  if (!released.ok) {
    return NextResponse.json({ error: 'Roster not found or does not belong to this league' }, { status: 404 })
  }

  return NextResponse.json({
    status: 'ok',
    message: 'Manager removed; the team is open for the next person who joins.',
    rosterId,
  })
}

/** PATCH: assign a user to a roster (e.g. adopt orphan team). Body: { rosterId, userId }. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as SessionWithUser
  const commissionerId = session?.user?.id
  if (!commissionerId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await params
  const body = await req.json().catch(() => ({}))
  const rosterId = body?.rosterId ?? null
  const userId = body?.userId ?? null
  if (!rosterId || !userId) {
    return NextResponse.json({ error: 'rosterId and userId required' }, { status: 400 })
  }
  const refused = await commissionerAccessResponse(leagueId, commissionerId, await seatNeed(leagueId, String(rosterId)))
  if (refused) return refused

  const roster = await prisma.roster.findFirst({
    where: { id: rosterId, leagueId },
    select: { id: true, platformUserId: true },
  })
  if (!roster) {
    return NextResponse.json({ error: 'Roster not found or does not belong to this league' }, { status: 404 })
  }

  const wasOrphan = isOrphanPlatformUserId(roster.platformUserId)

  // The seat writer, with `replaceExisting` so a commissioner can hand a held team to someone
  // else. Setting only the roster owner left the new manager unable to reach their own roster
  // through the redraft routes (which check the team claim) after the draft.
  const seat = await prisma.$transaction((tx) =>
    assignLeagueSeat(tx, { leagueId, rosterId, userId, replaceExisting: true }),
  )
  if (!seat.ok) {
    const status = seat.code === 'ROSTER_NOT_FOUND' || seat.code === 'USER_NOT_FOUND' ? 404 : 409
    return NextResponse.json({ error: seat.message, code: seat.code }, { status })
  }

  // The team has a real manager now: if Chimmy was running it, Chimmy steps off at once (not at the
  // next hourly sweep), and the commissioner who handed it to Chimmy is told.
  const leagueName = (await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true } }))?.name ?? null
  await endManagedForNewOwners(leagueId, commissionerId, leagueName).catch((error) => {
    console.warn('[commissioner managers] Chimmy hand-back failed; the hourly sweep will retry', error instanceof Error ? error.message : error)
  })

  if (wasOrphan) {
    await trackDiscoveryOrphanAdoption(
      { leagueId, rosterId, userId },
      { commissionerId, source: 'managers_route' }
    )
  }

  return NextResponse.json({ status: 'ok', rosterId, userId })
}
