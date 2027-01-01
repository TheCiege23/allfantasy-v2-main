import 'server-only'
import {prisma} from '@/lib/prisma'
import {dispatchNotification} from '@/lib/notifications/NotificationDispatcher'
import {loadSleeperBoard} from './loadSleeperBoard'
import {readyForReminder, shareState} from './sleeperShare'

// The regular sweep skips completed leagues. Check just the due receipts separately
// so reminders cannot crowd out leagues still playing for the title.
export async function runSleeperShareNotices(deadline:number) {
  const failures:{leagueId:string;error:string}[]=[]
  let sent=0
  const due=await prisma.$queryRaw<{id:string;userId:string;season:number;settings:unknown}[]>`
    SELECT id,"userId",season,settings FROM leagues WHERE platform='sleeper'
      AND settings #>> '{rookie_draft_order,live,lastRoundNotice,phase}'='final'
      AND settings #>> '{rookie_draft_order,live,lastRoundNotice,season}'=season::text
      AND settings #>> '{rookie_draft_order,live,finalOrder,basedOnSeason}'=season::text
      AND COALESCE(settings #>> '{rookie_draft_order,live,enabled}','true')<>'false'
      AND COALESCE(settings #>> '{rookie_draft_order,live,roundNotices,notify}','true')<>'false'
      AND (settings #>> '{sleeperRookieShare,season}' IS DISTINCT FROM season::text OR
        (settings #>> '{sleeperRookieShare,sharedAt}' IS NULL AND
         COALESCE(settings #>> '{sleeperRookieShare,lastSent}','') <= ${new Date(Date.now()-86400000).toISOString()}))
    ORDER BY md5(id || date_trunc('hour',CURRENT_TIMESTAMP)::text) LIMIT 20`
  for(const row of due) {
    if(Date.now()>=deadline) break
    const {id,season,userId}=row
    try {
      if(!readyForReminder(row.settings,season,Date.now())) continue
      const board=await loadSleeperBoard(id,userId,true)
      if(board.season!==season || !board.share || board.share.shared || !board.share.reminders) continue
      const prior=shareState(row.settings,season).lastSent
      const profile=await prisma.userProfile.findUnique({where:{userId},select:{preferredLanguage:true}})
      const es=profile?.preferredLanguage==='es'
      const next={season,lastSent:new Date().toISOString()}
      const title=es ? (prior?'Pendiente de compartir en Sleeper':'Orden listo para Sleeper') :
        (prior?'Reminder to share the rookie order':'Rookie order ready for Sleeper')
      // Recheck receipt and commissioner preferences after the provider request.
      const current=await prisma.league.findUnique({where:{id},select:{settings:true,userId:true,season:true}})
      if(!current || current.userId!==userId || current.season!==season || !readyForReminder(current.settings,season,Date.now())) continue
      const delivery=await dispatchNotification({
        userIds:[userId],leagueId:id,category:'commissioner_alerts',type:'rookie_order_sleeper_share',
        title, body:board.leagueName+' · '+(season+1)+' — '+(es
          ? 'Copia el anuncio o la imagen y marca el orden como compartido después de publicarlo.'
          : 'Copy the announcement or image. After posting in Sleeper, mark it shared to stop reminders.'),
        actionHref:'/league/'+encodeURIComponent(id)+'/rookie-share',actionLabel:es?'Ver anuncio':'Review announcement',
        severity:'low',skipChannels:{email:true,sms:true,push:true},
        dedupePrefix:'rookie-sleeper-share:'+id+':'+season+':'+(prior??'ready'),
        meta:{season,reminder:!!prior},
      })
      if(delivery.failed) throw new Error('Could not deliver Sleeper sharing notice')
      // Never undo an acknowledgment that arrived during delivery.
      await prisma.$executeRaw`
        UPDATE leagues SET settings=jsonb_set(settings,'{sleeperRookieShare}',${JSON.stringify(next)}::jsonb)
        WHERE id=${id} AND season=${season}
          AND (settings #>> '{sleeperRookieShare,season}' IS DISTINCT FROM season::text
               OR (settings #>> '{sleeperRookieShare,sharedAt}' IS NULL AND
                   settings #>> '{sleeperRookieShare,lastSent}' IS NOT DISTINCT FROM ${prior??null}::text))`
      if(delivery.delivered) sent++
    } catch(e) {
      const message=e instanceof Error?e.message:'Sharing check failed'
      if(!message.startsWith('Waiting') && !message.startsWith('This league uses')) failures.push({leagueId:id,error:message})
    }
  }
  return {sent,failures}
}
