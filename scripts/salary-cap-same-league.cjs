// Private staging only. All lifecycle operations below follow the ID returned
// by the wizard. Never insert a substitute league, season, draft or roster.
const assert=require('node:assert/strict')
const { getSalaryCapConfig }=require('../lib/salary-cap/SalaryCapLeagueConfig')
const { getOrCreateLedger }=require('../lib/salary-cap/CapCalculationService')
const auction=require('../lib/live-draft-engine/auction/AuctionEngine')
const { submitPick }=require('../lib/live-draft-engine/PickSubmissionService')
const { openDynastyRookieDraftsOnCalendar }=require('../lib/redraft/offseason/openRookieDraftsOnCalendar')
const { startScheduledDynastyDrafts }=require('../lib/draft/startScheduledRedraftDrafts')
const { resolveDraftPoolCacheContext }=require('../lib/draft-room/ensureDraftPoolReady')
const { buildSalaryCapContextForChimmy }=require('../lib/salary-cap/ai/salaryCapContextForChimmy')

module.exports=async function chain({league,db,managers,login,play,bid,rookieVisit}){
  const {id:leagueId,sport,season:year}=league
  const log=(...args)=>console.log('CAP_CHAIN',sport,leagueId,...args)
  const pos={NFL:'QB',NCAAF:'QB',NHL:'C',NBA:'PG',NCAAB:'PG',SOCCER:'FWD',MLB:'OF'}[sport]
  const ok=x=>assert.ok(x?.success||x?.ok, x?.error||x?.reason||'action failed')
  const findRoom=id=>db.draftSession.findUniqueOrThrow({where:{id},include:{picks:true}})
  const clients=await Promise.all(managers.map(login))
  const post=async(i,path,body)=>{
    const r=await clients[i].request(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
    const data=await r.json().catch(()=>null)
    assert.ok(r.ok&&data&&!data.error,path.split('/').pop()+' '+r.status+' '+String(data?.error||data?.code||''))
    return data
  }
  const size=managers.length
  assert.equal(league.leagueSize,size)
  assert.equal(league.userId,managers[0])
  const room=await db.draftSession.findFirstOrThrow({where:{leagueId}})
  log('created',year,room.id,room.draftType,room.rounds,room.auctionBudgetPerTeam,league.playoffTeams,league.playoffStartWeek)
  assert.equal(room.status,'pre_draft')
  assert.equal(room.draftType,'auction')
  assert.equal(room.auctionBudgetPerTeam,270)
  for(let i=1;i<size;i++)await post(i,'/api/leagues/join',{code:league.settings.inviteCode})
  const teams=await db.roster.findMany({where:{leagueId}})
  assert.equal(teams.length,size)
  const ids=managers.map(user=>teams.find(t=>t.platformUserId===user)?.id)
  assert.ok(ids.every(Boolean),'join did not populate all teams')
  const base='/api/leagues/'+leagueId
  const draft=base+'/draft/'
  const method=sport==='NBA'?'auction':sport==='NFL'?'linear':'snake'
  // Commissioner settings are saved through the same route as the rules editor.
  const res=await clients[0].request(base+'/salary-cap/config',{method:'PATCH',headers:{'content-type':'application/json'},
    body:JSON.stringify({capGrowthPercent:5,weightedLotteryEnabled:true,futureDraftType:method})})
  const result=await res.json()
  assert.ok(res.ok&&!result.error,'rules '+res.status+' '+result.error)
  const config=await getSalaryCapConfig(leagueId)
  assert.equal(config.capStartYear,year)
  assert.equal(config.futureDraftType,method)
  const checkLedger=async(capYear,baseCap)=>{
    const cfg=await getSalaryCapConfig(leagueId)
    assert.equal(cfg.season,capYear)
    const book=await db.playerContract.findMany({where:{leagueId,status:'active'}})
    for(const id of ids){
      const roster=book.filter(c=>c.rosterId===id&&c.yearSigned<=capYear&&c.yearSigned+c.yearsTotal>capYear)
      const charged=roster.reduce((a,c)=>a+c.salary,0)
      const ledger=await getOrCreateLedger(cfg,id,capYear)
      assert.equal(ledger.totalCapHit,charged,'payroll mismatch')
      assert.equal(ledger.capSpace,baseCap+ledger.rolloverUsed-charged-ledger.deadMoneyHit,'cap mismatch')
      assert.ok(ledger.capSpace>=0)
    }
    log('ledger',capYear,baseCap,book.length)
  }
  log('joined',ids.length,method)
  const pool=await resolveDraftPoolCacheContext(leagueId)
  const veterans=Array.from({length:room.rounds*size+20},(_,n)=>({
    playerId:'test-'+leagueId+'-vet-'+n,name:'Veteran '+n,position:pos,team:'FA',isRookie:false,adp:n+1
  }))
  const cache={leagueId,cacheKey:pool.standardCacheKey,sourceFingerprint:pool.rosterFp,
    entryCount:veterans.length,sport,poolType:'pro',expiresAt:new Date(Date.now()+3600000),
    payload:{entries:veterans,sport,count:veterans.length}}
  await db.draftPoolCache.upsert({where:{cacheKey:cache.cacheKey},create:cache,update:cache})
  await post(0,draft+'controls',{action:'start'})
  const opened=await findRoom(room.id)
  assert.equal(opened.status,'in_progress')
  for(const id of ids)assert.equal(opened.auctionBudgets[id],270)
  const unlocked=async fn=>{
    for(let n=0;;n++){
      const result=await fn()
      if(n>=5||!result.error?.startsWith('Auction busy;'))return result
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }
  const settle=async (id,playerId)=>{
    const result=await unlocked(()=>auction.resolveAuctionWin(leagueId))
    if(!result.sold&&result.error==='No player on the block'){
      // A scheduled draft tick may have sealed the exact lot before this worker.
      const picks=(await findRoom(id)).picks.filter(p=>p.playerId===playerId)
      assert.equal(picks.length,1,'scheduled award')
      return {sold:true,winnerRosterId:picks[0].rosterId}
    }
    return result
  }
  const expire=id=>db.draftSession.update({where:{id},data:{timerEndAt:new Date(0)}})
  const order=opened.slotOrder.map(s=>s.rosterId)
  const total=size*opened.rounds
  for(let n=0;n<total;n++){
    const vet={playerId:veterans[n].playerId,playerName:veterans[n].name,position:pos,team:'FA'}
    const current=await db.draftSession.findUniqueOrThrow({where:{id:room.id},select:{auctionState:true}})
    const nominator=order[current.auctionState.nominationOrderIndex%size]
    const winner=order[(n+1)%size]
    const amount=n<size?12+n:3
    if(bid&&winner===ids[0]&&n<size){
      await post(ids.indexOf(nominator),draft+'auction/nominate',vet)
      await bid({leagueId,room:room.id,auction:true,bidder:winner})
    }else if(n===0){
      await post(ids.indexOf(nominator),draft+'auction/nominate',vet)
      await post(ids.indexOf(winner),draft+'auction/bid',{amount,contractYears:3})
    }else{
      ok(await unlocked(()=>auction.nominatePlayer(leagueId,vet,nominator)))
      ok(await unlocked(()=>auction.placeBid(leagueId,winner,amount,3)))
    }
    await expire(room.id)
    const award=await settle(room.id,vet.playerId)
    assert.ok(award.sold,award.error||'unsold lot '+n)
    assert.equal(award.winnerRosterId,winner)
    if((n+1)%(size*5)===0)log('sales',n+1,total)
  }
  const sold=await findRoom(room.id)
  assert.equal(sold.status,'completed')
  assert.equal(sold.picks.length,total)
  const vets=await db.playerContract.findMany({where:{leagueId,yearSigned:year}})
  assert.equal(vets.length,total)
  for(const id of ids){
    const signed=vets.filter(c=>c.rosterId===id)
    assert.equal(signed.length,opened.rounds)
    assert.ok(signed.every(c=>c.yearsTotal===3&&c.salary>0))
    assert.equal(sold.auctionBudgets[id],270-signed.reduce((a,c)=>a+c.salary,0))
  }
  log('auction',sold.id,total)
  await checkLedger(year,300)
  const first=await db.redraftSeason.findFirstOrThrow({where:{leagueId,season:year}})
  await play(db,leagueId,first.id,managers,pos,false,{year,roster:opened.rounds})
  const next=await db.redraftSeason.findFirstOrThrow({where:{leagueId,season:year+1}})
  assert.equal(next?.season,year+1)
  log('offseason',first.id,next.id)
  const incoming=await db.redraftRoster.findMany({where:{leagueId,seasonId:next.id}})
  assert.equal(incoming.length,size)
  const carried=await db.redraftRosterPlayer.findMany({where:{rosterId:{in:incoming.map(r=>r.id)},droppedAt:null}})
  assert.equal(carried.length,total,'players carried')
  for(const r of incoming){
    const expected=vets.filter(v=>v.rosterId===ids[managers.indexOf(r.ownerId)]).map(v=>v.playerId).sort()
    assert.deepEqual(carried.filter(p=>p.rosterId===r.id).map(p=>p.playerId).sort(),expected)
  }
  const tick=()=>openDynastyRookieDraftsOnCalendar({
    now:new Date(next.season+'-10-01'),limit:10,actorUserId:managers[0],nativePlatforms:require('../lib/dashboard/platform-label').NATIVE_PLATFORM_VALUES,
    resolveWeek:async()=>({ok:true,phase:'preseason'})
  })
  const outcome=await tick()
  await tick()
  const settings=await db.leagueSettings.findUniqueOrThrow({where:{leagueId}})
  const upcoming=await db.draftSession.findMany({where:{leagueId,draftModeLabel:'rookie'}})
  assert.equal(upcoming.length,1,'calendar '+JSON.stringify(outcome).slice(-140))
  const rookie=upcoming[0]
  assert.equal(rookie.draftType,method)
  assert.equal(rookie.status,'pre_draft')
  assert.ok(settings.draftDateUtc)
  const {getDraftOrderModeAndLotteryConfig}=require('../lib/draft-lottery/lotteryConfigStorage')
  const lottery=(await getDraftOrderModeAndLotteryConfig(leagueId)).lotteryLastResult
  assert.equal(lottery?.slotOrder?.length,size,'lottery not recorded')
  const entries=Array.from({length:Math.max(40,rookie.rounds*size+4)},(_,i)=>({
    playerId:'test-'+leagueId+'-rookie-'+i,name:'Rookie '+i,position:pos,team:'FA',isRookie:true,adp:i+1,
  }))
  if(sport==='NFL'){
    const current=await db.league.findUniqueOrThrow({where:{id:leagueId}})
    await db.league.update({where:{id:leagueId},data:{settings:{...current.settings,isTestLeague:true,
      simulatedNflRookieClass:entries.map(p=>({...p,id:p.playerId,year:next.season,yearsExp:0}))}}})
  }
  const {rosterFp,standardCacheKey}=await require('../lib/draft-room/ensureDraftPoolReady').resolveDraftPoolCacheContext(leagueId)
  await db.draftPoolCache.deleteMany({where:{leagueId}})
  await db.draftPoolCache.create({data:{leagueId,cacheKey:standardCacheKey,sourceFingerprint:rosterFp,
    entryCount:entries.length,sport,poolType:'pro',expiresAt:new Date(Date.now()+3600000),payload:{entries,sport,count:entries.length}}})
  const start=await startScheduledDynastyDrafts(settings.draftDateUtc)
  const live=await findRoom(rookie.id)
  assert.equal(live.status,'in_progress','start '+JSON.stringify(start).slice(0,120))
  assert.deepEqual(live.slotOrder.map(s=>s.rosterId),lottery.slotOrder.map(s=>s.rosterId))
  log('rookie',live.id,method,live.rounds)
  if(rookieVisit){
    const actions=await require('./salary-cap-staging-actions.cjs')({leagueId,owners:managers,ids,sport,position:pos,login})
    await rookieVisit({leagueId,room:live.id,auction:method==='auction',rookie:true,
      live:process.env.CAP_QA_LIVE==='1'?()=>actions.live(315):null})
  }
  for(let n=0;n<live.rounds*size;n++){
    const slot=method==='auction'?(await findRoom(live.id)).auctionState.nominationOrderIndex:
      method==='snake'&&Math.floor(n/size)%2?size-1-n%size:n%size
    const rosterId=live.slotOrder[slot].rosterId
    const player={playerId:entries[n].playerId,playerName:entries[n].name,position:pos,team:'FA'}
    if(method==='auction'){
      ok(await unlocked(()=>auction.nominatePlayer(leagueId,player,rosterId)))
      await expire(live.id)
      const sale=await settle(live.id,player.playerId)
      assert.ok(sale.sold,sale.error)
    }else{
      ok(await submitPick({leagueId,...player,rosterId,source:'user',madeByUserId:managers[ids.indexOf(rosterId)],expectedOverall:n+1}))
    }
  }
  const done=await findRoom(live.id)
  assert.equal(done.status,'completed')
  assert.equal(done.picks.length,size*live.rounds)
  const contracts=await db.playerContract.findMany({where:{leagueId}})
  assert.equal(contracts.length,vets.length+done.picks.length)
  for(const pick of done.picks){
    const c=contracts.find(c=>c.playerId===pick.playerId)
    assert.ok(c&&c.yearSigned===next.season&&c.rosterId===pick.rosterId&&c.salary>0&&c.yearsTotal>0,'rookie contract '+pick.overall)
  }
  for(const v of vets){
    const c=contracts.find(c=>c.id===v.id)
    assert.ok(c&&c.rosterId===v.rosterId&&c.salary===v.salary&&c.status==='active','lost veteran')
  }
  await checkLedger(next.season,315)
  const context=await buildSalaryCapContextForChimmy(leagueId,managers[0],'What contracts are on my roster?')
  assert.ok(context.includes('League cap year: '+next.season),'Chimmy cap year')
  for(const session of [room,live]){
    const event=await db.domainEvent.findUnique({where:{idempotencyKey:'draft.completed:'+session.id}})
    assert.equal(event?.leagueId,leagueId,'OS missing draft event')
  }
  log('OS',room.id,live.id)
  await play(db,leagueId,next.id,managers,pos,false,{year,roster:opened.rounds+live.rounds})
  const titles=await db.leagueChampionship.findMany({where:{leagueId}})
  assert.deepEqual(titles.map(t=>t.season).sort(),[year,year+1])
  assert.equal(await db.league.count(),1)
  log('PASS',year,year+1,total,done.picks.length,titles.length)
}
