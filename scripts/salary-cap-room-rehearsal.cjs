// Run on the isolated worker with node --conditions=react-server --import tsx scripts/salary-cap-room-rehearsal.cjs.
// CAP_QA_BROWSER=1 also requires @sparticuz/chromium on the test worker and the private web service.
// Calendar scans must never run alongside unrelated leagues. Dates and the draft pool are synthetic.
const assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto')
const E = process.env
const url = new URL(E.DATABASE_URL)
if (url.hostname === '127.0.0.1') assert.equal(url.pathname, '/salary_cap_qa')
else {
  assert.equal(E.RAILWAY_ENVIRONMENT_ID, 'f0c7fa84-c1a7-4e5e-803c-f4daaf15439d')
  assert.equal(E.RAILWAY_SERVICE_NAME, 'salary-cap-worker')
  assert.equal(url.hostname, 'postgres.railway.internal')
  assert.equal(url.pathname, '/railway')
}
async function openBrowser() {
  const chrome = (await import('@sparticuz/chromium')).default
  return require('playwright').chromium.launch({
    args: chrome.args.filter((arg) => arg !== '--single-process'),
    executablePath: await chrome.executablePath(),
    headless: true,
  })
}
async function visitRoom(browser, leagueId, room, uid, sport, season) {
  if (!browser) return
  await db.draftSession.update({
    where: { id: room.id },
    data: { timerEndAt: new Date(Date.now() + 300000) },
  })
  try {
    await checkWeb(browser, leagueId, room, uid, sport, season)
  } catch (error) {
    process.exitCode = 1
    console.error('RESULT browser failure', sport, season, error.code, error.cause?.code,
      String(error.message).trim().split('\n')[0].slice(0, 120))
  }
}
const sessions = new Map()
async function login(uid) {
  if (sessions.has(uid)) return sessions.get(uid)
  assert.equal(E.RAILWAY_SERVICE_NAME, 'salary-cap-worker')
  const host = 'http://salary-cap-web.railway.internal:' + Number(E.CAP_QA_PORT || 3000)
  const email = uid + '@example.invalid',
    password = randomUUID()
  const verified = {
    ageConfirmedAt: new Date(),
    emailVerifiedAt: new Date(),
    profileComplete: true,
    onboardingCompletedAt: new Date(),
  }
  await db.appUser.update({
    where: { id: uid },
    data: {
      emailVerified: new Date(),
      passwordHash: await require('bcryptjs').hash(password, 8),
      profile: { upsert: { create: verified, update: verified } },
    },
  })
  const cookies = new Map()
  async function request(path, init = {}) {
    const r = await fetch(host + path, {
      ...init,
      redirect: 'manual',
      signal: init.signal || AbortSignal.timeout(100000),
      headers: { cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; '), ...init.headers },
    })
    for (const line of r.headers.getSetCookie()) {
      const part = line.split(';')[0],
        pos = part.indexOf('=')
      cookies.set(part.slice(0, pos), part.slice(pos + 1))
    }
    return r
  }
  const cr = await request('/api/auth/csrf')
  assert.equal(cr.status, 200, 'CSRF ' + cr.status)
  const csrf = await cr.json()
  await request('/api/auth/callback/credentials?json=true', {
    method: 'POST',
    body: new URLSearchParams({ csrfToken: csrf.csrfToken, login: email, password, json: 'true' }),
  })
  const s = await request('/api/auth/session')
  assert.equal((await s.json()).user?.id, uid, 'session')
  sessions.set(uid, { request, cookies, host })
  return sessions.get(uid)
}
async function checkWeb(browser, leagueId, room, uid, sport, season) {
  const { request, cookies, host } = await login(uid)
  const summary = await request('/api/leagues/' + leagueId + '/salary-cap/summary')
  assert.equal(summary.status, 200, 'summary ' + summary.status)
  console.log('RESULT authenticated', sport, summary.status)
  const form = new FormData()
  form.set('message', 'How much cap space do I have?')
  form.set('leagueId', leagueId)
  form.set('sport', sport)
  const chat = await request('/api/chat/chimmy', { method: 'POST', body: form })
  const reply = await chat.json().catch(() => null)
  const { getSalaryCapConfig } = require('../lib/salary-cap/SalaryCapLeagueConfig')
  const { getOrCreateLedger } = require('../lib/salary-cap/CapCalculationService')
  const roster = await db.roster.findFirstOrThrow({ where: { leagueId, platformUserId: uid } })
  const ledger = await getOrCreateLedger(await getSalaryCapConfig(leagueId), roster.id, season)
  const grounded = chat.ok && reply?.meta?.leagueGrounding?.leagueId === leagueId &&
    reply.tokenSpend === null && reply.response?.includes('$' + ledger.capSpace + ' in cap space')
  console.log('RESULT chat', sport, season, chat.status, Boolean(grounded),
    reply?.meta?.leagueGrounding?.leagueId === leagueId, reply?.tokenSpend === null,
    reply?.response?.includes('in cap space'))
  if (!grounded) process.exitCode = 1
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  try {
    const origin = 'https://salary-cap-web.railway.internal'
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
    const page = await ctx.newPage()
    // The intro can close itself on a video error while the on-clock
    // notification is behind it. Dismiss in stacking order, without
    // competing locator handlers or clicking through an overlay.
    const dismissNotices = async () => {
      for (let pass=0;pass<4;pass++) {
        // The intro can appear while clicking the on-clock alert. Re-evaluate
        // the foreground before retrying. Never force a click under a modal.
        const target=await page.locator('body').evaluate(()=>{
          for (const id of ['draft-intro-skip','draft-youre-up-dismiss']) {
            for (const el of document.querySelectorAll('[data-testid="'+id+'"]')) {
              const box=el.getBoundingClientRect()
              if (box.width && el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))) return id
            }
          }
        })
        if (!target) return
        const button=page.getByTestId(target).filter({visible:true}).first()
        try {
          await button.click({timeout:1800})
          await button.waitFor({state:'hidden',timeout:1500})
        } catch(error) {
          if (pass===3 && await button.isVisible()) throw Error(target+' '+error.message.split('\n')[0])
        }
      }
    }
    // Record only structural differences in the synthetic page on a hydration error.
    // Whole-DOM snapshots on each mutation are expensive on the live clock.
    // Keep pageerror assertions active, enable snapshots for diagnostics only.
    if (E.CAP_QA_HYDRATION_DEBUG==='1') await page.addInitScript(() => {
      const brief = el => [el.tagName, el.getAttribute('data-testid'), el.classList[0]].filter(Boolean).join('.')
      const snapshot = () => Array.from(document.querySelectorAll('body *'))
        .filter(el => !['SCRIPT','STYLE','LINK','NOSCRIPT','META','TEMPLATE'].includes(el.tagName))
        .map(el => [brief(el), ...Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim().slice(0, 40))].join(' '))
      let before
      new MutationObserver(changes => {
        if (!before && changes.some(c => Array.from(c.removedNodes).some(n => n.nodeType === 1 && n.querySelectorAll('*').length > 6))) {
          if (window.qaSnapshot?.some(line => line.includes('af-cm-launch'))) before = window.qaSnapshot
        }
        if (!before) window.qaSnapshot = snapshot()
      }).observe(document, {subtree:true,childList:true})
      window.addEventListener('error', e => {
        if (!e.message.includes('#418')) return
        const prior = before || window.qaSnapshot || []
        const now = snapshot()
        const index = prior.findIndex((s,i)=>s!==now[i])
        if (index >= 0) console.info('QA_DIFF', JSON.stringify([prior.slice(index,index+4),now.slice(index,index+4)]))
      })
    })
    page.on('console', m => {
      if (m.text().startsWith('QA_DIFF')) console.log('RESULT', m.text().slice(0, 220))
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name + ' ' + e.message.slice(0, 110)))
    for (const [kind, path] of [
      ['home', '/league/' + leagueId],
      ['room', room.draftType === 'auction' ? '/draft/' + room.id + '/auction' : '/drafts/' + room.id],
    ]) {
      const r = await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 45000 })
      assert.equal(r?.status(), 200, kind + ' HTTP ' + r?.status())
      await page
        .getByText(
          kind === 'home' ? /QA |salary cap/i : /nominate|on the clock|draft board|player pool|auction|round 1/i,
        )
        .first()
        .waitFor({ timeout: 20000 })
      assert.ok(page.url().includes(kind === 'room' ? room.id : leagueId), 'unexpected redirect ' + kind)
      if (kind === 'room' && E.CAP_QA_ACTIONS === '1') {
        await page.getByTestId('draft-intro-skip').waitFor({state:'visible',timeout:3000}).catch(()=>{})
        await dismissNotices()
        const click = async id => {
          if (!id.startsWith('draft-commissioner-')) await dismissNotices()
          if (['draft-topbar-timer-mute-toggle','draft-topbar-open-settings'].includes(id)) {
            const toggle=page.getByTestId('draft-topbar-menu-toggle').filter({visible:true}).first()
            if (await toggle.getAttribute('aria-expanded')==='false') await toggle.click({timeout:3500})
          }
          try { await page.getByTestId(id).filter({visible:true}).first().click({timeout:15000}) }
          catch (error) {
            const hit = await page.getByTestId(id).filter({visible:true}).first().evaluate(el=>{
              const r=el.getBoundingClientRect()
              const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
              return [el.disabled,Math.floor(r.x),Math.floor(r.y),target?.tagName,
                target?.closest('[data-testid]')?.getAttribute('data-testid'),target?.className?.toString().slice(0,65)]
            },null,{timeout:1000}).catch(()=>[])
            console.log('FLOW',sport,'pointer',id,JSON.stringify(hit))
            throw Error('room click failed ' + id + ' ' + error.message.split('\n')[0])
          }
        }
        if (season===2031) {
          const amount = page.getByTestId('auction-bid-input').filter({visible:true}).first()
          await amount.fill('999',{timeout:8000})
          await page.getByTestId('auction-bid-over-max').filter({visible:true}).first().waitFor({timeout:3000})
          assert.ok(await page.getByTestId('auction-bid-button').filter({visible:true}).first().isDisabled())
          await amount.fill('12',{timeout:8000})
          const years=page.getByTestId('contract-years-picker').filter({visible:true}).first().getByRole('button').filter({hasText:/\b3\b/}).first()
          await dismissNotices()
          await years.click({timeout:12000})
          assert.equal(await years.getAttribute('aria-pressed'),'true')
          console.log('FLOW',sport,'bid cap',await amount.getAttribute('max'))
          await click('auction-bid-plus')
          assert.equal(await amount.inputValue(),'13')
          await click('auction-bid-minus')
          assert.equal(await amount.inputValue(),'12')
          const [bid] = await Promise.all([
            page.waitForResponse(r=>r.url().includes('/auction/bid') && r.request().method()==='POST',{timeout:12000}),
            click('auction-bid-button'),
          ])
          assert.ok(bid.ok(),'browser bid HTTP '+bid.status())
          const current=await db.draftSession.findUniqueOrThrow({where:{id:room.id}})
          assert.equal(current.auctionState.currentBid,12)
            assert.equal(current.auctionState.currentBidYears,3)
          console.log('FLOW',sport,'browser bid PASS')
        }
        await click('draft-topbar-menu-toggle')
        const mute=page.getByTestId('draft-topbar-timer-mute-toggle').filter({visible:true}).first()
        const initial=await mute.getAttribute('aria-pressed',{timeout:4500})
        await click('draft-topbar-timer-mute-toggle')
        assert.notEqual(await mute.getAttribute('aria-pressed'),initial)
        await click('draft-topbar-timer-mute-toggle')
        assert.equal(await mute.getAttribute('aria-pressed'),initial)
        await click('draft-topbar-open-settings')
        const state = async expected => {
          for (let i=0;i<30;i++) {
            const found=await db.draftSession.findUniqueOrThrow({where:{id:room.id}})
            if (found.status===expected) return
            await page.waitForTimeout(150)
          }
          throw Error('browser did not reach ' + expected)
        }
        try {
          for(const [action,expected] of [['pause','paused'],['resume','in_progress']]){
            const [res]=await Promise.all([
              page.waitForResponse(r=>r.url().includes('/draft/controls') &&
                r.request().method()==='POST' && r.request().postDataJSON()?.action===action,{timeout:15000}),
              click('draft-commissioner-'+action)
            ])
            assert.ok(res.ok(),action+' failed '+res.status())
            await state(expected)
          }
          await page.getByTestId('draft-commissioner-timer-preset').selectOption('120s',{timeout:4500})
          const [timer]=await Promise.all([
            page.waitForResponse(r=>r.url().includes('/draft/controls') && r.request().postData()?.includes('set_timer_seconds'),{timeout:8000}),
            click('draft-commissioner-set-timer'),
          ])
          assert.ok(timer.ok(),'timer failed '+timer.status())
          const [reset] = await Promise.all([
            page.waitForResponse(r=>r.url().includes('/draft/controls') && r.request().postData()?.includes('reset_timer'),{timeout:20000}),
            click('draft-commissioner-reset-timer'),
          ])
          assert.ok(reset.ok(),'reset failed '+reset.status())
          await click('draft-commissioner-close')
          console.log('FLOW',sport,'browser-controls',season,'PASS')
          await page.setViewportSize({width:390,height:844})
          for (const tab of ['players','queue','chat','board']) await click('draft-mobile-tab-'+tab)
          console.log('FLOW',sport,'mobile',season,'PASS')
          if (E.CAP_QA_ROOMS==='1') {
            await request('/api/leagues/'+leagueId+'/draft/controls',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'pause'})})
            await state('paused')
            await require('./salary-cap-room-controls.cjs')({page,sport,season,click,dismissNotices,room})
          }
        } finally {
          if ((await db.draftSession.findUniqueOrThrow({where:{id:room.id}})).status === 'paused')
            await request('/api/leagues/'+leagueId+'/draft/controls',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'resume'})})
        }
      }
      console.log('RESULT browser', sport, season, kind, errors.length)
    }
    assert.equal(errors.length, 0, 'browser errors ' + errors.join(','))
  } finally {
    await ctx.close()
  }
}

