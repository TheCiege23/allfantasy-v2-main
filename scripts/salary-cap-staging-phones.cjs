// Run only as a one-shot private staging check. Never start from the scheduler.
const assert=require('node:assert/strict')
const {createHash,randomUUID}=require('node:crypto')
const fs=require('node:fs/promises')
const http=require('node:http')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const E=process.env
const panels=E.CAP_QA_PANELS
const key=E.BROWSERSTACK_ACCESS_KEY?.trim()
const username=E.BROWSERSTACK_USERNAME?.trim()
const authorization='Basic '+Buffer.from(username+':'+key).toString('base64')
const tunnel='qa'+randomUUID().replaceAll('-','')
const element='element-6066-11e4-a52e-4f735466cecf'

async function localBinary(dir){
  const base='https://local-downloads.browserstack.com/'
  const file='BrowserStackLocal-linux-x64.zip'
  const [sums,zip]=await Promise.all(['BrowserStackLocal-SHA256SUMS',file].map(name=>
    fetch(base+name,{signal:AbortSignal.timeout(45000)})))
  assert.ok(sums.ok&&zip.ok,'tunnel download failed '+sums.status+' '+zip.status)
  const expected=(await sums.text()).split('\n').find(x=>x.trim().endsWith(file))?.split(/\s+/)[0]
  const bytes=Buffer.from(await zip.arrayBuffer())
  assert.ok(expected&&createHash('sha256').update(bytes).digest('hex')===expected,'tunnel checksum')
  const binary=dir+'/BrowserStackLocal'
  await fs.writeFile(binary,require('fflate').unzipSync(bytes).BrowserStackLocal,{mode:0o700})
  return binary
}

