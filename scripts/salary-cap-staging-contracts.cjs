// End-of-contract fixtures in the guarded salary-cap rehearsal database.
const assert=require('node:assert/strict')
const {privatePage}=require('./salary-cap-staging-ui.cjs')
module.exports=async function contracts({browser,leagueId,owners,ids,sport,db,login}){
  // Simulate final-year terms on the players the draft actually awarded.
  await db.salaryCapLeagueConfig.update({where:{leagueId},data:{
    offseasonPhase:'tag',franchiseTagEnabled:true,rookieOptionEnabled:true,
    extensionsEnabled:true,restrictedFreeAgencyEnabled:true,tenderCompensationRound:0,
  }})
  for(const yearSigned of [2031,2032]) await db.playerContract.updateMany({
    where:{leagueId,yearSigned},data:{yearsTotal:2033-yearSigned}
  })
  const visit=async(page,tab)=>{
    await page.goto('https://salary-cap-web.railway.internal/league/'+leagueId+'?tab=cap_'+tab,{waitUntil:'domcontentloaded'})
    await page.locator('[data-cap-subview]').waitFor({timeout:18000})
  }
  const act=async(page,path,button,method='POST')=>{
    const [r]=await Promise.all([
      page.waitForResponse(r=>r.url().includes('/salary-cap/'+path)&&r.request().method()===method),
      button.click()
    ])
    const json=await r.json()
    assert.ok(r.ok()&&!json.error,path+' '+r.status()+' '+json.error)
    return json
  }
  const btn=(page,name)=>page.getByRole('button',{name,exact:typeof name==='string'})
  for(const mobile of [false,true]){
    const pages=[]
    const open=async i=>{
      const p=await privatePage(browser,login,owners[i],mobile)
      pages.push(p)
      return p
    }
    let step='adjustment'
    const label=sport+' '+(mobile?'phone':'desktop')
    try{
      const commissioner=await open(0)
      await visit(commissioner,'dashboard')
      const changes=commissioner.getByTestId('cap-adjustments')
      for(const mode of ['charge','credit']){
        const selects=changes.locator('form select')
        await selects.nth(0).selectOption(ids[0])
        await selects.nth(1).selectOption(mode)
        await selects.nth(2).selectOption({index:1})
        await changes.locator('form input[type=number]').fill('2')
        await changes.locator('form input[type=text]').fill('QA cap '+mode)
        await act(commissioner,'adjustment',btn(changes,'Save adjustment'))
        await act(commissioner,'adjustment',btn(changes,/^Undo /),'DELETE')
        await btn(changes,/^Undo /).waitFor({state:'hidden'})
      }
      console.log('CAP_LIFE',label,'adjustments PASS')
      step='contracts'
      const i=Number(mobile)
      const manager=mobile?await open(1):commissioner
      await visit(manager,'contracts')
      const contracts=manager.locator('[data-cap-subview=contracts]')
      const filter=contracts.getByPlaceholder('Player, position or team')
      await filter.fill('Test')
      await filter.fill('')
      const team=contracts.locator('select').filter({has:manager.locator('option[value=""]',{hasText:'All teams'})})
      await team.selectOption('')
      step='my team'
      await team.selectOption(ids[i])
      await btn(contracts,'Expiring only').click()
      await btn(contracts,'Expiring only').click()
      step='option'
      await act(manager,'rookie-option',btn(contracts,/^Keep for /))
      step='extension'
      const veteran=await db.playerContract.findFirstOrThrow({where:{leagueId,rosterId:ids[i],yearSigned:2031}})
      await contracts.getByLabel('Player to extend').selectOption(veteran.id)
      await contracts.getByLabel('Added seasons').selectOption({index:0})
      await act(manager,'extension',btn(contracts,'Confirm extension'))
      await btn(contracts,'Confirm extension').waitFor({state:'hidden'})
      assert.equal((await db.playerContract.findUniqueOrThrow({where:{id:veteran.id}})).status,'expired')
      const renewed=await db.playerContract.findFirstOrThrow({where:{
        leagueId,rosterId:ids[i],playerId:veteran.playerId,status:'active',source:'extension'
      }})
      assert.equal(renewed.source,'extension')
      assert.ok(renewed.yearSigned+renewed.yearsTotal-1>2032)
      step='tag'
      const last=await db.playerContract.findFirstOrThrow({where:{leagueId,rosterId:ids[i],yearSigned:2032,yearsTotal:1,optionExercisedAt:null}})
      await contracts.getByLabel('Expiring player').selectOption(last.id)
      await act(manager,'franchise-tag',btn(contracts,'Preview franchise tag'),'GET')
      await act(manager,'franchise-tag',btn(contracts,'Confirm franchise tag'))
      console.log('CAP_LIFE',label,'option extension tag PASS')
      step='tender'
      const home=await open(2+i)
      const away=await open(4+i)
      const rfa=p=>p.getByTestId('cap-rfa')
      await visit(home,'contracts')
      await act(home,'tender',btn(rfa(home),/^Tender at /))
      await act(home,'tender',btn(rfa(home),'Withdraw tender'))
      await btn(rfa(home),'Withdraw tender').waitFor({state:'hidden'})
      await act(home,'tender',btn(rfa(home),/^Tender at /))
      const offer=async()=>{
        await visit(away,'contracts')
        await btn(rfa(away),/^Make an offer/).first().click()
        await btn(rfa(away),'Cancel').click()
        await btn(rfa(away),/^Make an offer/).first().click()
        await rfa(away).locator('form select').selectOption({index:1})
        await act(away,'tender',btn(rfa(away),'Send offer'))
      }
      step='offer'
      await offer()
      await visit(commissioner,'contracts')
      await act(commissioner,'tender',btn(rfa(commissioner),/^Cancel as commissioner/))
      await offer()
      step='match'
      await visit(home,'contracts')
      await btn(rfa(home),'Let player go').click()
      await btn(rfa(home),'Keep deciding').click()
      if(mobile){
        await btn(rfa(home),'Let player go').click()
        await act(home,'tender',btn(rfa(home),/^Yes, let /))
      }else await act(home,'tender',btn(rfa(home),/^Match /))
      console.log('CAP_LIFE',label,'tenders PASS')
    }catch(e){
      process.exitCode=1
      console.log('CAP_LIFE',label,'FAIL',step,e.message.split('\n').slice(0,4).join(' ').slice(0,175))
    }finally{
      for(const p of pages)await p.context().close()
    }
  }
}
