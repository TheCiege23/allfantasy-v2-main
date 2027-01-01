import 'server-only'
import {prepareSleeperShare} from './sleeperShare'
import {createHash} from 'node:crypto'
import {isDynastyLeague} from '@/lib/league/isDynastyLeague'
import {automaticRookieOrderSwitch} from './automaticRookieOrder'
import { prisma } from '@/lib/prisma'
import { liveLeagueRosters, liveLeagueUsers, liveRookieFeed } from '@/lib/sleeper/liveLeagueFeed'
import { readLiveRookieOrderSettings } from '@/lib/rookie-order/liveRookieOrderService'
import { automaticRookieOrderMethod } from '@/lib/rookie-order/automaticRookieOrder'
import { engineConfigForMethod } from '@/lib/rookie-order/nextDraftRookieOrder'
import { activeSpecialRookieOrder } from '@/lib/rookie-order/specialRookieOrder'
import { sleeperBoard } from '@/lib/rookie-order/sleeperBoard'

type Input = Parameters<typeof sleeperBoard>[0]
type Draft = {
  league_id: string
  season: string
  status: string
  settings?: { player_type?: number }
  slot_to_roster_id?: Record<string,number|null>
}

export async function loadSleeperBoard(leagueId:string,userId:string,canManage:boolean) {
  const imported = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { userId:true, season:true, bestBallMode:true, leagueVariant:true, leagueType: true, settings: true, platform: true, platformLeagueId: true, sport: true, isDynasty: true },
  })
  const id = imported?.platformLeagueId
  if (!imported || !id || !/^\d+$/.test(id) || imported.platform?.toLowerCase() !== 'sleeper')
    throw new Error('League unavailable')

  const [base, claim, variant] = await Promise.all([
    prisma.dynastyLeagueConfig.findUnique({ where: { leagueId }, select: { rookiePickOrderMethod: true, rookieDraftType: true, rookieDraftRounds: true } }),
    prisma.leagueTeam.findFirst({ where: { leagueId, claimedByUserId: userId }, select: { externalId:true } }),
    imported.leagueType==='devy' ? prisma.devyLeagueConfig.findUnique({where:{leagueId}}) :
      imported.leagueType==='c2c' ? prisma.c2CLeagueConfig.findUnique({where:{leagueId}}) : null,
  ])
  const dynasty=variant??base
  if (!isDynastyLeague(imported) && !dynasty?.rookieDraftRounds && imported.leagueType!=='keeper' &&
      automaticRookieOrderSwitch(imported.settings)!=='on' && !readLiveRookieOrderSettings(imported.settings).enabled)
    throw new Error('League unavailable')
  const method = dynasty?.rookiePickOrderMethod
  const live = readLiveRookieOrderSettings(imported.settings)
  const automatic = await automaticRookieOrderMethod(imported,{configMethod:method})
  if (activeSpecialRookieOrder(imported.settings) || method === 'weighted_lottery' || method === 'lottery' || method === 'commissioner' || (!live.enabled && !automatic)) {
    throw new Error('This league uses a custom draft order. Check the commissioner’s draft settings.')
  }
  const config = live.enabled ? live.config : engineConfigForMethod(automatic ?? 'max_pf')
  const [league,rosters,users,games,trades] = await Promise.all([
    liveRookieFeed<Input['league']>(id,'league'), liveLeagueRosters(id), liveLeagueUsers(id),
    liveRookieFeed<Input['games']>(id,'winners_bracket'), liveRookieFeed<Input['trades']>(id,'traded_picks'),
  ])
  // All-roster playoffs can be projected before Sleeper publishes the first matchup.
  if (!league || Number(league.season)!==imported.season || !rosters || !users || (!games && league.settings.playoff_teams > 0 && league.settings.playoff_teams !== league.total_rosters))
    throw new Error('Waiting for the Sleeper playoff bracket and rosters.')
  const [prior,draft] = await Promise.all([
    league.previous_league_id ? liveLeagueRosters(league.previous_league_id) : null,
    league.draft_id ? liveRookieFeed<Draft>(league.draft_id,'draft') : null,
  ])
  const slots = draft?.league_id === id && draft.season === league.season && draft.status === 'complete' &&
    draft.settings?.player_type === 1 ? draft.slot_to_roster_id : undefined
  // The feed returns the full Sleeper payload. Its panel types describe only a subset.
  const hasStats = (rows: unknown[]): rows is Input['rosters'] =>
    rows.every(r => !!r && typeof r === 'object' && 'settings' in r && !!r.settings)
  if (!hasStats(rosters)) throw new Error('Waiting for roster stats.')
  const board = sleeperBoard({
      draft: {rounds:dynasty?.rookieDraftRounds,format:dynasty?.rookieDraftType,viewer:claim?.externalId},
      config, league, rosters, games: games ?? [], trades: Array.isArray(trades) ? trades : null,
      users: users.map(u => ({...u, display_name: u.display_name ?? '', metadata: u.metadata ?? undefined})),
      history: { rosters: prior && hasStats(prior) ? prior : undefined, slots },
    })
  const rookieDraft = isDynastyLeague(imported) || !!dynasty?.rookieDraftRounds || live.enabled ||
    automaticRookieOrderSwitch(imported.settings)==='on'
  const share=rookieDraft ? prepareSleeperShare(board,id,imported.settings,canManage) : null
  const version = share ? createHash('sha256').update(share.announcement).digest('hex') : ''
  return {...board,share:share ? {...share,version} : null}
}
