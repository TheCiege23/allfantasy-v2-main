import 'server-only'
import { prisma } from '@/lib/prisma'
import { parseLeagueNotificationPrefs } from '@/lib/league/league-notification-prefs'
import { playoffStatusCopy, playoffStatusPrefix } from '@/lib/redraft/playoffStatusNotify'
import { loadOutlookInputs } from '@/lib/core-app/seasonOutlook'
import { mathStatus } from '@/lib/core-app/outlookSim'
import { rebuildNoticePrefix } from '@/lib/trade-intel/rebuildPlanNotice'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'

type Run={runKey:string;executed:boolean;status?:string;advancedFreshness?:boolean}

export function completedImports(runs:Run[]){
  return [...new Set(runs.filter(r=>r.executed && r.status==='completed' && r.advancedFreshness===true)
    .map(r=>r.runKey))].flatMap(key=>{
    const match=/^(sleeper|fantrax|espn|yahoo|mfl|fleaflicker):(.+):(\d{4})$/i.exec(key)
    return match?[{platform:{equals:match[1].toLowerCase(),mode:'insensitive' as const},
      platformLeagueId:match[2],season:Number(match[3])}]:[]
  })
}

// The collector already authenticates and leases each connection. Restrict
// notices to explicit league opt-ins and recheck the viewer in weekly history.
export async function importAlerts(runs:Run[]){
  const stats={sent:0,failed:0}
  const OR=completedImports(runs)
  if(!OR.length || process.env.PLAYOFF_STATUS_PUSH?.trim().toLowerCase()==='off') return stats
  const deadline=Date.now()+8000
  const leagues=await prisma.league.findMany({
    where:{OR,settings:{path:['leagueNotificationPrefs','playoffRace'],equals:true}},
    select:{id:true,name:true,platform:true,platformLeagueId:true,season:true,sport:true,leagueType:true,settings:true},
  })
  for(const league of leagues){
    if(Date.now()>deadline) break
    if(parseLeagueNotificationPrefs(league.settings).playoffRace!==true) continue
    try{
      const teams=await prisma.leagueTeam.findMany({
        where:{leagueId:league.id,claimedByUserId:{not:null},isOrphan:false},
        select:{externalId:true,teamName:true,claimedByUserId:true},
      })
      if(!teams.length) continue
      const prefix=playoffStatusPrefix(league.id,league.season)
      const rebuild=rebuildNoticePrefix(league.id,league.season)
      const keys=(user:string)=>[`${prefix}:clinched:${user}`,`${prefix}:eliminated:${user}`,`${rebuild}:${user}`]
      const done=new Set((await prisma.platformNotification.findMany({
        where:{sourceKey:{in:teams.flatMap(t=>keys(t.claimedByUserId!))}},select:{sourceKey:true},
      })).map(r=>r.sourceKey))
      for(const t of teams){
        if(Date.now()>deadline) break
        const user=t.claimedByUserId
        if(!user || teams.filter(a=>a.claimedByUserId===user).length!==1 || keys(user).some(k=>done.has(k))) continue
        const input=await loadOutlookInputs(user,[league])
        const p=input?.prepared[0]
        if(!p?.statusCanBeCertified || p.season!==league.season || p.league.id!==league.id ||
          !input?.myRosters.has(p.pid+':'+t.externalId) || !p.sim.teams.some(a=>a.rosterId===t.externalId)) continue
        const status=mathStatus(p.sim,t.externalId)
        if(!status) continue
        const delivery=await dispatchNotification({
          userIds:[user],category:'matchup_results',productType:'app',type:'playoff_'+status,
          ...playoffStatusCopy(status,t.teamName,league.name??''),
          actionHref:'/core/season-outlook?league='+encodeURIComponent(league.id)+'#playoff-push',
          actionLabel:'Open Playoff Push',leagueId:league.id,severity:'medium',
          dedupePrefix:prefix+':'+status,meta:{leagueId:league.id,season:p.season,playoffStatus:status,rosterId:t.externalId},
        })
        stats.sent+=delivery.delivered
        stats.failed+=delivery.failed
      }
    } catch { stats.failed++ }
  }
  return stats
}
