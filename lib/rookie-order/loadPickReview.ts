import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import type { PickReview } from './pickReview'
import type { RookieOrderResult } from './rookieOrderEngine'
import type { LoadedRookieOrderInput } from './loadRookieOrderInput'

export async function loadPickReview(leagueId:string, viewerId:string, loaded:LoadedRookieOrderInput,
  result:RookieOrderResult, baseline?:string[]): Promise<PickReview> {
  const season = loaded.season + 1
  const [config,franchises,rosters,rights,league] = await Promise.all([
    prisma.dynastyLeagueConfig.findUnique({where:{leagueId}}),
    prisma.leagueTeam.findMany({where:{leagueId},select:{id:true,externalId:true,claimedByUserId:true}}),
    prisma.roster.findMany({where:{leagueId},select:{id:true,managerUserId:true,platformUserId:true}}),
    prisma.futureDraftPick.findMany({where:{leagueId,pickSeason:season,status:{in:['active','forfeited','used']}},
      select:{round:true,originalRosterId:true,currentOwnerId:true,status:true}}),
    prisma.league.findUnique({where:{id:leagueId},select:{platform:true,leagueType:true,settings:true}}),
  ])
  const native = loaded.source==='native'
  const claim = franchises.find(t=>t.claimedByUserId===viewerId)
  const mine = rosters.find(r=>r.managerUserId===viewerId || (!r.managerUserId && r.platformUserId===viewerId))
  const teamByRoster = native
    ? new Map([...loaded.rosterIdForTeam].map(([team,roster])=>[roster,team]))
    : new Map(franchises.map(t=>[t.externalId,t.id]))
  const settings = league?.settings as Record<string,unknown>|null
  let rounds = config?.rookieDraftRounds ?? loaded.providerRounds ?? Number(settings?.draft_rounds ?? 4)
  let format = config?.rookieDraftType
  if (league?.leagueType==='c2c' && isNativePlatform(league.platform)) {
    const campus = await prisma.c2CLeagueConfig.findUnique({where:{leagueId}})
    if (campus?.mergedRookieCollegeDraft) {
      rounds = campus.rookieDraftRounds + campus.collegeDraftRounds
      format = campus.rookieDraftType
    }
  }
  const teams = result.slots.map(s=>({id:s.teamId,name:s.name,pending:s.status!=='locked'}))
  const finalists = result.slots.filter(s=>s.status==='provisional' && (s.finish==='Finalist'||s.finish?.startsWith('Alive')))
  const unavailable = rights.some(p=>p.status!=='active')
  return {
    teams,baseline, rounds: Number.isInteger(rounds)&&rounds>0&&rounds<=50?rounds:4,
    format: format==='snake'||format==='auction'?format:'linear',
    viewer: native ? mine && teamByRoster.get(mine.id) : claim?.id,
    finalists: finalists.length===2 && result.phase==='playoffs' &&
      ['reverse_seed','finish_then_seed'].includes(result.config.playoff) ? finalists.map(s=>s.teamId) : [],
    trades: unavailable ? null : loaded.providerTrades !== undefined ? loaded.providerTrades : rights.filter(p=>p.currentOwnerId!==p.originalRosterId).map(p=>({
      round:p.round,original:teamByRoster.get(p.originalRosterId)??'',owner:teamByRoster.get(p.currentOwnerId)??'',
    })),
    warning: unavailable ? 'See the draft room for settled trades or forfeitures.' : 'Projected ownership reflects recorded trades. Conditional picks settle when the room opens.',
  }
}
