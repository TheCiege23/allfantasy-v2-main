import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { resolvePlatformUser } from '@/lib/platform/current-user'
import { resolveLeagueAccess } from '@/lib/league-access'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isRosterManagedBy } from '@/lib/league/rosterManager'
import { resolveRostersForTeams } from '@/lib/leagues/rosterTeamIdentity'
import { isProspectLeagueType } from '@/lib/decision-os/trade/sportPointsValue'
import { playerIdSpaceFor, resolveTradePlayers, rosteredIdsOf } from '@/lib/decision-os/trade/tradePlayers'
import { importedTradeRosterSlots } from '@/lib/decision-os/trade/importedPlayoffRules'
import {
  hasTeamTradePreferences, readTeamTradePreferences, tradeBlockPositions, type TradeBlockInterest,
} from '@/lib/trade-block/teamTradePreferences'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ leagueId: string }> }
const respond = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
})

async function loadBoard({ params }: Context) {
  const { leagueId } = await params
  const { appUserId } = await resolvePlatformUser()
  if (!appUserId) return respond({ error: 'Sign in to view the trade block.' }, 401)
  if (!(await resolveLeagueAccess(leagueId, appUserId))?.isMember) return respond({ error: 'League membership is required.' }, 403)
  const [league, rosters, teams] = await Promise.all([
    prisma.league.findUnique({
      where: { id: leagueId }, select: { id: true, sport: true, platform: true, leagueType: true, settings: true, starters: true },
    }),
    prisma.roster.findMany({
      where: { leagueId }, select: { id: true, platformUserId: true, managerUserId: true, playerData: true },
      orderBy: { id: 'asc' },
    }),
    prisma.leagueTeam.findMany({
      where: { leagueId, lifecycleState: { not: 'ARCHIVED' } },
      select: { externalId: true, teamName: true, platformUserId: true, claimedByUserId: true },
    }),
  ])
  if (!league) return respond({ error: 'League unavailable.' }, 404)
  const native = isNativePlatform(league.platform)
  const source = resolveRostersForTeams(teams, rosters, (team) => [team.platformUserId, team.externalId, team.claimedByUserId])
  const byRoster = new Map(teams.map((team) => [native ? team.externalId : source.get(team.externalId)?.id, team]))
  const managed = rosters.filter((roster) => {
    const team = byRoster.get(roster.id)
    if (native) return isRosterManagedBy(roster, appUserId)
    return team && (team.claimedByUserId === appUserId ||
      (team.claimedByUserId == null && isRosterManagedBy(roster, appUserId)))
  })
  const assets: TradeBlockInterest[] = ['picks', 'young', 'veterans', 'faab']
  const campus = ['NCAAF', 'NCAAB'].includes(league.sport)
  if (campus || isProspectLeagueType(league.leagueType)) assets.push('prospects', 'nil')
  const positions = tradeBlockPositions(league.sport, importedTradeRosterSlots(league.sport, league.settings, league.starters))
  return { leagueId, league, native, appUserId, rosters, managed, byRoster, positions, assets }
}

export async function GET(_req: Request, ctx: Context) {
  const board = await loadBoard(ctx)
  if (board instanceof NextResponse) return board
  const { leagueId, league, native, rosters, managed, byRoster, assets, positions } = board
  const stored = await prisma.leagueTradeBlockPost.findMany({
    where: { rosterId: { in: rosters.map((roster) => roster.id) } },
    select: { rosterId: true, details: true, publishedBy: true, updatedAt: true },
    orderBy: [{ updatedAt: 'desc' }, { rosterId: 'asc' }],
  })
  const rosterById = new Map(rosters.map((roster) => [roster.id, roster]))
  const title = (rosterId: string) => byRoster.get(rosterId)?.teamName ?? 'Team'
  const owned = new Map(rosters.map((roster) => [roster.id, new Set(rosteredIdsOf(roster.playerData))]))
  const current = stored.flatMap((row) => {
    const roster = rosterById.get(row.rosterId)
    const team = byRoster.get(row.rosterId)
    const active = roster && (native
      ? isRosterManagedBy(roster, row.publishedBy)
      : team && (team.claimedByUserId ? team.claimedByUserId === row.publishedBy : isRosterManagedBy(roster, row.publishedBy)))
    if (!active) return []
    const data = readTeamTradePreferences(row.details, positions, assets)
    if (!data) return []
    const details = { ...data, playerIds: data.playerIds.filter((id) => owned.get(row.rosterId)?.has(id)) }
    return hasTeamTradePreferences(details)
      ? [{ rosterId: row.rosterId, teamName: title(row.rosterId), details, updatedAt: row.updatedAt }]
      : []
  })
  const playerIds = new Set([...managed.flatMap((roster) => [...(owned.get(roster.id) ?? [])]),
    ...current.flatMap(({ details }) => details.playerIds)])
  const identities = await resolveTradePlayers([...playerIds], {
    space: playerIdSpaceFor(league), sport: league.sport, membershipCheckedLeagueId: leagueId,
  })
  const players = (ids: Iterable<string>) => [...ids].flatMap((id) => {
    const player = identities.get(id)
    return player?.ok ? [{ id, name: player.name, position: player.position }] : []
  }).sort((a, b) => a.name.localeCompare(b.name))
  return respond({
    positions, assets,
    editors: managed.map((roster) => ({ rosterId: roster.id, teamName: title(roster.id), players: players(owned.get(roster.id) ?? []) })),
    posts: current.map((post) => ({ ...post, players: players(post.details.playerIds) })),
  })
}

export async function PUT(req: Request, ctx: Context) {
  const board = await loadBoard(ctx)
  if (board instanceof NextResponse) return board
  const input = await req.json().catch(() => null)
  const roster = board.managed.find((row) => row.id === input?.rosterId)
  if (!roster) return respond({ error: 'Choose a team you manage in this league.' }, 403)
  const details = readTeamTradePreferences(input?.details, board.positions, board.assets)
  if (!details || !hasTeamTradePreferences(details)) return respond({ error: 'Choose an offer, choose something you want, or add a note.' }, 400)
  const owned = new Set(rosteredIdsOf(roster.playerData))
  if (details.playerIds.some((id) => !owned.has(id))) return respond({ error: 'Only players on your current roster can be offered.' }, 409)
  const data = { publishedBy: board.appUserId, details }
  await prisma.leagueTradeBlockPost.upsert({
    where: { rosterId: roster.id }, create: { rosterId: roster.id, ...data }, update: data,
  })
  return respond({ ok: true })
}

export async function DELETE(req: Request, ctx: Context) {
  const board = await loadBoard(ctx)
  if (board instanceof NextResponse) return board
  const rosterId = new URL(req.url).searchParams.get('rosterId')
  if (!rosterId || !board.managed.some((roster) => roster.id === rosterId)) return respond({ error: 'Choose a team you manage in this league.' }, 403)
  await prisma.leagueTradeBlockPost.deleteMany({ where: { rosterId } })
  return respond({ ok: true })
}
