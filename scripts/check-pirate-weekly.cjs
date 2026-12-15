// Run through check-pirate-pilot.cjs <scores> replay <projections> --weekly-deck.
// Uses the local build for authentication and mutations, plus the current dashboard reader.
const assert = require('node:assert/strict')
const { chromium } = require('@playwright/test')
const { bundle } = require('./check-pirate-dialogs.cjs')
const base = 'http://127.0.0.1:39287'
let browser, assets
const widths = [390, 320, 540, 768, 1366, 412, 1024]
async function open(leagueId, team, run) {
  const source = new URL(process.env.PIRATE_LOCAL_TEST_DATABASE_URL)
  assert.equal(source.host, '127.0.0.1:57942')
  assert.equal(source.username, 'pirateqa')
  assert.match(source.pathname, /^\/pirate_pilot_\d+$/)
  assert.equal(process.env.NEXTAUTH_URL, base)
  assert.equal(process.env.DIRECT_URL, source.href)
  const { prisma } = require('../lib/prisma.ts')
  assert.equal((await prisma.$queryRawUnsafe('SELECT current_database() AS name'))[0].name, source.pathname.slice(1))
  const { getPirateDashboard } = require('../lib/pirate/service.ts')
  assets ??= await bundle(leagueId, true)
  browser ??= await chromium.launch()
  const width = widths[team.index % widths.length]
  const context = await browser.newContext({
    storageState: await team.api.storageState(), viewport: {width,height:880},
    serviceWorkers:'block', reducedMotion:'reduce', hasTouch: width < 900, isMobile:width < 600,
  })
  const path = '/api/leagues/' + leagueId + '/pirate'
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(45000)
  try {
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url())
      if (url.origin !== base) return route.abort()
      if (url.pathname === '/weekly') return route.fulfill({contentType:'text/html',body:
        '<!doctype html><html data-mode="dark"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/weekly.css"><body style="background:#091422;color:white"><main id="root"></main><script>window.pilotCommissioner='+ (team.index === 0) +'</script><script src="/weekly.js"></script></body></html>'})
      if (url.pathname === '/weekly.css') return route.fulfill({contentType:'text/css',body:assets.css})
      if (url.pathname === '/weekly.js') return route.fulfill({contentType:'application/javascript',body:assets.js})
      if (url.pathname !== path && !url.pathname.startsWith(path+'/')) return route.abort()
      if (req.method()==='GET' && url.pathname===path && !url.search) {
        try {
          const response = await route.fetch({maxRedirects:0})
          assert.equal(response.status(),200)
          assert.equal((await response.json()).myRosterId,team.id)
          const board = await getPirateDashboard(leagueId,team.userId,prisma)
          assert.equal(board.myRosterId,team.id)
          return await route.fulfill({json:board})
        } catch(e) {
          if (!page.isClosed()) errors.push(e.message)
          return route.abort().catch(()=>{})
        }
      }
      return route.continue()
    })
    const week = page.waitForResponse(r => r.url().endsWith('?view=week'))
    await page.goto(base+'/weekly')
    const info = await (await week).json()
    assert.equal(info.previousChampion.championName,'Pilot Champion')
    async function save(button, suffix) {
      const [response] = await Promise.all([page.waitForResponse(r=>r.request().method()==='POST' && r.url()===base+path+suffix),button.click()])
      const body = await response.json()
      assert.equal(response.status(),200,body.error)
      await page.locator('.pr-ok').first().waitFor()
      return body
    }
    async function deck() {
      await page.getByText('Open Pirate Deck',{exact:true}).click()
      const el=page.getByRole('region',{name:'Weekly command center'})
      await el.waitFor()
      assert.equal(await el.locator('.pw-ops').count(),team.index===0?1:0)
      assert.equal(await page.locator('.pr-dialog-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'dialog overflow '+width)
      return el
    }
    await run({page, info, save, deck})
    assert.deepEqual(errors,[])
  } catch (e) {
    console.error('Weekly rehearsal failed at Crew',team.index+1,width,errors.slice(0,2))
    throw e
  } finally { await context.close() }
}
async function protectAll(id, teams) {
  for (const team of teams) {
    await open(id,team,async ({page, info,save,deck})=>{
      assert.equal(info.action.label,'Protect your players')
      await page.getByText('Skip tour',{exact:true}).click()
      const picker=page.getByTestId('pirate-protection-deck')
      const rows=picker.locator('.pr-protection-options button')
      assert.equal(await rows.count(),4)
      await picker.locator('.pw-advice summary').click()
      await picker.getByText('Replace selection with these picks').click()
      assert.equal(await picker.locator('[aria-pressed=true]').count(),2)
      const own=(await team.api.get('/api/leagues/'+id+'/pirate').then(r=>r.json()))
      assert.equal(own.protections.length,0)
      const roster=own.rosters.find(t=>t.id===team.id)
      for (const p of roster.players) {
        const row=rows.filter({hasText:p.playerName})
        if ((await row.getAttribute('aria-pressed')==='true') && ![team.ids[0],team.ids[3]].includes(p.playerId)) await row.click()
      }
      for (const pid of [team.ids[0],team.ids[3]]) {
        const row=rows.filter({hasText:roster.players.find(p=>p.playerId===pid).playerName})
        if(await row.getAttribute('aria-pressed')!=='true') await row.click()
      }
      await save(picker.getByText('Save locks',{exact:true}),'/protections')
      await page.reload()
      const weekly=await deck()
      await weekly.getByText('You’re ready for Week 13',{exact:true}).waitFor()
      assert.match(await weekly.locator('.pw-score').innerText(),new RegExp('Crew '+(14-team.index)+'\\b'))
      assert.equal(await weekly.getByText('How to play').count(),1)
      assert.equal(await picker.locator('[aria-pressed=true]').count(),2)
    })
    console.log('Weekly screen saved and reloaded Crew',team.index+1)
  }
}
async function steal(id,claim,w,l,index) {
  const suffix='/claims/'+claim.id, exchange=index===1
  await open(id,w,async ({page,save})=>{
    const card=page.getByTestId('pirate-claim-'+claim.id)
    await card.waitFor()
    assert.equal(await card.locator('.pr-claim-option').count(),4)
    assert.equal(await card.locator('.pr-claim-option:disabled').count(),2)
    const name=(await w.api.get('/api/leagues/'+id+'/pirate').then(r=>r.json())).rosters.find(t=>t.id===l.id).players.find(p=>p.playerId===l.ids[1]).playerName
    await card.locator('.pr-claim-option').filter({hasText:name}).click()
    if(exchange) await card.getByLabel('Optional player offered in return').selectOption(w.ids[w.returnIndex])
    await card.locator('.pw-impact').waitFor()
    assert.match(await card.locator('.pw-impact').innerText(),exchange?/Roster 4 \/ 4/:/Roster 5 \/ 4/)
    const result=await save(card.getByText('Send claim',{exact:true}),suffix)
    assert.equal(result.claim.status,'pending')
    assert.equal(result.claim.playerId,l.ids[1])
  })
  await open(id,l,async ({page,save})=>{
    const card=page.getByTestId('pirate-claim-'+claim.id)
    const response=card.getByRole('button',{name:exchange?'Accept trade':'Accept claim'})
    await response.waitFor()
    if(index<2) assert.equal((await save(response,suffix)).claim.status,'transferred')
  })
  console.log('Steal preview, submission and loser response screen',index+1)
}
async function review(id,teams) {
  for (const team of teams.slice(0,2)) await open(id,team,async ({page,deck})=>{
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    const weekly=await deck()
    if(!team.index) {
      await weekly.locator('.pw-ops summary').click()
      assert.equal(await weekly.locator('.pw-team').count(),13)
      assert.equal(await weekly.locator('.pw-ops>button').count(),0)
    }
  })
  console.log('Commissioner balance and manager access verified')
}
module.exports={protectAll,steal,review,close:async()=>browser?.close()}