// Only the temporary manager's approved test routes are reachable through this
// loopback port. Neither the Railway origin nor login cookies leave the worker.
async function bridge({host,cookies},rows){
  const allowed=new Set(rows.flatMap(r=>['/league/'+r.leagueId,'/draft/'+r.room+'/auction','/drafts/'+r.room]))
  const cookie=[...cookies].map(([k,v])=>k+'='+v).join('; ')
  const server=http.createServer(async(req,res)=>{
    try{
      const origin='http://bs-local.com'
      const path=new URL(req.url,origin)
      const full=!!E.CAP_QA_FULL
      const p=path.pathname
      if(path.origin===origin&&req.method==='POST'&&p==='/api/chat/chimmy'&&server.live){
        const ask=server.live
        server.live=null
        const reply=await ask()
        res.writeHead(200,{'content-type':'text/plain','cache-control':'no-store'}).end(reply)
        return
      }
      if(panels&&path.origin===origin&&p==='/api/chat/chimmy'&&req.method==='POST'){
        const current=server.current
        assert.ok(current&&++current.attempts<=3&&!current.reply)
        const parts=[]
        let length=0
        for await(const chunk of req){
          length+=chunk.length
          assert.ok(length<150000)
          parts.push(chunk)
        }
        const body=Buffer.concat(parts)
        const headers={'content-type':req.headers['content-type'],'x-chimmy-request-id':req.headers['x-chimmy-request-id']||'',cookie}
        const form=await new Response(body,{headers:{'content-type':headers['content-type']}}).formData()
        assert.equal(form.get('leagueId'),current.leagueId)
        assert.equal(form.get('message'),current.message)
        assert.ok(!form.has('image'))
        const source=await fetch(host+p,{method:'POST',headers,body,redirect:'manual',signal:AbortSignal.timeout(55000)})
        const bytes=Buffer.from(await source.arrayBuffer())
        const data=JSON.parse(bytes.toString())
        const provider=Object.entries(data.meta?.providerStatus||{}).find(([,status])=>status==='ok')?.[0]
        const scoped=data.meta?.leagueGrounding?.leagueId===current.leagueId
        console.log('PANEL',E.CAP_QA_PANELS,current.sport,'response',source.status,data.code||'-',provider||'-',scoped,data.response?.length)
        if(source.ok&&provider&&scoped)current.reply=data.response
        res.writeHead(source.status,{'content-type':'application/json','cache-control':'no-store'}).end(bytes)
        return
      }
      const draft=rows.find(r=>p.startsWith('/api/leagues/'+r.leagueId+'/draft/'))
      const create=full&&req.method==='POST'&&p==='/api/leagues'
      const update=full&&draft&&(
        req.method==='POST'&&(/\/draft\/(controls|auction\/bid)$/.test(p))||
        req.method==='PATCH'&&p.endsWith('/draft/settings'))
      const read=req.method==='GET'&&(panels&&['/manager-hub','/fantasy-os','/fantasy-os/executive','/chimmy/chat','/api/decision-os/manager-command-center','/api/chat/chimmy'].includes(p)||allowed.has(p)||rows.some(r=>r.room&&[('/draft/'+r.room+'/auction'),('/drafts/'+r.room)].includes(p))||p.startsWith('/_next/static/')||
         p==='/api/auth/session'||p.startsWith('/api/leagues/')&&rows.some(r=>p.startsWith('/api/leagues/'+r.leagueId+'/'))||
         full&&(p==='/create-league'||p==='/league/'+server.created||p==='/api/leagues'||
           p.startsWith('/api/drafts/')&&rows.some(r=>p.startsWith('/api/drafts/'+r.room))))
      if(path.origin!==origin||p.startsWith('//')||!(create||update||read)){
        res.writeHead(404).end()
        return
      }
      let body,action
      const headers={cookie}
      if(create||update){
        const chunks=[]
        let size=0
        for await(const chunk of req){
          size+=chunk.length
          if(size>150000)throw Error('oversize')
          chunks.push(chunk)
        }
        body=Buffer.concat(chunks)
        const data=JSON.parse(body)
        if(create){
          assert.ok(server.pendingName&&data.leagueName===server.pendingName)
          server.pendingName=null
        }else if(p.endsWith('/controls')){
          action=data.action
          assert.ok(['pause','resume','reset_timer','set_timer_seconds'].includes(action))
        }
        headers['content-type']='application/json'
      }
      for(const k of ['accept','rsc','next-router-state-tree','next-url','user-agent'])
        if(req.headers[k])headers[k]=req.headers[k]
      const source=await fetch(host+path.pathname+path.search,{headers,body,method:req.method,redirect:'manual',signal:AbortSignal.timeout(25000)})
      if(create||update){
        if(!source.ok)console.log('CAP_DEVICE rejected',action||p.split('/').pop(),source.status)
        else if(create)server.created=(await source.clone().json()).league.id
        else if(action)server.receipt=action
        else if(req.method==='PATCH'){
          const settings=(await source.clone().json()).draftUISettings
          for(const [name,value] of Object.entries(JSON.parse(body))){
            if(settings?.[name]!==value)server.saveError=name
          }
          server.patches++
        }
      }
      if(panels&&p==='/api/decision-os/manager-command-center'&&source.ok)server.snapshot=await source.clone().json()
      res.writeHead(source.status,{'content-type':source.headers.get('content-type')||'application/octet-stream',
        'cache-control':path.pathname.startsWith('/_next/static/')?'public,max-age=900':'no-store'})
      res.end(Buffer.from(await source.arrayBuffer()))
    }catch(e){
      if(req.method!=='GET')console.log('CAP_DEVICE bridge error',e.name)
      if(res.destroyed||res.writableEnded)return
      if(res.headersSent)res.destroy()
      else res.writeHead(502).end()
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return server
}

async function driver(method,path,body,ms=20000){
  const res=await fetch('https://hub-cloud.browserstack.com/wd/hub/session'+path,{
    headers:{authorization,'content-type':'application/json'},method,
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(ms)})
  const data=await res.json().catch(()=>({}))
  if(!res.ok||data.value?.error){
    let msg=String(data.value?.message||data.value?.error||data.error||res.status)
    for(const k of [username,key,authorization])msg=msg.replaceAll(k,'[private]')
    throw Error('driver '+res.status+' '+msg.split('\n')[0].slice(0,130))
  }
  return data.value
}

async function phone(rows,origin,target,end){
  const name=target.browserName
  const started=Date.now()
  const deadline=Math.min(end,started+9*60000)
  const options={...target.options,realMobile:true,local:true,localIdentifier:tunnel,
    projectName:'Salary cap staging',buildName:'Staging '+tunnel.slice(0,10),
    sessionName:name+' private league checks',video:false,debug:false,networkLogs:false,
    consoleLogs:'disable',idleTimeout:60}
  const session=await driver('POST','',{capabilities:{alwaysMatch:{
    browserName:name,pageLoadStrategy:'eager','bstack:options':options}}},65000)
  assert.ok(session?.sessionId,'missing session')
  const prefix='/'+session.sessionId
  const post=(path,payload)=>driver('POST',prefix+path,payload,Math.max(1,Math.min(30000,deadline-Date.now())))
  const js=(script,...args)=>post('/execute/sync',{script,args})
  const click=async el=>{
    assert.ok(el?.[element],'no visible control')
    await post('/element/'+el[element]+'/click',{})
  }
  let passed=0
  try{
    console.log('CAP_PHONE connected',name,session.capabilities?.browserVersion,session.capabilities?.platformName)
    await post('/timeouts',{pageLoad:28000,script:16000})
    for(const row of rows){
      if(Date.now()>deadline-40000)break
      let step='page'
      try{
        await post('/url',{url:origin+'/league/'+row.leagueId+'?tab=cap_contracts'})
        step='contracts'
        const button=await post('/execute/async',{script:`
          const done=arguments[arguments.length-1],start=Date.now()
          function read(){
            const root=document.querySelector('[data-cap-subview="contracts"]')
            const button=root&&Array.from(root.querySelectorAll('button')).find(b=>b.innerText.trim()==='Expiring only')
            if(button&&button.offsetWidth&&root.querySelector('select'))return done(button)
            if(Date.now()-start>12500)return done({detail:document.title.slice(0,55),root:!!root})
            setTimeout(read,150)
          }
          read()`,args:[]})
        if(!button?.[element])throw Error('missing contracts filter '+JSON.stringify(button).slice(0,95))
        step='layout'
        const info=await js(`return [innerWidth,document.documentElement.scrollWidth,
          document.querySelector('[data-cap-subview="contracts"] select').options.length,
          arguments[0].getAttribute('aria-pressed'),navigator.userAgent.includes('Mobile')]`,button)
        console.log('CAP_PHONE layout',name,row.sport,...info)
        assert.ok(info[0]>0&&info[0]<700&&info[4],'mobile viewport')
        assert.equal(info[2],7)
        assert.equal(info[3],'false')
        step='filter'
        for(const expected of ['true','false']){
          await click(button)
          assert.equal(await js("return arguments[0].getAttribute('aria-pressed')",button),expected)
        }
        assert.ok(info[1]<=info[0]+2,'horizontal overflow')
        console.log('CAP_PHONE',name,row.sport,'PASS')
        passed++
      }catch(e){
        console.log('CAP_PHONE',name,row.sport,'FAIL',step,e.message.slice(0,150))
        if(!passed)break
      }
    }
  }finally{
    await driver('DELETE',prefix,null,10000)
    console.log('CAP_PHONE closed',name,passed,Math.round((Date.now()-started)/1000))
  }
  assert.equal(passed,7)
}
module.exports=async function devices(login,owner,rows,browser){
  assert.equal(E.RAILWAY_ENVIRONMENT_ID,'f0c7fa84-c1a7-4e5e-803c-f4daaf15439d')
  assert.equal(E.RAILWAY_SERVICE_NAME,'salary-cap-worker')
  if(E.CAP_QA_CHAIN==='1')assert.equal(rows.length,1)
  else if(E.CAP_QA_FULL)assert.ok(rows.length>=2&&rows.length%2===0)
  else assert.equal(rows.length,7)
  assert.ok(key&&username,'lab credentials required')
  const dir=await fs.mkdtemp('/tmp/cap-local-')
  let server,child
  try{
    const offline=['preflight','wide'].includes(panels||E.CAP_QA_FULL)
    if(panels){
      assert.equal(E.CAP_QA_PHONES,'1')
      assert.equal(E.CAP_QA_LIVE,'1')
      assert.equal((await db.appUser.findUniqueOrThrow({where:{id:owner}})).email,owner+'@example.invalid')
      await db.adminSubscriptionGrant.create({data:{userId:owner,tier:'enterprise',expiresAt:new Date(Date.now()+1800000),
        grantedByAdminId:'private-staging-fixture',grantedByEmail:'fixture@example.invalid',reason:'Isolated dashboard rehearsal'}})
      await db.userTokenBalance.upsert({where:{userId:owner},create:{userId:owner,balance:100},update:{balance:100}})
    }
    const binary=offline?null:await localBinary(dir)
    const creds=await login(owner)
    server=await bridge(creds,rows)
    const port=server.address().port
    if(offline)return await runFull({rows,owner,server,browser})
    if(!E.CAP_QA_FULL&&!panels){
    for(const {leagueId} of rows){
      const res=await fetch('http://127.0.0.1:'+port+'/api/leagues/'+leagueId+'/salary-cap/summary')
      assert.ok(res.ok,'summary preflight '+res.status)
      const body=await res.json()
      assert.equal(body.leagueTeams.length,6)
      assert.equal(body.contracts.length,1)
    }
    // Exercise the same read-only bridge before starting a metered session.
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
    try{
      await page.goto('http://127.0.0.1:'+port+'/league/'+rows[0].leagueId+'?tab=cap_contracts',{waitUntil:'domcontentloaded'})
      const root=page.locator('[data-cap-subview="contracts"]')
      const btn=root.getByRole('button',{name:'Expiring only'})
      await btn.click({timeout:20000})
      assert.equal(await btn.getAttribute('aria-pressed'),'true')
      assert.equal(await root.locator('select').first().locator('option').count(),7)
      console.log('CAP_PHONE preflight PASS')
    }finally{await page.close()}
    }
    child=spawn(binary,['--key',key,'--only-automate','--local-identifier',tunnel,
      '--only','localhost,'+port+',0,bs-local.com,'+port+',0,127.0.0.1,'+port+',0'],{
      env:{HOME:dir,PATH:E.PATH},cwd:dir,stdio:['ignore','pipe','pipe']})
    await new Promise((ok,fail)=>{
      const timer=setTimeout(()=>fail(Error('private tunnel readiness timeout')),35000)
      const stop=()=>clearTimeout(timer)
      child.once('error',()=>{stop();fail(Error('tunnel unavailable'))})
      child.once('exit',code=>{stop();fail(Error('tunnel exit '+code))})
      for(const stream of [child.stdout,child.stderr])stream.on('data',line=>{
        if(/You can now access|successfully connected|local is running/i.test(String(line))){stop();ok()}
      })
    })
    console.log('CAP_PHONE tunnel ready')
    const end=Date.now()+390000
    if(E.CAP_QA_DEVICE_RUN!=='1'){assert.notEqual(E.CAP_QA_CHAIN,'1');return}
    if(E.CAP_QA_FULL||panels)return await runFull({rows,owner,server,browser})
    for(const target of [
      {browserName:'safari',options:{deviceName:'iPhone 15',osVersion:'17'}},
      {browserName:'chrome',options:{deviceName:'Samsung Galaxy S23',osVersion:'13.0'}}
    ]){
      assert.ok(Date.now()<end-55000,'time budget')
      await phone(rows,'http://bs-local.com:'+port,target,end)
    }
  }finally{
    if(child && child.exitCode===null)child.kill()
    server?.close()
    server?.closeAllConnections()
    await fs.rm(dir,{recursive:true,force:true})
  }
}

// BrowserStack and the local preflight use the same form controls and assertions.
const screen=require('./salary-cap-device-screen.cjs')
const {prisma:db}=require('../lib/prisma')
const labs={
  ios:{browserName:'safari',options:{deviceName:'iPhone 15',osVersion:'17',realMobile:true}},
  android:{browserName:'chrome',options:{deviceName:'Samsung Galaxy S23',osVersion:'13.0',realMobile:true}},
  mac:{browserName:'safari',browserVersion:'latest',options:{os:'OS X',osVersion:'Sonoma'}}
}
async function panelJourney({rows,origin,server,client}){
  const lab=E.CAP_QA_PANELS
  const test=async(stage,input={})=>client.act(stage,input)
  await client.goto(origin+'/fantasy-os')
  const gateway=await test('os-gateway',{rows})
  assert.equal(gateway.options,rows.length+1)
  await client.goto(origin+'/fantasy-os/executive')
  console.log('PANEL',lab,'executive disabled',(await test('os-executive')).disabled)
  for(const row of rows){
    if((E.CAP_QA_DONE||'').split(',').includes(row.sport))continue
    console.log('PANEL',lab,row.sport,'start',row.leagueId)
    server.snapshot=null
    await client.goto(origin+'/manager-hub')
    await test('os-hub',{rows,row})
    assert.equal(server.snapshot?.totalLeagues,rows.length,'manager portfolio count')
    await test('os-landing',{row})
    console.log('PANEL',lab,row.sport,'OS PASS',server.snapshot.unavailableLeagueCount)
    const message='For my '+row.sport+' salary cap dynasty league, state the current base salary cap in dollars before rollover and explain in two sentences how annual growth affects keeping veterans versus rookies.'
    server.current={...row,message,attempts:0}
    await client.goto(origin+'/chimmy/chat?leagueId='+row.leagueId+'&sport='+row.sport)
    await test('chat-send',{row,message})
    const answer=await test('chat-result',{message})
    const reply=server.current.reply
    assert.ok(reply,'no grounded live provider answer')
    const words=s=>s.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/ +/).filter(w=>w.length>=4)
    const rendered=new Set(words(answer.text))
    const expected=words(reply)
    assert.ok(expected.length>=4&&expected.filter(w=>rendered.has(w)).length>=expected.length*0.7,'different response rendered')
    assert.ok(/\b200\b/.test(answer.text),'rendered cap mismatch')
    console.log('PANEL',lab,row.sport,'CHAT PASS',answer.text.length,answer.unlocked)
    server.current=null
  }
  console.log('PANEL',lab,'complete')
}

async function journey({rows,owner,origin,server,client}){
  if(panels)return panelJourney({rows,origin,server,client})
  let step=''
  const until=async(fn,label)=>{
    for(let i=0;i<75;i++){
      const found=await fn()
      if(found)return found
      await delay(180)
    }
    throw Error('not observed '+label)
  }
  const visit=async fixture=>{
    const {room,auction,rookie,sport}=fixture
    await db.draftSession.update({where:{id:room},data:{timerEndAt:new Date(Date.now()+180000)}})
    await client.goto(origin+(auction?'/draft/'+room+'/auction':'/drafts/'+room))
    if(!rookie){
      await client.act('bid')
      await until(async()=>{
        const s=await db.draftSession.findUniqueOrThrow({where:{id:room}})
        return s.auctionState.currentBid===12&&s.auctionState.currentBidYears===3&&s.auctionState.currentBidderRosterId===fixture.bidder
      },'owner bid')
    }
    for(const action of ['pause','resume','timer','reset']){
      server.receipt=null
      await client.act(action)
      await until(()=>server.receipt===({timer:'set_timer_seconds',reset:'reset_timer'}[action]||action),action)
      const state=await db.draftSession.findUniqueOrThrow({where:{id:room}})
      assert.equal(state.status,action==='pause'?'paused':'in_progress')
      if(action==='timer')assert.equal(state.timerSeconds,120)
    }
    console.log('CAP_DEVICE',sport,rookie?'rookie':'startup','PASS',fixture.leagueId)
    if(fixture.live){
      server.live=fixture.live
      const result=await client.act('live')
      console.log('CAP_DEVICE',sport,'live PASS',result.length,fixture.leagueId)
    }
  }
  if(rows[0].visitOnly)return visit(rows[0])
  for(const row of rows.filter(r=>!r.rookie)){
    if((E.CAP_QA_DONE||'').split(',').includes(row.sport))continue
    const name='QA Cap '+row.sport+' '+randomUUID().slice(0,8)
    try{
      step='create'
      server.pendingName=name
      server.created=null
      await client.goto(origin+'/create-league')
      await client.act(step,{name,sport:row.sport})
      const id=await until(()=>server.created,'create response')
      await until(async()=>new URL(await client.url()).pathname==='/league/'+id,'landing')
      const league=await db.league.findUniqueOrThrow({where:{id}})
      assert.ok(league.isDynasty&&league.leagueType==='salary_cap'&&league.sport===row.sport&&league.userId===owner)
      assert.equal(league.name,name)
      assert.equal(league.leagueSize,8)
      const config=await db.salaryCapLeagueConfig.findUniqueOrThrow({where:{leagueId:id}})
      assert.deepEqual([config.startupDraftType,config.startupCap,config.auctionHoldback,config.franchiseTagEnabled],['auction',300,30,true])
      await delay(1400)
      console.log('CAP_DEVICE',row.sport,'created PASS')
      if(row.chain){
        step='lifecycle'
        return await row.chain(league,async data=>{
          Object.assign(row,data)
          await visit(row)
          await client.close?.()
        })
      }
      for(const fixture of [row,rows.find(r=>r.sport===row.sport&&r.rookie)]){
        const {room,auction,rookie}=fixture
        const state=()=>db.draftSession.findUniqueOrThrow({where:{id:room}})
        await db.draftSession.update({where:{id:room},data:{timerEndAt:new Date(Date.now()+180000)}})
        step='navigate'
        await client.goto(origin+(auction?'/draft/'+room+'/auction':'/drafts/'+room))
        if(!rookie){
          step='bid'
          await client.act(step)
          const bid=await until(async()=>{const s=await state();return s.auctionState.currentBid===12&&s.auctionState},step)
          assert.equal(bid.currentBidYears,3)
          assert.equal(bid.currentBidderRosterId,fixture.bidder)
        }
        for(step of ['pause','resume','timer','reset']){
          server.receipt=null
          await client.act(step)
          const action={pause:'pause',resume:'resume',timer:'set_timer_seconds',reset:'reset_timer'}[step]
          await until(()=>server.receipt===action,action)
          const s=await state()
          assert.equal(s.status,step==='pause'?'paused':'in_progress')
          if(step==='timer')assert.equal(s.timerSeconds,120)
        }
        step='panels'
        server.patches=0
        server.saveError=null
        const counts=await client.act(step)
        assert.ok(!server.saveError,'unsaved '+server.saveError)
        assert.equal(server.patches,2*counts.switches,'preference save count')
        assert.ok(counts.boxes>=10&&counts.switches>0,'missing switches '+JSON.stringify(counts))
        console.log('CAP_DEVICE',row.sport,rookie?'rookie':'startup','PASS',JSON.stringify(counts))
      }
    }catch(e){
      console.log('CAP_DEVICE',row.sport,'FAIL',step,e.message.split('\n')[0].slice(0,175))
      throw e
    }finally{
      server.pendingName=null
      await db.league.deleteMany({where:{userId:owner,name}})
    }
  }
}

async function runFull({rows,owner,server,browser}){
  const port=server.address().port
  const local='http://127.0.0.1:'+port
  const platform=panels||E.CAP_QA_FULL
  if(platform==='preflight'||platform==='wide'){
    const mobile=platform==='preflight'
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile})
    page.on('pageerror',e=>console.log('CAP_DEVICE pageerror',e.name,e.message.slice(0,65)))
    const client={
      close:()=>page.close(),
      goto:url=>page.goto(url,{waitUntil:'domcontentloaded',timeout:30000}),
      url:()=>page.url(),
      async act(stage,input={}){
        const out=await page.evaluateHandle('('+screen.toString()+')('+JSON.stringify(stage)+','+JSON.stringify(input)+')')
        const result=await out.jsonValue()
        if(result.failure)throw Error(JSON.stringify(result))
        const button=(await out.getProperty('button')).asElement()
        if(button)await button.click({timeout:10000})
        return result
      }
    }
    if(rows[0].chain){
      const original=rows[0].chain
      rows[0].chain=(league,bid)=>original(league,bid,async data=>{
        Object.assign(rows[0],data,{visitOnly:true,chain:null})
        await runFull({rows,owner,server,browser})
      })
    }
    try{await journey({rows,owner,origin:local,server,client})}finally{await page.close()}
    return
  }
  const target=labs[platform]
  assert.ok(target)
  const started=Date.now()
  const {options,...caps}=target
  const session=await driver('POST','',{capabilities:{alwaysMatch:{
    ...caps,pageLoadStrategy:'eager','bstack:options':{...options,local:true,localIdentifier:tunnel,
      projectName:'Salary cap staging',buildName:'Staging '+tunnel.slice(0,10),
      sessionName:platform+(panels?' OS and Chimmy panels':' creation and draft rooms'),video:false,debug:false,networkLogs:false,
      consoleLogs:'disable',idleTimeout:60}}}},65000)
  assert.ok(session?.sessionId,'missing session')
  const prefix='/'+session.sessionId
  const send=(path,payload)=>{
    assert.ok(Date.now()-started<(E.CAP_QA_CHAIN==='1'?95000:410000),'device time budget')
    return driver('POST',prefix+path,payload,['live','chat-result'].includes(payload?.args?.[0])?70000:40000)
  }
  let closed=false
  const client={
    async close(){
      if(closed)return
      await driver('DELETE',prefix,null,10000)
      closed=true
      console.log('CAP_DEVICE closed',platform,Math.round((Date.now()-started)/1000))
    },
    async goto(url){
      const path=new URL(url).pathname
      // Safari can acknowledge an eager navigation while the previous
      // document is still finishing its client-side league redirect.
      for(let attempt=0;attempt<2;attempt++){
        await send('/url',{url})
        for(let i=0;i<10;i++){
          const ready=await send('/execute/sync',{
            script:'return location.pathname===arguments[0] && document.readyState!=="loading"',args:[path]
          }).catch(()=>false)
          if(ready)return
          await delay(300)
        }
        console.log('CAP_DEVICE pending navigation',path.split('/')[1])
      }
      throw Error('destination did not load')
    },
    url:()=>driver('GET',prefix+'/url'),
    async act(stage,input={}){
      const out=await send('/execute/async',{script:'const done=arguments[2];('+screen.toString()+')(arguments[0],arguments[1]).then(done,e=>done({failure:e.message}))',args:[stage,input]})
      if(out.failure)throw Error(out.failure+' '+out.controls?.join(','))
      if(out.button){
        assert.ok(out.button[element])
        await send('/element/'+out.button[element]+'/click',{})
      }
      return out
    }
  }
  try{
    console.log('CAP_DEVICE connected',platform,session.capabilities?.browserName,session.capabilities?.platformName)
    await send('/timeouts',{pageLoad:30000,script:66000})
    const open=()=>journey({rows,owner,origin:'http://bs-local.com:'+port,server,client})
    if(rows[0].chain){
      const original=rows[0].chain
      rows[0].chain=(league,bid)=>original(league,bid,async data=>{
        Object.assign(rows[0],data,{visitOnly:true,chain:null})
        await runFull({rows,owner,server,browser})
      })
    }
    await open()
  }finally{
    await client.close()
  }
}
