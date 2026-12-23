const assert=require('node:assert/strict')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// The staging worker launches this observer separately from its real clock.
// The observer never invokes a cron route or changes the current week.
async function contest({db,leagueId,owners,ids,login,sport,room}){
  const sessions=await Promise.all(owners.map(login))
  const path='/api/leagues/'+leagueId+'/draft/auction/bid'
  const bid=(client,amount)=>client.request(path,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({amount,contractYears:3})})
  // Leave manager 1 free for the final (higher) bid.
  const results=await Promise.all(sessions.slice(2).map(client=>bid(client,10)))
  const accepted=results.map(r=>r.status)
  console.log('CAP_MULTI',sport,'bid responses',accepted.join(','))
  assert.equal(results.filter(r=>r.ok).length,1,'exactly one winning equal bid')
  const idx=2+results.findIndex(r=>r.ok)
  for(const r of results)if(!r.ok){
    assert.ok([400,409].includes(r.status))
    assert.ok((await r.json()).error)
  }
  const state=async()=> (await db.draftSession.findUniqueOrThrow({where:{id:room.id}})).auctionState
  const first=await state()
  assert.equal(first.currentBidderRosterId,ids[idx])
  assert.equal(first.currentBid,10)
  const final=await bid(sessions[1],15)
  assert.ok(final.ok,'outbid HTTP '+final.status)
  const last=await state()
  assert.equal(last.currentBidderRosterId,ids[1])
  assert.equal(last.currentBid,15)
  assert.equal(last.currentBidYears,3)
  assert.equal(await db.playerContract.count({where:{leagueId}}),0)
  console.log('CAP_MULTI',sport,'PASS')
}

async function observe(db,rows){
  assert.equal(rows.length,7)
  const boundary=(Math.floor(Date.now()/3600000)+1)*3600000
  console.log('CAP_WEEK waiting',new Date(boundary).toISOString())
  const pending=new Set(rows)
  while(pending.size&&Date.now()<boundary+180000){
    for(const row of pending){
      const season=await db.redraftSeason.findUniqueOrThrow({where:{id:row.seasonId}})
      if(season.currentWeek===1)continue
      assert.ok(Date.now()>=boundary,'advanced before clock')
      assert.equal(season.currentWeek,2)
      assert.equal(await db.playerContract.count({where:{leagueId:row.leagueId,status:'active'}}),6)
      assert.equal(await db.redraftMatchup.count({where:{seasonId:row.seasonId,week:2}}),3)
      console.log('CAP_WEEK',row.sport,'PASS',new Date().toISOString())
      pending.delete(row)
    }
    if(pending.size)await delay(Date.now()<boundary-30000?20000:2000)
  }
  assert.equal(pending.size,0,'did not advance '+Array.from(pending,r=>r.sport).join(','))
}
async function feed(db,sport,leagueId){
  // Use a completed slate in the service's 200-day lookback. Baseball is
  // catching up from week one because its opener is outside that window.
  const dates={MLB:'07-10',SOCCER:'08-15',NHL:'09-30',NCAAB:'11-02',NBA:'10-21',NFL:'09-13',NCAAF:'09-06'}
  // Preserve any existing games, including the staging NFL schedule.
  const existing=await db.sportsGame.count({where:{sport,season:2026}})
  if(existing)console.log('CAP_WEEK existing games',sport,existing)
  await db.sportsGame.create({data:{sport,externalId:leagueId,source:'cap-week-qa',
    homeTeam:'QA Home',awayTeam:'QA Away',season:2026,seasonType:'regular',week:sport==='MLB'?16:1,
    startTime:new Date('2026-'+dates[sport]+'T17:00:00Z'),status:'final',homeScore:3,awayScore:1,
    expiresAt:new Date(Date.now()+86400000)}})
}
module.exports={contest,observe,feed}
