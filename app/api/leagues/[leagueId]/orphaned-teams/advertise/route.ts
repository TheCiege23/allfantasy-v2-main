import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { openTeamPostingAccess, openTeamRosterIds } from '@/lib/orphan-marketplace/openTeamListings'
import { NON_TEAM_LISTING_ROSTER_IDS } from '@/lib/orphan-marketplace/publicOpenTeam'
import { matchTeamIdForRoster } from '@/lib/leagues/rosterTeamIdentity'

type Context = { params: Promise<{ leagueId: string }> }

async function postingScope(ctx: Context) {
  const { leagueId } = await ctx.params
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const access = await openTeamPostingAccess(leagueId, userId)
  if (!access.canPost) return NextResponse.json({ error: 'Ask your commissioner to list an open team for this league.' }, { status: 403 })
  return { leagueId, userId, isCommissioner: access.isCommissioner }
}

export async function GET(_req: Request, ctx: Context) {
  const scope = await postingScope(ctx)
  if (scope instanceof NextResponse) return scope
  const league = await prisma.league.findUnique({
    where: { id: scope.leagueId },
    select: {
      name: true,
      sport: true,
      rosters: {
        where: { managerUserId: null, OR: [{ platformUserId: { startsWith: 'orphan-' } }, { platformUserId: { startsWith: 'open-slot-' } }] },
        select: { id: true },
      },
      teams: { select: { id: true, externalId: true, legacyRosterId: true, platformUserId: true, claimedByUserId: true, teamName: true } },
    },
  })
  if (!league) return NextResponse.json({ error: 'League not found.' }, { status: 404 })
  const [rosters, listings] = await Promise.all([
    openTeamRosterIds(scope.leagueId, league.rosters.map(roster => roster.id)),
    prisma.findLeagueListing.findMany({ where: { leagueId: scope.leagueId, isActive: true }, select: { id: true, rosterId: true } }),
  ])
  const listingIds = new Map(listings.map(listing => [listing.rosterId, listing.id]))
  const teams = Array.from(rosters.values(), roster => {
    const teamId = matchTeamIdForRoster(roster, league.teams)
    const team = league.teams.find(row => row.id === teamId)
      ?? league.teams.find(row => row.externalId === roster.id || row.legacyRosterId === roster.id)
    return { rosterId: roster.id, name: team?.teamName?.trim() || 'Open team', listingId: listingIds.get(roster.id) ?? null }
  })
  return NextResponse.json({ name: league.name, sport: league.sport, teams, commissioner: scope.isCommissioner })
}

export async function POST(req: Request, ctx: Context) {
  const scope = await postingScope(ctx)
  if (scope instanceof NextResponse) return scope
  const body = await req.json().catch(() => null)
  const ids: string[] = Array.isArray(body?.rosterIds)
    ? [...new Set<string>(body.rosterIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128))]
    : []
  if (!ids.length || ids.length > 40) {
    return NextResponse.json({ error: 'Select between 1 and 40 open teams.' }, { status: 400 })
  }
  const { leagueId } = scope
  const result = await prisma.$transaction(async tx => {
    if (body.listed === false) {
      const removed = await tx.findLeagueListing.updateMany({
        where: { leagueId, rosterId: { in: ids, notIn: [...NON_TEAM_LISTING_ROSTER_IDS] }, isActive: true },
        data: { isActive: false },
      })
      return { advertised: 0, removed: removed.count, listings: [] }
    }
    const league = await tx.league.findUnique({ where: { id: leagueId }, select: { name: true, sport: true, lifecycleState: true, teams: {
      select: { id: true, externalId: true, legacyRosterId: true, platformUserId: true, claimedByUserId: true, teamName: true },
    } } })
    if (!league || league.lifecycleState === 'archived') return null
    const vacancies = await openTeamRosterIds(leagueId, ids, tx)
    if (vacancies.size !== ids.length) return null
    const listings = []
    for (const rosterId of ids) {
      const roster = vacancies.get(rosterId)!
      const teamId = matchTeamIdForRoster(roster, league.teams)
      const team = league.teams.find(row => row.id === teamId)
        ?? league.teams.find(row => row.externalId === roster.id || row.legacyRosterId === roster.id)
      const headline = [team?.teamName?.trim() || 'Open team', league.name?.trim()].filter(Boolean).join(' · ').slice(0, 256)
      const fields = { isActive: true, headline, sport: league.sport }
      const listing = await tx.findLeagueListing.upsert({
        where: { leagueId_rosterId: { leagueId, rosterId } },
        create: { leagueId, rosterId, ...fields },
        update: fields,
        select: { id: true, rosterId: true },
      })
      listings.push(listing)
    }
    if (scope.isCommissioner && body.listed === undefined) {
      await tx.leagueChatMessage.create({ data: {
        leagueId,
        userId: scope.userId,
        message: `Commissioner advertised ${listings.length} open team(s) on Find a League.`,
        type: 'system',
        metadata: { isSystem: true, orphanAdvertised: true },
      } })
    }
    return { advertised: listings.length, removed: 0, listings }
  })
  return result
    ? NextResponse.json(result)
    : NextResponse.json({ error: 'An open team changed. Refresh the list and try again.' }, { status: 409 })
}
