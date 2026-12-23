// Private staging only. Called after the parent validates the isolated database.
const assert=require('node:assert/strict')
const origin='https://salary-cap-web.railway.internal'
async function rules(page,db,leagueId) {
  await page.goto(origin+'/league/'+leagueId+'?tab=cap_rules',{waitUntil:'domcontentloaded'})
  const edit=page.getByRole('button',{name:'Edit rules',exact:true})
  await edit.click({timeout:18000})
  const form=page.locator('section[aria-labelledby="salary-cap-edit-rules"]')
  const set=(key,value)=>form.locator('#sc-rule-'+key).fill(String(value))
  await set('startupCap',321)
  await form.getByRole('button',{name:'Cancel'}).click()
  await edit.click()
  assert.equal(await form.locator('#sc-rule-startupCap').inputValue(),'300')
  const switches=form.getByRole('switch')
  assert.equal(await switches.count(),9)
  for(const sw of await switches.all()){
    const before=await sw.getAttribute('aria-checked')
    await sw.click()
    assert.notEqual(await sw.getAttribute('aria-checked'),before)
    if(before==='true') await sw.click()
  }
  await form.locator('summary').click()
  const changes={startupCap:310,retentionAllowance:7,capGrowthPercent:6,minimumSalary:2,
    contractMinYears:1,contractMaxYears:5,rookieContractYears:3,auctionHoldback:40,
    deadMoneyPercentPerYear:15,rolloverMax:12,capFloorAmount:20,bidDiscountPercentPerYear:1,
    practiceSquadCapPercent:50,deadMoneyCurrentPercent:25,practiceSquadDeadPercent:20,
    tenderRaisePercent:10,tenderCompensationRound:1,tenderMatchDays:3}
  assert.equal(await form.locator('input[type=number]').count(),Object.keys(changes).length)
  for(const [key,value] of Object.entries(changes)) await set(key,value)
  const day=new Date(Date.now()+14*86400000).toISOString().slice(0,10)
  await set('retentionEndsOn',day)
  await set('tagWindowEndsOn',day)
  await form.getByRole('button',{name:'Remove'}).click()
  await set('tagWindowEndsOn',day)
  await set('extensionDeadlineOn',day)
  for(const mode of ['auction','snake','linear']) await form.locator('select').selectOption(mode)
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/salary-cap/config')&&r.request().method()==='PATCH'),
    form.getByRole('button',{name:/^Save /}).click()
  ])
  if(!response.ok()) throw Error('rule save '+response.status()+' '+(await response.json()).error)
  const found=await db.salaryCapLeagueConfig.findUniqueOrThrow({where:{leagueId}})
  assert.equal(found.futureDraftType,'linear')
  for (const key of ['deadMoneyEnabled','rolloverEnabled','capFloorEnabled','extensionsEnabled',
    'franchiseTagEnabled','weightedLotteryEnabled','rookieOptionEnabled','restrictedFreeAgencyEnabled',
    'holdbackUntilDraftsFinish']) assert.equal(found[key],true,key)
  assert.ok(found.retentionDeadline && found.extensionWindowEndsAt && found.offseasonPhaseEndsAt)
  for(const [key,value] of Object.entries(changes)) assert.equal(Number(found[key]),value,key)
  await page.reload({waitUntil:'domcontentloaded'})
  await edit.click({timeout:18000})
  assert.equal(await form.locator('#sc-rule-retentionEndsOn').inputValue(),day)
  assert.equal(await form.locator('#sc-rule-capGrowthPercent').inputValue(),'6')
  await form.getByRole('button',{name:'Cancel'}).click()
}
async function bridge(ctx,cookies,host){
    await ctx.addCookies(
      [...cookies].map(([name, value]) => ({ name, value, url: origin, secure: true, httpOnly: true })),
    )
    // The web service has private HTTP only. Keep secure browser cookies on the same hostname.
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      try {
        const headers = await route.request().allHeaders()
        const response = await route.fetch({
          url: host + url.pathname + url.search,
          headers: { ...headers, cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; ') },
          maxRedirects: 0,
        })
        const out = response.headers()
        if (out.location) out.location = out.location.replace(host, origin)
        await route.fulfill({ response, headers: out })
      } catch {
        await route.abort().catch(() => {})
      }
    })
}
module.exports=async function creation({browser,uid,login,db,sport,mobile,continueLeague}){
  const {cookies,host}=await login(uid)
  const ctx=await browser.newContext({serviceWorkers:'block',isMobile:mobile,hasTouch:mobile,
    viewport:mobile?{width:390,height:844}:{width:1440,height:900}})
  const label=sport+' '+(mobile?'phone':'desktop')
  const name='QA Cap '+sport+' '+require('node:crypto').randomUUID().slice(0,8)
  let step='initial',page
  const errors=[]
  try {
    await bridge(ctx,cookies,host)
    page=await ctx.newPage()
    page.setDefaultTimeout(10000)
    page.setDefaultNavigationTimeout(35000)
    page.on('pageerror',e=>errors.push(e.name))
    const id=k=>page.getByTestId(k).filter({visible:true}).first()
    const click=async k=>{step=k;await id(k).click()}
    const fill=async(k,x)=>{step=k;await id(k).fill(x)}
    await page.goto(origin+'/create-league',{waitUntil:'domcontentloaded',timeout:40000})
    await click('quick-create-new')
    await click('quick-create-sport-'+sport)
    await click('quick-create-more')
    await click('quick-create-format-salary_cap')
    await fill('g30-league-name',name)
    await click('g30-team-count-decrease')
    await click('g30-team-count-increase')
    await fill('g30-team-count',continueLeague?'6':'8')
    await click('g30-privacy-public')
    await click('g30-privacy-private')
    await click('g30-next')
    await id('g30-draft-step').waitFor()
    const fieldset=page.locator('fieldset').filter({has:page.locator('legend',{hasText:'Salary cap rules'})}).last()
    assert.equal(await id('g31-draft-type-auction').getAttribute('aria-pressed'),'true')
    if(await id('g30-te-premium-toggle').isVisible()){
      const toggle=id('g30-te-premium-toggle')
      const before=await toggle.isChecked()
      await toggle.check()
      for (const preset of await page.locator('button[data-testid^=g30-te-premium-option-]').all()) await preset.click()
      await click('g30-te-premium-custom')
      await fill('g30-te-premium-custom-input','0.5')
      if(!before) await toggle.uncheck()
    }
    await fieldset.getByLabel(/Reserve for after/).waitFor()
    for(const tile of await page.locator('button[data-testid^="g31-draft-type-"]:visible').all()){
      if(await tile.isEnabled()) await tile.click()
    }
    await click('g31-draft-type-auction')
    await fieldset.getByLabel(/Team salary cap/).fill('300')
    await fieldset.getByLabel(/Reserve for after/).fill('30')
    await fieldset.getByRole('checkbox',{name:/Allow franchise tags/}).check()
    const scoring=id('g30-scoring-preset')
    if(await scoring.isVisible()){
      const value=await scoring.inputValue()
      for(const option of await scoring.locator('option').all()) await scoring.selectOption(await option.getAttribute('value'))
      await scoring.selectOption(value)
    }
    await click('g30-draft-schedule-now')
    await fill('g30-draft-date',new Date(Date.now()+30*86400000).toISOString().slice(0,10))
    await fill('g30-draft-time','19:00')
    await id('g30-timezone').selectOption('America/New_York')
    await click('g30-draft-schedule-later')
    await click('g30-back')
    await click('g30-next')
    await click('g30-next')
    for(const key of ['sport','format','teams','draft']){
      await click('g30-review-edit-'+key)
      await click('g30-step-review')
    }
    page.on('response',async r=>{
      if(r.request().method()==='POST' && r.url().endsWith('/api/leagues') && !r.ok())
        console.log('CAP_UI',label,'create error',r.status(),String((await r.json().catch(()=>({}))).error).slice(0,85))
    })
    await click('g30-create-league-submit')
    await page.waitForURL(/\/league\/[^/?]+/, {timeout:30000,waitUntil:'commit'})
    const leagueId=new URL(page.url()).pathname.split('/')[2]
    const league=await db.league.findUniqueOrThrow({where:{id:leagueId}})
    assert.ok(league.isDynasty && league.leagueType==='salary_cap' && league.sport===sport && league.userId===uid)
    const config=await db.salaryCapLeagueConfig.findUniqueOrThrow({where:{leagueId}})
    assert.equal(config.startupDraftType,'auction')
    assert.equal(config.startupCap,300)
    assert.equal(config.auctionHoldback,30)
    assert.equal(config.franchiseTagEnabled,true)
    console.log('CAP_UI',label,'created')
    if(continueLeague){
      assert.deepEqual(errors,[])
      step='same-league'
      await ctx.close()
      return await continueLeague(league)
    }
    step='commissioner'
    await rules(page,db,leagueId)
    assert.deepEqual(errors,[])
    console.log('CAP_UI',label,'PASS')
  }catch(e){
    if(continueLeague){
      console.log('CAP_CHAIN',sport,'FAIL',step,e.code,e.message.split('\n')[0].slice(0,130),e.actual?.toString()?.slice(0,36),e.stack?.split('\n').find(l=>l.includes('scripts/salary-cap-'))?.trim())
      throw e
    }
    const info=await page?.evaluate(()=>[location.pathname.replace(/\/[a-z0-9-]{20,}/gi,'/id'),
      Array.from(document.querySelectorAll('[role=alert]')).map(x=>x.innerText.slice(0,90)).slice(0,3),
      Array.from(document.querySelectorAll('button[data-testid],input[data-testid]')).filter(x=>x.offsetWidth).map(x=>x.dataset.testid).slice(-10)]).catch(()=>[])
    console.error('CAP_UI',label,'FAIL',step,e.message.split('\n')[0].slice(0,150),JSON.stringify(info).slice(0,440))
    process.exitCode=1
  }finally{
    await ctx.close()
    await db.league.deleteMany({where:{userId:uid,name}})
  }
}
module.exports.convert=async function convert({browser,db,uid,leagueId,login,sport,mobile}){
  const page=await module.exports.privatePage(browser,login,uid,mobile)
  const label=sport+' '+(mobile?'phone':'desktop')
  try {
    await page.goto(origin+'/league/'+leagueId+'?settingsPanel=roster',{waitUntil:'domcontentloaded'})
    const heading=page.getByText('Convert dynasty to salary cap',{exact:true})
    await heading.click({timeout:16000})
    const panel=page.locator('details').filter({has:heading}).last()
    await panel.getByLabel(/Team cap/).fill('300')
    const submit=async name=>{
      const [r]=await Promise.all([
        page.waitForResponse(r=>r.url().endsWith('/salary-cap/convert')&&r.request().method()==='POST'),
        panel.getByRole('button',{name}).click()
      ])
      if (!r.ok()) throw Error(name+' '+r.status()+' '+(await r.json()).error)
    }
    await submit('Preview rosters')
    const rows=panel.locator('fieldset')
    await rows.first().waitFor()
    assert.equal(await rows.count(),6)
    for(const group of await rows.all()){
      await group.getByLabel('salary',{exact:true}).fill('11')
      await group.getByLabel('years',{exact:true}).fill('2')
    }
    await submit('Apply contracts and convert league')
    const updated=await db.league.findUniqueOrThrow({where:{id:leagueId}})
    assert.ok(updated.isDynasty && updated.leagueType==='salary_cap')
    assert.equal(await db.playerContract.count({where:{leagueId,salary:11,yearsTotal:2}}),6)
    console.log('CAP_CONVERT',label,'PASS')
  }catch(e){
    console.log('CAP_CONVERT',label,'FAIL',new URL(page.url()).searchParams.get('view'),
      await page.locator('#af-lsh-panel').count(),await page.locator('summary').count(),
      e.message.split('\n').slice(0,4).join(' ').slice(0,125))
    process.exitCode=1
  }finally{await page.context().close()}
}
module.exports.privatePage=async function privatePage(browser,login,uid,mobile){
  const {cookies,host}=await login(uid)
  const ctx=await browser.newContext({serviceWorkers:'block',isMobile:mobile,hasTouch:mobile,
    viewport:mobile?{width:390,height:844}:{width:1440,height:900}})
  try{
    await bridge(ctx,cookies,host)
    const page=await ctx.newPage()
    page.setDefaultTimeout(10000)
    page.setDefaultNavigationTimeout(30000)
    return page
  }catch(error){await ctx.close();throw error}
}
