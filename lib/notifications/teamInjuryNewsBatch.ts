import { createHash } from 'node:crypto'
import { dispatchNotification, type DispatchNotificationParams } from './NotificationDispatcher'

/** Take one item's alert for a person right before it is sent, and give it back when the send fails. */
export type InjuryNewsClaim = { take(user: string): Promise<boolean>; release(user: string): Promise<void> }

/** Group only matching recipient/preference scopes; never expose another league's players. */
export function createTeamInjuryNewsBatch(budget?: { exhausted(): boolean }) {
 const items: Array<{requests: DispatchNotificationParams[]; complete: (users: Set<string>, failed: boolean) => Promise<void>; claim?: InjuryNewsClaim}> = []
 return {
  add(requests: DispatchNotificationParams[], complete: (users: Set<string>, failed: boolean) => Promise<void>, claim?: InjuryNewsClaim) { items.push({requests,complete,claim}) },
  async flush() {
   let repeatsSuppressed=0
   const outcomes=items.map(()=>({users:new Set<string>(),failed:false}))
   const groups=new Map<string,Array<{index:number; request:DispatchNotificationParams; user:string}>>()
   const headlineGroups=new Map<string,string>()
   const ranked=items.flatMap((item,index)=>item.requests.map(request=>({index,request}))).sort((a,b)=>
    (a.request.category==='injury_alerts'?0:a.request.category==='followed_players'?1:2)-
    (b.request.category==='injury_alerts'?0:b.request.category==='followed_players'?1:2))
   ranked.forEach(({index,request})=>request.userIds.forEach(user=>{
    const team=String(request.meta?.team ?? '').trim()
    if(!team){outcomes[index].failed=true;return}
    const headline=request.meta?.injuryHeadline
    /*
     * A lineup alert (lib/notifications/lineupImpactCopy.ts) is its own message, one per player per
     * person, sent as written. Any other row carrying the same headline for that person joins it and
     * is collapsed, so a manager who also follows the team is told once.
     */
    if(request.meta?.lineupImpact){
     const key=JSON.stringify([user,'lineup',request.meta?.sport,request.meta?.lineupPlayerKey??headline])
     if(headline)for(const d of ['instant','digest',null])headlineGroups.set(JSON.stringify([user,request.meta?.sport,team.toUpperCase(),headline,d]),key)
     const entries=groups.get(key)??[];entries.push({index,request,user});groups.set(key,entries)
     return
    }
    const storyKey=headline?JSON.stringify([user,request.meta?.sport,team.toUpperCase(),headline,(request.meta?.playerNews as {delivery?:string}|undefined)?.delivery??null]):undefined
    // Push-now and digest-only halves of the player-news gate never share one message.
    const delivery=JSON.stringify([(request.meta?.playerNews as {delivery?:string}|undefined)?.delivery??null,request.skipChannels??null])
    const key=(storyKey&&headlineGroups.get(storyKey))||JSON.stringify([user,request.category,request.leagueId??null,request.meta?.sport,team.toUpperCase(),delivery])
    if(storyKey)headlineGroups.set(storyKey,key)
    const entries=groups.get(key)??[];entries.push({index,request,user});groups.set(key,entries)
   }))
   for(const planned of groups.values()) {
    if(budget?.exhausted()){for(const entry of planned)outcomes[entry.index].failed=true;continue}
    // Anyone the injury sync told since this run looked is left out here. No claim = send as planned.
    const entries: typeof planned=[]
    for(const entry of planned){const claim=items[entry.index].claim;if(!claim||await claim.take(entry.user))entries.push(entry)}
    repeatsSuppressed+=planned.length-entries.length
    if(!entries.length)continue
    const fail=async()=>{for(const entry of entries){outcomes[entry.index].failed=true;await items[entry.index].claim?.release(entry.user)}}
    const first=entries[0]
    if(first.request.meta?.lineupImpact){
     repeatsSuppressed+=entries.length-1
     try {
      const result=await dispatchNotification({...first.request,userIds:[first.user]})
      if(result.failed)await fail()
      else for(const entry of entries)outcomes[entry.index].users.add(entry.user)
     } catch { await fail() }
     continue
    }
    const members=[...new Map(entries.map(e=>[e.request.meta?.injuryHeadline??e.request.dedupePrefix??e.request.body,e.request])).values()]
    repeatsSuppressed+=entries.length-members.length
    // One headline can be bell-only for a player they have and a push for one they follow. They asked for the second.
    const quiet=entries.every(e=>e.request.skipChannels?.push)
    const digest=createHash('sha256').update(JSON.stringify([first.request.category,first.request.leagueId,first.request.meta?.team,members.map(m=>m.dedupePrefix??m.body).sort()])).digest('hex')
    try {
     const result=await dispatchNotification({...first.request,userIds:[first.user],
      title:String(first.request.meta?.teamName??first.request.meta?.team)+': injury update',
      body:members.map(m=>m.body??m.title).join('\n'),
      dedupePrefix:'team-injury-news:'+digest,skipChannels:{...first.request.skipChannels,sms:true,push:quiet||undefined},
      meta:{...first.request.meta,playerName:undefined,playerCount:members.length,pushTag:'team-injury-news:'+digest,
       // The digest lists every player the batched message names.
       ...(first.request.meta?.playerNews?{playerNews:{...(first.request.meta.playerNews as object),playerName:members.map(m=>(m.meta?.playerNews as {playerName?:string}|undefined)?.playerName??m.title).join(', ')}}:{})},
     })
     if(result.failed)await fail()
     else for(const entry of entries)outcomes[entry.index].users.add(entry.user)
    } catch { await fail() }
   }
   for(let index=0;index<items.length;index++)await items[index].complete(outcomes[index].users,outcomes[index].failed)
   return repeatsSuppressed
  },
 }
}
