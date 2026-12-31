import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { liveLeagueRosters, liveLeagueUsers, liveRookieFeed } from '@/lib/sleeper/liveLeagueFeed'
import { readLiveRookieOrderSettings } from '@/lib/rookie-order/liveRookieOrderService'
import { automaticRookieOrderFromSettings } from '@/lib/rookie-order/automaticRookieOrder'
import { engineConfigForMethod } from '@/lib/rookie-order/nextDraftRookieOrder'
import { activeSpecialRookieOrder } from '@/lib/rookie-order/specialRookieOrder'
import { sleeperBoard } from '@/lib/rookie-order/sleeperBoard'

export const dynamic = 'force-dynamic'

type Input = Parameters<typeof sleeperBoard>[0]
type Draft = {
  league_id: string
  season: string
  status: string
  settings?: { player_type?: number }
  slot_to_roster_id?: Record<string,number|null>
}

export async function GET(_req: Request, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await params
  const refused = await commissionerAccessResponse(leagueId, userId, 'view')
  if (refused) return refused
  const imported = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { leagueType: true, settings: true, platform: true, platformLeagueId: true, sport: true, isDynasty: true },
  })
  const id = imported?.platformLeagueId
  if (!id || !/^\d+$/.test(id) || imported?.platform?.toLowerCase() !== 'sleeper' ||
      (!imported.isDynasty && !['dynasty', 'devy', 'c2c', 'keeper'].includes(String(imported.leagueType).toLowerCase())) || String(imported.sport ?? 'NFL').toUpperCase() !== 'NFL')
    return NextResponse.json({ error: 'League unavailable' }, { status: 404 })

  const [dynasty, claim] = await Promise.all([
    prisma.dynastyLeagueConfig.findUnique({ where: { leagueId }, select: { rookiePickOrderMethod: true, rookieDraftType: true, rookieDraftRounds: true } }),
    prisma.leagueTeam.findFirst({ where: { leagueId, claimedByUserId: userId }, select: { externalId:true } }),
  ])
  const method = dynasty?.rookiePickOrderMethod
  const live = readLiveRookieOrderSettings(imported.settings)
  const automatic = automaticRookieOrderFromSettings(imported.settings, method)
  if (activeSpecialRookieOrder(imported.settings) || method === 'weighted_lottery' || method === 'lottery' || (!live.enabled && !automatic)) {
    return NextResponse.json({ error: 'This league uses a custom draft order. Check the commissioner’s draft settings.' }, { status: 409 })
  }
  const config = live.enabled ? live.config : engineConfigForMethod(automatic ?? 'max_pf')
  const [league,rosters,users,games,trades] = await Promise.all([
    liveRookieFeed<Input['league']>(id,'league'), liveLeagueRosters(id), liveLeagueUsers(id),
    liveRookieFeed<Input['games']>(id,'winners_bracket'), liveRookieFeed<Input['trades']>(id,'traded_picks'),
  ])
  // All-roster playoffs can be projected before Sleeper publishes the first matchup.
  if (!league || !rosters || !users || (!games && league.settings.playoff_teams > 0 && league.settings.playoff_teams !== league.total_rosters))
    return NextResponse.json({ error: 'Waiting for the Sleeper playoff bracket and rosters.' }, { status: 503 })
  const [prior,draft] = await Promise.all([
    league.previous_league_id ? liveLeagueRosters(league.previous_league_id) : null,
    league.draft_id ? liveRookieFeed<Draft>(league.draft_id,'draft') : null,
  ])
  const slots = draft?.league_id === id && draft.season === league.season && draft.status === 'complete' &&
    draft.settings?.player_type === 1 ? draft.slot_to_roster_id : undefined
  // The feed returns the full Sleeper payload. Its panel types describe only a subset.
  const hasStats = (rows: unknown[]): rows is Input['rosters'] =>
    rows.every(r => !!r && typeof r === 'object' && 'settings' in r && !!r.settings)
  if (!hasStats(rosters)) return NextResponse.json({ error: 'Waiting for roster stats.' }, { status: 503 })
  try {
    const board = sleeperBoard({
      draft: {rounds:dynasty?.rookieDraftRounds,format:dynasty?.rookieDraftType,viewer:claim?.externalId},
      config, league, rosters, games: games ?? [], trades: Array.isArray(trades) ? trades : null,
      users: users.map(u => ({...u, display_name: u.display_name ?? '', metadata: u.metadata ?? undefined})),
      history: { rosters: prior && hasStats(prior) ? prior : undefined, slots },
    })
    return NextResponse.json(board, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    const error = e instanceof Error && e.message.startsWith('Waiting') ? e.message : 'Waiting for complete standings.'
    return NextResponse.json({ error }, { status: 503 })
  }
}
