// Run only as a one-shot private staging check. Never start from the scheduler.
const assert=require('node:assert/strict')
const {createHash,randomUUID}=require('node:crypto')
const fs=require('node:fs/promises')
const http=require('node:http')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const E=process.env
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

// Only the temporary manager's read-only view is reachable through this
// loopback port. Neither the Railway origin nor login cookies leave the worker.
async function bridge({host,cookies},rows){
  const allowed=new Set(rows.flatMap(r=>['/league/'+r.leagueId,'/draft/'+r.room+'/auction']))
  const cookie=[...cookies].map(([k,v])=>k+'='+v).join('; ')
  const server=http.createServer(async(req,res)=>{
    try{
      const origin='http://bs-local.com'
      const path=new URL(req.url,origin)
      if(req.method!=='GET'||path.origin!==origin||path.pathname.startsWith('//')||
         !(allowed.has(path.pathname)||path.pathname.startsWith('/_next/static/')||
           path.pathname==='/api/auth/session'||path.pathname.startsWith('/api/leagues/')&&
           rows.some(r=>path.pathname.startsWith('/api/leagues/'+r.leagueId+'/')))){
        res.writeHead(404).end()
        return
      }
      const headers={cookie}
      for(const k of ['accept','rsc','next-router-state-tree','next-url','user-agent'])
        if(req.headers[k])headers[k]=req.headers[k]
      const source=await fetch(host+path.pathname+path.search,{headers,redirect:'manual',signal:AbortSignal.timeout(25000)})
      res.writeHead(source.status,{'content-type':source.headers.get('content-type')||'application/octet-stream',
        'cache-control':path.pathname.startsWith('/_next/static/')?'public,max-age=900':'no-store'})
      res.end(Buffer.from(await source.arrayBuffer()))
    }catch{res.writeHead(502).end()}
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
  assert.equal(rows.length,7)
  assert.ok(key&&username,'lab credentials required')
  const dir=await fs.mkdtemp('/tmp/cap-local-')
  let server,child
  try{
    const binary=await localBinary(dir)
    const creds=await login(owner)
    server=await bridge(creds,rows)
    const port=server.address().port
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
    if(E.CAP_QA_DEVICE_RUN!=='1')return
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