const play = require('./salary-cap-season-fixtures.cjs')
const { ensureRedraftSeason } = require('../lib/redraft/finalizeDraftToRedraftSeason')
const { applyPlayoffShapeToSettings, redraftPlayoffShapeFor } = require('../lib/league-defaults/redraftPlayoffFit')
const { submitPick } = require('../lib/live-draft-engine/PickSubmissionService')
const auction = require('../lib/live-draft-engine/auction/AuctionEngine')
const { prisma: db } = require('../lib/prisma')
const { ensureDynastyNextSeason } = require('../lib/redraft/offseason/startDynastyNewSeason')
const { openDynastyRookieDraftsOnCalendar } = require('../lib/redraft/offseason/openRookieDraftsOnCalendar')
const { startScheduledDynastyDrafts } = require('../lib/draft/startScheduledRedraftDrafts')
const { resolveDraftPoolCacheContext } = require('../lib/draft-room/ensureDraftPoolReady')
// A killed pre-deploy container cannot reach its finally block. Reclaim only
// the explicitly named synthetic league from that interrupted rehearsal.
async function reclaimFixture(leagueId) {
  assert.equal(E.RAILWAY_SERVICE_NAME, 'salary-cap-worker')
  assert.match(leagueId, /^[a-f0-9-]{36}$/)
  const league = await db.league.findUnique({ where: { id: leagueId } })
  if (!league) return
  const chain = E.CAP_QA_CHAIN === '1'
  if (chain) {
    assert.equal(E.CAP_QA_INTERRUPTED, leagueId)
    assert.equal(await db.league.count(), 1)
    assert.match(league.name, /^QA Cap [A-Z]+ [a-f0-9]{8}$/)
    assert.ok(league.name.startsWith('QA Cap ' + league.sport + ' '))
    const contracts = await db.playerContract.findMany({ where: { leagueId } })
    assert.ok(contracts.length && contracts.every(c => c.playerId.startsWith('test-' + leagueId + '-')))
  } else {
    assert.equal(league.tenantId, 'allfantasy')
    assert.equal(league.platformLeagueId, leagueId)
    assert.equal(league.settings?.isTestLeague, true)
    assert.equal(league.leagueType, 'salary_cap')
    assert.equal(league.name, 'QA ' + league.sport)
  }
  const teams = await db.roster.findMany({ where: { leagueId } })
  const users = teams.map(t => t.platformUserId)
  assert.equal(new Set(users).size, chain ? 8 : 6)
  assert.ok(users.includes(league.userId))
  for (const id of users) {
    const user = await db.appUser.findUniqueOrThrow({ where: { id } })
    assert.equal(user.email, id + '@example.invalid')
    assert.equal(user.username, 'qa' + id.slice(0,12))
    assert.equal(await db.roster.count({ where: { platformUserId: id } }), 1)
  }
  if (chain) {
    const { rollPostseason } = require('../lib/season-week/rollSeasonWeek')
    await rollPostseason({prisma: db})
    const titles = await db.leagueChampionship.findMany({where:{leagueId}, orderBy:{season:'asc'}})
    console.log('RESULT recovered championships',league.sport,leagueId,titles.map(t=>t.season).join(','),titles.length===2 && titles[0].championUserId===titles[1].championUserId)
  }
  await db.$transaction([
    db.playerWeeklyScore.deleteMany({ where: { playerId: { startsWith: 'test-' + leagueId + '-' } } }),
    db.draftPoolCache.deleteMany({ where: { leagueId } }),
    db.league.delete({ where: { id: leagueId, userId: league.userId } }),
    db.appUser.deleteMany({ where: { id: { in: users }, email: { endsWith: '@example.invalid' } } }),
  ])
  console.log('RESULT reclaimed interrupted fixture', league.sport)
}
async function reclaimPortfolio(anchor){
  assert.equal(E.RAILWAY_SERVICE_NAME,'salary-cap-worker')
  assert.equal(E.CAP_QA_PHONES,'1')
  assert.ok(E.CAP_QA_PANELS)
  const leagues=await db.league.findMany()
  if(!leagues.length)return
  assert.equal(leagues.length,7)
  const owner=leagues.find(l=>l.id===anchor)?.userId
  assert.ok(owner)
  const users=new Set()
  for(const l of leagues){
    assert.equal(l.userId,owner)
    assert.equal(l.name,'QA '+l.sport)
    assert.equal(l.tenantId,'allfantasy')
    assert.equal(l.leagueType,'salary_cap')
    assert.equal(l.platformLeagueId,l.id)
    assert.equal(l.settings?.isTestLeague,true)
    const teams=await db.roster.findMany({where:{leagueId:l.id}})
    assert.equal(teams.length,6)
    for(const t of teams)users.add(t.platformUserId)
  }
  assert.equal(users.size,6)
  assert.ok(users.has(owner))
  for(const id of users){
    const u=await db.appUser.findUniqueOrThrow({where:{id}})
    assert.equal(u.email,id+'@example.invalid')
    assert.equal(u.username,'qa'+id.slice(0,12))
    assert.equal(await db.roster.count({where:{platformUserId:id}}),7)
  }
  await db.$transaction([
    ...leagues.map(l=>db.league.delete({where:{id:l.id,userId:owner}})),
    db.appUser.deleteMany({where:{id:{in:[...users]},email:{endsWith:'@example.invalid'}}})
  ])
  console.log('PANEL reclaimed interrupted test portfolio')
}
async function run() {
  if(E.CAP_QA_PORTFOLIO_ANCHOR)await reclaimPortfolio(E.CAP_QA_PORTFOLIO_ANCHOR)
  if (['sole-NCAAB','sole-NFL'].includes(E.CAP_QA_INTERRUPTED)) {
    const rows = await db.league.findMany({ select: { id: true, sport: true } })
    if (rows.length) {
      assert.equal(rows.length, 1)
      assert.equal(rows[0].sport, E.CAP_QA_INTERRUPTED.slice(5))
      await reclaimFixture(rows[0].id)
    }
  } else if (E.CAP_QA_INTERRUPTED) await reclaimFixture(E.CAP_QA_INTERRUPTED)
  assert.equal(await db.league.count(), 0, 'Dedicated test database must be empty')
  const managers = Array.from({ length: E.CAP_QA_CHAIN==='1'?8:6 }, () => randomUUID())
  const browser = E.CAP_QA_BROWSER === '1' ? await openBrowser() : null
  try {
    const tenantId = 'allfantasy'
    const groups = { ...Object.fromEntries(['SOCCER','NFL','NBA','NHL','MLB','NCAAF','NCAAB'].map(s=>[s,[s]])), pair: ['SOCCER','NBA'], pro: ['MLB','NHL'], college: ['NCAAF','NCAAB'], smoke: ['NFL'], a: ['SOCCER', 'NBA', 'NFL'], b: ['MLB', 'NHL', 'NCAAF', 'NCAAB'] }
    const sports = E.CAP_QA_GROUP ? groups[E.CAP_QA_GROUP] : [...groups.a, ...groups.b]
    assert.ok(Array.isArray(sports) && sports.length > 0)
    await db.appUser.createMany({
      data: managers.map(id => ({ id, email: id + '@example.invalid', username: 'qa' + id.slice(0, 12) })),
    })
    if(E.CAP_QA_CHAIN==='1'){
      assert.equal(E.RAILWAY_SERVICE_NAME,'salary-cap-worker')
      const chain=require('./salary-cap-same-league.cjs')
      for(const sport of sports){
        const continueLeague=async (league,bid,rookieVisit)=>{
            try{await chain({league,db,managers,login,play,bid,rookieVisit})}
            finally{
              await db.playerWeeklyScore.deleteMany({where:{playerId:{startsWith:'test-'+league.id+'-'}}})
              await db.draftPoolCache.deleteMany({where:{leagueId:league.id}})
            }
          }
        if(E.CAP_QA_FULL){
          assert.equal(sports.length,1)
          await require('./salary-cap-staging-phones.cjs')(login,managers[0],[{sport,chain:continueLeague}],browser)
        }else await require('./salary-cap-staging-ui.cjs')({browser,uid:managers[0],login,db,sport,mobile:false,continueLeague})
      }
      return
    }
    if (E.CAP_QA_WIZARD==='1') {
      for (const sport of sports) {
        for (const mobile of [false,true]) {
          await require('./salary-cap-staging-ui.cjs')({browser,db,uid:managers[Number(mobile)],login,sport,mobile})
        }
      }
      return
    }
    // Prepare leagues serially so a calendar sweep cannot race another setup.
    // Resume each generator only after all sports have reached the same boundary.
    const full=E.CAP_QA_FULL
    const phones=E.CAP_QA_PHONES==='1'
    const clockWeek=E.CAP_QA_WEEK==='1'
    if(clockWeek)assert.equal(E.RAILWAY_SERVICE_NAME,'salary-cap-worker')
    const scheduled = E.CAP_QA_SCHEDULE==='1'
    const lifecycle=E.CAP_QA_CONTRACTS==='1'
    const conversion=E.CAP_QA_CONVERSION==='1'
    const interactive=!phones && !clockWeek && !scheduled && !lifecycle && !conversion
    if (scheduled || lifecycle) assert.equal(E.CAP_QA_ACTIONS,'1')
    async function* exerciseSport(sport,mobile=false,rookie=false) {
      const uid = managers[0],
        other = managers[1],
        leagueId = randomUUID(),
        a = randomUUID(),
        b = randomUUID()
      const owners = managers
      const ids = [a, b, randomUUID(), randomUUID(), randomUUID(), randomUUID()]
      const position = { NFL: 'QB', NBA: 'PG', MLB: 'OF', NHL: 'C', NCAAF: 'QB', NCAAB: 'PG', SOCCER: 'FWD' }[
        sport
      ]
      const method = sport === 'NBA' ? 'auction' : sport === 'NFL' ? 'linear' : 'snake'
      const shape = redraftPlayoffShapeFor({ leagueType: 'redraft', sport, leagueSize: 6 })
      const weekly = { sportConfig: { lineupMode: 'weekly' } }
      const createdAt = new Date('2025-01-01')
      try {
        const actions = E.CAP_QA_ACTIONS === '1'
          ? await require('./salary-cap-staging-actions.cjs')({leagueId,owners,ids,sport,position,login}) : null
        if (actions && interactive) await actions.exercise('create',actions.create)
        await db.league.create({
          data: {
            id: leagueId,
            tenantId,
            userId: uid,
            platform: 'allfantasy',
            platformLeagueId: leagueId,
            name: 'QA ' + sport,
            sport,
            season: clockWeek?2026:2031,
            leagueType: conversion?'dynasty':'salary_cap',
            isDynasty: true,
            leagueSize: 6,
            playoffTeams: 4,
            playoffStartWeek: shape?.playoffStartWeek ?? 12,
            playoffWeeksPerRound: 1,
            playoffSeedingRule: 'record_then_points',
            playoffLowerBracket: 'consolation',
            medianGame: false,
            rosterSize: 3,
            settings: {
              ...(shape ? applyPlayoffShapeToSettings(weekly, shape) : weekly),
              isTestLeague: true,
              ...(actions ? {draft_autopick_behavior:'skip',draft_commissioner_force_autopick_enabled:true} : {}),
              simulatedNflRookieClass:
                sport === 'NFL'
                  ? Array.from({ length: 32 }, (_, i) => ({
                      id: 'test-' + leagueId + '-rookie-' + i,
                      name: 'Test ' + i,
                      position,
                      team: 'FA',
                      year: 2032,
                      yearsExp: 0,
                    }))
                  : [],
              capStartYear: clockWeek?2026:2031,
              rosterPositions: [position, 'BN', 'BN'],
              dynasty_rookie_draft_calendar: { autoOpen: true, autoStartDays: 7 },
            },
            status: 'active',
            lifecycleState: conversion?'offseason':'drafting',
          },
        })
        if(!conversion) await db.salaryCapLeagueConfig.create({
          data: {
            leagueId,
            startupCap: 200,
            startupDraftType: 'auction',
            capGrowthPercent: 5,
            auctionHoldback: 0,
            weightedLotteryEnabled: true,
            futureDraftType: method,
          },
        })
        await db.dynastyLeagueConfig.create({
          data: {
            leagueId,
            rookieDraftRounds: 2,
            rookiePickOrderMethod: 'weighted_lottery',
            rookieDraftType: method,
          },
        })
        const { season: prior } = await ensureRedraftSeason(leagueId)
        for (const [idx, id] of ids.entries()) {
          const user = owners[idx],
            p = 'Manager ' + idx
          const rr = await db.redraftRoster.create({
            data: {
              leagueId,
              seasonId: prior.id,
              ownerId: user,
              ownerName: p,
              teamName: p,
            },
          })
          await db.roster.create({
            data: { id, leagueId, platformUserId: user, redraftRosterId: rr.id, playerData: { players: conversion?['test-'+leagueId+'-owned-'+idx]:[] } },
          })
          await db.leagueTeam.create({
            data: {
              leagueId,
              externalId: id,
              platformUserId: user,
              claimedByUserId: user,
              teamName: p,
              ownerName: p,
            },
          })
        }
        if(conversion){
          await require('./salary-cap-staging-ui.cjs').convert({browser,db,uid,leagueId,login,sport,mobile})
          return
        }
        // Begin with one auctioned veteran per team. Each bidder wins the previous manager's nomination.
        const startup = await db.draftSession.create({
          data: {
            leagueId,
            draftType: 'auction',
            rounds: 1,
            teamCount: 6,
            status: 'in_progress',
            timerSeconds: 60,
            auctionBudgetPerTeam: 200,
            sportType: sport,
            createdAt,
            slotOrder: ids.map((rosterId, i) => ({
              rosterId,
              slot: i + 1,
              displayName: 'Manager ' + i,
              userId: owners[i],
            })),
          },
        })
        assert.ok(await auction.initializeAuctionForSession(leagueId))
        for (const [index, id] of ids.entries()) {
          const vet = {
            playerId: 'test-' + leagueId + '-vet-' + index,
            playerName: 'Veteran ' + index,
            position,
            team: 'FA',
          }
          if(full&&!rookie){
            assert.ok((await auction.nominatePlayer(leagueId,vet,id)).success)
            assert.ok((await auction.placeBid(leagueId,ids[1],10,3)).success)
            await db.draftSession.update({where:{id:startup.id},data:{timerEndAt:new Date(Date.now()+3600000)}})
            yield {leagueId,sport,room:startup.id,auction:true,bidder:ids[0]}
            return
          }
          if (actions && interactive) {
            if (index===0) await actions.controls(startup)
            await actions.api(index,'auction/nominate',vet)
            if (index===0) {
              await actions.exercise('over-limit',()=>actions.api(1,'auction/bid',{amount:999,contractYears:3},true))
              await actions.exercise('invalid-term',()=>actions.api(1,'auction/bid',{amount:15,contractYears:99},true))
            }
            if (index===0) {
              await actions.api(1,'auction/bid',{amount:10,contractYears:3})
              await visitRoom(browser,leagueId,startup,uid,sport,2031)
            }
            await actions.api((index+1)%6,'auction/bid',{amount:15+index,contractYears:3})
            await db.draftSession.update({where:{id:startup.id},data:{timerEndAt:new Date(0)}})
            if (index===0) await actions.control('auction_tick')
            else await actions.control('resolve_auction')
            const receipt = await db.playerContract.findFirstOrThrow({where:{leagueId,playerId:vet.playerId}})
            assert.equal(receipt.rosterId,ids[(index+1)%6])
            assert.equal(receipt.salary,15+index)
            if (index===0) {
              await actions.control('undo_pick',{reason:'Verify auction rollback'})
              assert.equal(await db.playerContract.count({where:{leagueId,playerId:vet.playerId}}),0)
              const rolled = await db.draftSession.findUniqueOrThrow({where:{id:startup.id}})
              assert.equal(rolled.auctionState.nominationOrderIndex,0,'wrong nominator on undo')
              assert.equal(rolled.auctionBudgets[ids[1]],200,'missing auction refund')
              await actions.api(0,'auction/nominate',vet)
              await actions.api(1,'auction/bid',{amount:15,contractYears:3})
              await actions.api(0,'auction/resolve',{forceByCommissioner:true})
              console.log('FLOW',sport,'auction-undo PASS')
            }
            continue
          }
          const nom = await auction.nominatePlayer(leagueId, vet, id)
          assert.ok(nom.success, nom.error)
          const winner = ids[(index + 1) % ids.length]
          if(clockWeek && index===0){
            await require('./salary-cap-staging-week.cjs').contest({db,leagueId,owners,ids,login,sport,room:startup})
          }else{
            const bid = await auction.placeBid(leagueId, winner, 15 + index, 3)
            assert.ok(bid.success, bid.error)
          }
          if (interactive && index === 0) await visitRoom(browser, leagueId, startup, uid, sport, 2031)
          await db.draftSession.update({ where: { id: startup.id }, data: { timerEndAt: new Date(0) } })
          const award = await auction.resolveAuctionWin(leagueId)
          assert.ok(award.sold, award.error)
          assert.equal(award.winnerRosterId, winner)
        }
        const veterans = await db.playerContract.findMany({ where: { leagueId, yearSigned: clockWeek?2026:2031 } })
        assert.equal(veterans.length, 6)
        assert.ok(veterans.every((v) => v.yearsTotal === 3))
        console.log('RESULT startup', sport, veterans.length)
        if(phones&&!full){
          yield {leagueId,sport,room:startup.id}
          return
        }
        if(clockWeek){
          await play(db,leagueId,prior.id,owners,position,true)
          await require('./salary-cap-staging-week.cjs').feed(db,sport,leagueId)
          console.log('CAP_WEEK',sport,'ready')
          yield {sport,leagueId,seasonId:prior.id}
          return
        }
        if (actions) {
          await actions.exercise('completed-reset-blocked',()=>actions.control('reset_draft',{},0,true))
          for (const [i,id] of ids.entries()) {
            const record={wins:i+1,losses:9-i,pointsFor:800+20*i}
            await db.leagueTeam.updateMany({where:{leagueId,externalId:id},data:{...record,currentRank:6-i}})
            await db.redraftRoster.updateMany({where:{seasonId:prior.id,ownerId:owners[i]},data:record})
          }
          await db.redraftSeason.update({where:{id:prior.id},data:{status:'complete'}})
          await db.league.update({where:{id:leagueId},data:{status:'complete',lifecycleState:'offseason'}})
        } else await play(db, leagueId, prior.id, owners, position)
        const next = await ensureDynastyNextSeason(leagueId, prior.id)
        const tick = () =>
          openDynastyRookieDraftsOnCalendar({
            now: new Date('2032-10-01'),
            limit: 10,
            actorUserId: uid,
            nativePlatforms: ['allfantasy'],
            resolveWeek: async () => ({ ok: true, phase: 'preseason' }),
          })
        const opened = await tick()
        await tick()
        assert.ok(opened, 'open failed')
        const { getDraftOrderModeAndLotteryConfig } = require('../lib/draft-lottery/lotteryConfigStorage')
        const lottery = (await getDraftOrderModeAndLotteryConfig(leagueId)).lotteryLastResult
        assert.equal(lottery?.slotOrder?.length, 6, JSON.stringify(opened))
        const schedule = await db.leagueSettings.findUniqueOrThrow({ where: { leagueId } })
        const { rosterFp, standardCacheKey } = await resolveDraftPoolCacheContext(leagueId)
        const entries = Array.from({ length: 32 }, (_, i) => ({
          playerId: 'test-' + leagueId + '-rookie-' + i,
          name: 'Test ' + i,
          position,
          team: 'FA',
          isRookie: true,
          adp: i + 1,
        }))
        await db.draftPoolCache.create({
          data: {
            leagueId,
            cacheKey: standardCacheKey,
            sourceFingerprint: rosterFp,
            entryCount: 32,
            sport,
            poolType: 'pro',
            expiresAt: new Date(Date.now() + 3600000),
            payload: { entries, sport, count: 32 },
          },
        })
        if (scheduled) {
          assert.equal(await db.draftSession.count({where:{leagueId,status:'pre_draft'}}),1)
          yield {leagueId,sport}
        } else if (actions && interactive) {
          await db.leagueSettings.update({where:{leagueId},data:{draftDateUtc:new Date(Date.now()-30000)}})
          await actions.exercise('draft-cron',()=>actions.cron('draft-tick'))
        }
        const t = actions && !lifecycle && !full ? {started:'cron'} : await startScheduledDynastyDrafts(schedule.draftDateUtc)
        const rooms = await db.draftSession.findMany({ where: { leagueId, draftModeLabel: 'rookie' } })
        console.log('RESULT', sport, rooms.length, rooms[0]?.draftType, rooms[0]?.status, t.started)
        assert.equal(rooms.length, 1, JSON.stringify(opened))
        assert.equal(rooms[0].status, 'in_progress')
        assert.equal(rooms[0].draftType, method)
        const room = rooms[0]
        assert.deepEqual(
          room.slotOrder.map((s) => s.rosterId),
          lottery.slotOrder.map((s) => s.rosterId),
        )
        assert.deepEqual(lottery.lotteryDraws.map((d) => d.rosterId).sort(), ids.slice(0, 2).sort())
        if (actions && interactive) {
          await actions.exercise('reset-and-restart',async()=>{
            await actions.control('reset_draft')
            const before = await db.draftSession.findUniqueOrThrow({where:{id:room.id}})
            assert.equal(before.status,'pre_draft')
            await actions.control('start')
            const after = await db.draftSession.findUniqueOrThrow({where:{id:room.id}})
            assert.equal(after.status,'in_progress')
          })
          await actions.controls(room)
        }
        if(full){
          await db.draftSession.update({where:{id:room.id},data:{timerEndAt:new Date(Date.now()+3600000)}})
          yield {leagueId,sport,room:room.id,auction:method==='auction',rookie:true}
          return
        }
        if (interactive) await visitRoom(browser, leagueId, room, uid, sport, 2032)
        const read = () => db.draftSession.findUniqueOrThrow({ where: { id: room.id }, include: { picks: true } })
        for (let i = 0; i < room.rounds * room.teamCount; i++) {
          const current = await read()
          const slot =
            method === 'auction'
              ? current.auctionState.nominationOrderIndex
              : method === 'snake' && Math.floor(i / 6) % 2
                ? 5 - (i % 6)
                : i % 6
          const rosterId = room.slotOrder[slot].rosterId
          const player = { playerName: entries[i].name, playerId: entries[i].playerId, position, team: 'FA' }
          if (actions && interactive) {
            const idx=ids.indexOf(rosterId)
            if (method==='auction') {
              await actions.api(idx,'auction/nominate',player)
              await actions.control('resolve_auction')
            } else {
              const payload={...player,rosterId,expectedOverall:i+1}
              if (!i) await actions.exercise('wrong-owner',()=>actions.api((idx+1)%6,'pick',payload,true))
              if (!i) {
                const rollback = async () => {
                  await actions.control('undo_pick',{reason:'Verify draft pick correction'})
                  assert.equal((await read()).picks.length,0)
                  assert.equal(await db.playerContract.count({where:{leagueId,yearSigned:2032}}),0,'orphaned contract')
                }
                await actions.exercise('manager-skip-blocked',()=>actions.api(idx,'pick',
                  {playerName:'(Skipped)',position:'SKIP',rosterId,expectedOverall:1},true))
                await actions.exercise('skip-undo',async()=>{
                  await actions.control('skip_pick')
                  await rollback()
                })
                await actions.exercise('force-undo',async()=>{
                  await actions.control('force_autopick',payload)
                  await rollback()
                })
                await actions.api(idx,'pick',payload)
                await rollback()
                console.log('FLOW',sport,'rookie-undo PASS')
              }
              await actions.api(idx,'pick',payload)
              if (!i) await actions.exercise('stale-pick',()=>actions.api(idx,'pick',payload,true))
            }
            continue
          }
          const check = (r) => assert.equal(r.success, true, JSON.stringify(r).slice(0, 220))
          if (method === 'auction') {
            check(await auction.nominatePlayer(leagueId, player, rosterId))
            await db.draftSession.update({ where: { id: room.id }, data: { timerEndAt: new Date(0) } })
            const sale = await auction.resolveAuctionWin(leagueId)
            check(sale)
            assert.ok(sale.sold)
          } else
            check(
              await submitPick({
                leagueId,
                ...player,
                rosterId,
                source: 'user',
                madeByUserId: owners[ids.indexOf(rosterId)],
                expectedOverall: i + 1,
              }),
            )
        }
        const done = await read()
        assert.equal(done.status, 'completed')
        const contracts = await db.playerContract.findMany({ where: { leagueId } })
        assert.equal(contracts.length, done.picks.length + veterans.length)
        assert.ok(contracts.every((c) => c.salary > 0 && c.yearsTotal > 0))
        // Check every slot against the persisted contract, then query the same roster through both readers.
        assert.equal(next.season, 2032)
        for (const pick of done.picks) {
          const contract = contracts.find((c) => c.playerId === pick.playerId)
          assert.ok(contract, 'missing contract at ' + pick.overall)
          assert.equal(contract.yearSigned, next.season)
          assert.equal(contract.rosterId, pick.rosterId)
        }
        if (lifecycle) {
          await require('./salary-cap-staging-contracts.cjs')({browser,leagueId,owners,ids,sport,db,login})
          return
        }
        if (scheduled) {
          yield await actions.waivers(entries,true)
          return
        }
        const { buildSalaryCapContextForChimmy } = require('../lib/salary-cap/ai/salaryCapContextForChimmy')
        const { prepareProposalCap } = require('../lib/trade-value-console/proposalCap')
        const mine = contracts.filter((c) => c.rosterId === a)
        const theirs = contracts.filter((c) => c.rosterId === b)
        assert.equal(mine.length, 3)
        assert.equal(theirs.length, 3)
        const context = await buildSalaryCapContextForChimmy(leagueId, uid, 'What contracts are on my roster?')
        assert.ok(
          context.includes('League cap year: 2032') && context.includes('$210'),
          'Chimmy cap year or growth mismatch',
        )
        for (const c of mine) {
          assert.ok(
            context.includes(
              JSON.stringify({
                player: c.playerName ?? c.playerId,
                salary: c.salary,
                seasonsLeftIncludingCurrent: c.yearsTotal - (next.season - c.yearSigned),
                lastSeason: c.yearSigned + c.yearsTotal - 1,
                onYourRoster: true,
                status: c.status,
              }),
            ),
            'Chimmy contract mismatch',
          )
        }
        const review = await prepareProposalCap({
          leagueId,
          userId: uid,
          opponentTeamExternalId: b,
          requiresCap: true,
        })
        const swap = await review(
          [{ kind: 'player', playerId: mine[0].playerId }],
          [{ kind: 'player', playerId: theirs[0].playerId }],
        )
        const impact = swap.impact?.years?.[0]
        assert.ok(impact, 'OS cap result unavailable: ' + swap.status)
        assert.equal(impact.fromCapHit, mine[1].salary + mine[2].salary + theirs[0].salary)
        assert.equal(impact.toCapHit, theirs[1].salary + theirs[2].salary + mine[0].salary)
        // Exercise the actual outbox consumers before deleting this fixture's league.
        const { PrismaOutboxStore, OutboxRelay, inProcessEventBus, createPrismaAuditFeedConsumer } = require('../lib/events')
        const { createIntelligenceSnapshotConsumer } = require('../lib/intelligence/projections/snapshotProjection')
        const relay = new OutboxRelay(new PrismaOutboxStore(db), {
          consumers: [createPrismaAuditFeedConsumer(db), createIntelligenceSnapshotConsumer(db)],
          bus: inProcessEventBus, batchSize: 100, workerId: 'cap-rehearsal-' + leagueId,
        })
        await relay.run({ intervalMs: 50, maxBatches: 10 })
        for (const session of [startup, room]) {
          const event = await db.domainEvent.findUnique({ where: { idempotencyKey: 'draft.completed:' + session.id } })
          assert.equal(event?.leagueId, leagueId, 'missing ' + session.draftType + ' OS event')
          const where = { eventId: event.eventId }
          assert.equal((await db.eventOutbox.findUniqueOrThrow({ where })).status, 'dispatched')
          assert.equal((await db.auditFeedEntry.findUniqueOrThrow({ where })).leagueId, leagueId)
        }
        console.log('RESULT Chimmy and OS', sport, impact.fromCapHit, impact.toCapHit)
        console.log('RESULT contracts', sport, contracts.length)
        if (actions) {
          await actions.exercise('complete-retry', async () => {
            const count = await db.playerContract.count({where:{leagueId}})
            // Once the draft finishes, the league leaves the draft phase.
            const rejected = await actions.control('complete',{},0,true)
            assert.equal(rejected.code,'LIFECYCLE_BLOCKED')
            assert.equal(await db.playerContract.count({where:{leagueId}}),count)
          })
          await actions.exercise('finished-room-guards', async () => {
            await actions.control('forfeit_pick',{rosterId:ids[0],round:1,reason:'closed room'},0,true)
            await actions.control('undo_pick',{reason:'closed room'},0,true)
            await actions.control('reset_draft',{},0,true)
          })
          if (E.CAP_QA_LIVE==='1' && (!E.CAP_QA_LIVE_SPORTS || E.CAP_QA_LIVE_SPORTS.split(',').includes(sport))) await actions.exercise('live',actions.live)
          await actions.exercise('trade',()=>actions.trade(mine,theirs))
          await actions.exercise('waivers',()=>actions.waivers(entries))
          await actions.exercise('week-cron',()=>actions.cron('season-week-roll'))
          await actions.exercise('next-draft-guard',()=>actions.control('create_next_draft',{},0,true))
          await actions.exercise('next-room-and-forfeit',async()=>{
            await db.redraftSeason.update({where:{id:next.id},data:{status:'complete'}})
            await db.league.update({where:{id:leagueId},data:{status:'complete',lifecycleState:'offseason'}})
            const created = await actions.control('create_next_draft')
            assert.equal(created.nextDraft.season,2033)
            const third = await db.draftSession.findUniqueOrThrow({where:{id:created.session.id}})
            assert.equal(third.draftType,method)
            assert.equal(third.status,'pre_draft')
            await actions.control('complete',{},0,true)
            const penalty = {rosterId:ids[0],round:1,reason:'Commissioner penalty'}
            if(method==='auction') {
              const blocked = await actions.control('forfeit_pick',penalty,0,true)
              assert.equal(blocked.code,'AUCTION')
            } else {
              const result = await actions.control('forfeit_pick',penalty)
              assert.ok(result.overall>=1 && result.overall<=6)
              assert.equal(await db.futureDraftPick.count({where:{leagueId,originalRosterId:ids[0],
                usedInDraftSessionId:third.id,round:1,status:'forfeited'}}),1)
            }
            assert.equal(await db.playerContract.count({where:{leagueId,yearSigned:2033}}),0)
          })
        } else await play(db, leagueId, next.id, owners, position)
      } catch (e) {
        process.exitCode = 1
        console.log(
          'RESULT ERROR',
          sport,
          e.code,
          String(e.message).trim().split('\n')[0].slice(0, 160),
          e.cause?.code, e.stack?.split('\n').find(s => s.includes('scripts/salary-cap-'))?.trim(),
        )
      } finally {
        if(clockWeek)await db.sportsGame.deleteMany({where:{externalId:leagueId,source:'cap-week-qa'}})
        await db.playerWeeklyScore.deleteMany({ where: { playerId: { startsWith: 'test-' + leagueId + '-' } } })
        await db.draftPoolCache.deleteMany({ where: { leagueId } })
        await db.league.deleteMany({ where: { id: leagueId, tenantId, userId: uid } })
      }
    }
    const fixtures = sports.flatMap(sport=>full?[exerciseSport(sport),exerciseSport(sport,false,true)]:conversion
      ? [exerciseSport(sport,false),exerciseSport(sport,true)] : [exerciseSport(sport)])
    try {
      const drafts=[]
      for (const fixture of fixtures) {
        const step=await fixture.next()
        if(clockWeek||phones){
          if(!step.done)drafts.push(step.value)
        }else if (scheduled) {
          assert.ok(!step.done,'Could not prepare draft')
          drafts.push(step.value)
        } else assert.ok(step.done)
      }
      if(full)assert.equal(drafts.length,2*sports.length)
      if(phones)return await require('./salary-cap-staging-phones.cjs')(login,managers[0],drafts,browser)
      if(clockWeek)return await require('./salary-cap-staging-week.cjs').observe(db,drafts)
      if (!scheduled) return
      const waitFor = async (kind, checks, maxSeconds) => {
        const until=Date.now()+maxSeconds*1000
        for (const {sport,ready} of checks) {
          while (!await ready()) {
            assert.ok(Date.now()<until,kind+' timed out for '+sport)
            await new Promise(resolve=>setTimeout(resolve,1500))
          }
          console.log('CAP_DUE',kind,sport,'PASS',new Date().toISOString())
        }
      }
      const leagueIds=drafts.map(d=>d.leagueId)
      const due=new Date(Date.now()+2000)
      console.log('CAP_DUE scheduling',drafts.length,'drafts',due.toISOString())
      await db.leagueSettings.updateMany({where:{leagueId:{in:leagueIds}},data:{draftDateUtc:due}})
      await waitFor('draft',drafts.map(({sport,leagueId})=>({sport,ready:async()=>
        (await db.draftSession.count({where:{leagueId,draftModeLabel:'rookie',status:'in_progress'}}))===1})),100)
      const claims=[]
      for(const fixture of fixtures){
        const claim=await fixture.next()
        assert.ok(!claim.done,'Could not prepare waiver')
        claims.push(claim.value)
      }
      const nextRunAt=new Date(Date.now()+2000)
      console.log('CAP_DUE scheduling',claims.length,'waivers',nextRunAt.toISOString())
      await db.leagueWaiverState.updateMany({where:{leagueId:{in:leagueIds}},data:{nextRunAt}})
      await waitFor('waivers',claims,360)
    } finally {
      for (const fixture of fixtures) await fixture.return()
    }
  } finally {
    await browser?.close()
    await db.appUser.deleteMany({ where: { id: { in: managers }, email: { endsWith: '@example.invalid' } } })
  }
}
run()
  .then(() => process.exit(process.exitCode || 0))
  .catch((e) => {
    console.error('RESULT', e.code, e.name, String(e.message).split('\n')[0].slice(0, 140), e.cause?.code)
    process.exit(1)
  })
