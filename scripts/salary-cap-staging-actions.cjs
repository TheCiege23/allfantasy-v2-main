// Private staging exercises only. The parent script owns and removes every synthetic user.
const assert = require('node:assert/strict')
const { prisma: db } = require('../lib/prisma')
const E = process.env
assert.equal(E.RAILWAY_ENVIRONMENT_ID, 'f0c7fa84-c1a7-4e5e-803c-f4daaf15439d')
assert.equal(E.RAILWAY_SERVICE_NAME, 'salary-cap-worker')
const log = (...args) => console.log('FLOW', ...args)
module.exports = async function actions({ leagueId, owners, ids, sport, position, login }) {
  const clients = new Map()
  const league = '/api/leagues/' + leagueId
  const draft = league + '/draft/'
  async function call(idx, path, body, method = 'POST', negative = false) {
    assert.ok(owners[idx])
    if (!clients.has(idx)) clients.set(idx, (await login(owners[idx])).request)
    const res = await clients.get(idx)(path, {
      method, headers: { 'content-type': 'application/json' },
      ...(body != null ? { body: JSON.stringify(body) } : {}),
    })
    const data = await res.json().catch(() => null)
    const good = negative ? [400,403,409,422].includes(res.status) : res.ok && data && !data.error
    if (!good) {
      const reason = String(data?.code || data?.errors?.[0]?.message || data?.error || 'unexpected response')
        .split('\n')[0].replace(/https?:\S+/g,'[url]').slice(0,105)
      throw Error((body?.action || path.split('/').pop()) + ' ' + res.status + ' ' + reason)
    }
    return data
  }
  async function exercise(name, fn) {
    try { await fn(); log(sport, name, 'PASS') }
    catch (e) {
      process.exitCode = 1
      log(sport, name, 'FAIL', e.code || '', String(e.message).trim().split('\n')[0].slice(0,135))
    }
  }
  const control = (action, extra = {}, idx = 0, denied = false) =>
    call(idx, draft + 'controls', { action, ...extra }, 'POST', denied)
  const api = (idx, route, body, denied = false) => call(idx, draft + route, body, 'POST', denied)
  async function cron(route) {
    assert.ok(E.CRON_SECRET)
    const path = '/api/cron/' + route.split('?')[0]
    const fast = route !== 'season-week-roll'
    const args = [fast ? 'scripts/cron-fast-tier-loop.mjs' : 'scripts/cron-dispatch.mjs', '--path', path]
    if (fast) {
      if (E.CAP_QA_ROOMS!=='1' && route==='draft-tick' && (sport==='NFL'||sport==='NHL')) args.push('--window-minutes','1.1')
      else args.push('--once')
    }
    const { stdout } = await require('node:util').promisify(require('node:child_process').execFile)(
      process.execPath, args, { timeout: 120000, env: { PATH:E.PATH, CRON_SECRET:E.CRON_SECRET,
        APP_URL:'http://salary-cap-web.railway.internal:3000' } })
    const fires = (stdout.match(/\bOK\s+\/api\/cron\/draft-tick/g)||[]).length
    if (args.includes('--window-minutes')) assert.ok(fires>=2,'draft heartbeat did not repeat')
    if (fires) log(sport,'draft ticks',fires)
    assert.ok(stdout.includes(path) && /\bOK\b/i.test(stdout), 'scheduler did not confirm ' + path)
  }
  async function create() {
    const options = require('../lib/league-creation/options-catalog')
    const catalog = await options.getLeagueCreateOptionsCatalog()
    const presets = options.getAllowedScoringPresetsFromCatalog(catalog, 'salary_cap', sport)
    const counts = options.getAllowedTeamCountsFromCatalog(catalog, 'salary_cap', sport)
    const name = 'QA Cap ' + sport + ' ' + leagueId.slice(0,8)
    try {
      const created = await call(0, '/api/leagues', { concept: 'salary_cap', sport, leagueName: name, soccerPipeline: sport === 'SOCCER' ? 'euro' : undefined,
        scoringPreset: presets.find(x => /points|half_ppr/.test(x)) || presets[0], teamCount: counts.includes(8) ? 8 : counts[0] })
      const id = created.league.id
      const l = await db.league.findUniqueOrThrow({ where: { id } })
      assert.ok(l.isDynasty && l.leagueType === 'salary_cap' && l.sport === sport, 'wrong league type')
      const config = await db.salaryCapLeagueConfig.findUniqueOrThrow({ where: { leagueId: id } })
      assert.equal(config.startupDraftType, 'auction')
      assert.ok(config.startupCap > 0)
      const session = await db.draftSession.findFirst({ where: { leagueId: id } })
      if (session) assert.equal(session.draftType, 'auction')
    } finally {
      await db.league.deleteMany({ where: { name, userId: owners[0], id: { not: leagueId } } })
    }
  }
  async function controls(room) {
    const status = async () => (await db.draftSession.findUniqueOrThrow({ where: { id: room.id } })).status
    await exercise('commissioner-only', () => control('pause', {}, 1, true))
    await exercise('timer-limits', () => control('set_timer_seconds', { seconds: -1 }, 0, true))
    await exercise('timer', () => control('set_timer_seconds', { seconds: 90 }))
    await exercise('pause-resume', async () => {
      await control('pause')
      assert.equal(await status(), 'paused')
      await control('resume')
      assert.equal(await status(), 'in_progress')
    })
    await exercise('mode-ticks',async()=>{
      await control('slow_tick')
      await control('keeper_tick')
    })
    await exercise('swap-and-restore',async()=>{
      await control('swap_manager',{fromSlot:2,toSlot:3})
      await control('swap_manager',{fromSlot:2,toSlot:3})
    })
    await exercise('undo-requires-reason',()=>control('undo_pick',{},0,true))
    await exercise('reset-clock', () => control('reset_timer'))
    await exercise('queue', async () => {
      const items = [0,1].map(i => ({ playerId: 'test-' + leagueId + '-rookie-' + i, playerName: 'Test ' + i, position, team: 'FA' }))
      for (const queue of [items, [...items].reverse(), []]) {
        await call(0, draft + 'queue', { queue }, 'PUT')
        const found = await call(0, draft + 'queue', null, 'GET')
        assert.deepEqual((found.queue ?? found.order).map(x=>x.playerId),queue.map(x=>x.playerId))
      }
    })
  }
  async function trade(mine, theirs) {
    const left = mine.find(c=>c.yearSigned===2031), right = theirs.find(c=>c.yearSigned===2031)
    const item = (c,toRosterId) => ({ itemType: 'player', itemReference: c.playerId, fromRosterId: c.rosterId, toRosterId })
    const proposal = await call(0, league + '/trades', { proposerRosterId: ids[0], receiverRosterId: ids[1],
      assets: [item(left,ids[1]),item(right,ids[0])] })
    assert.ok(proposal.tradeId)
    const path = league + '/trades/' + proposal.tradeId
    await call(1, path + '/accept', {})
    const get = () => db.playerContract.findMany({ where: { leagueId, id: { in: [left.id,right.id] } } })
    if ((await get()).some(c=>c.id===left.id && c.rosterId===ids[0])) await call(0,path+'/process',{})
    const moved = await get()
    assert.ok(moved.some(c=>c.id===left.id && c.rosterId===ids[1] && c.salary===left.salary))
    assert.ok(moved.some(c=>c.id===right.id && c.rosterId===ids[0] && c.salary===right.salary))
  }
  async function waivers(entries,scheduled=false) {
    const add = entries.at(-1)
    const existing = await db.playerContract.findFirstOrThrow({ where: { leagueId, rosterId: ids[2], yearSigned: 2032 } })
    const base = '/api/waiver-wire/leagues/' + leagueId
    if(scheduled){
      // Several sports default to immediate free agency. Use a pending FAAB
      // claim so a successful signing proves a scheduled sweep was required.
      const {upsertLeagueWaiverSettings}=require('../lib/waiver-wire/settings-service')
      await upsertLeagueWaiverSettings(leagueId,{waiverType:'faab',faabBudget:100,instantFaAfterClear:false})
    }
    const submitted=await call(2,base+'/claims',{ addPlayerId:add.playerId,dropPlayerId:existing.playerId,
      faabBid: 1, metadata: { playerName:add.name,position,team:'FA' } })
    const due = new Date(Date.now()+(scheduled?3600000:-60000))
    await db.leagueWaiverState.upsert({ where: { leagueId }, create: { leagueId, nextRunAt:due }, update:{nextRunAt:due} })
    if (scheduled) {
      assert.equal(submitted.fcfsProcessedImmediately,false)
      assert.equal(submitted.claim.status,'pending')
      const where={leagueId,playerId:add.playerId}
      assert.equal(await db.playerContract.count({where}),0)
      return {sport,ready:async()=>{
        const deal=await db.playerContract.findFirst({where})
        if(!deal) return false
        const processed=await db.waiverClaim.findUniqueOrThrow({where:{id:submitted.claim.id}})
        assert.notEqual(processed.status,'pending')
        assert.ok(deal.rosterId===ids[2] && deal.salary>0 && deal.yearsTotal>0,'wrong waiver terms')
        return true
      }}
    }
    await cron('waivers?leagueId='+leagueId)
    const claim = await db.waiverClaim.findFirst({ where:{ leagueId,addPlayerId:add.playerId } })
    const signed = await db.playerContract.findFirst({where:{leagueId,playerId:add.playerId}})
    assert.ok(signed && signed.rosterId===ids[2] && signed.salary>0 && signed.yearsTotal>0,'waiver status '+claim?.status)
  }
  async function live(expected=210) {
    if (!clients.has(0)) clients.set(0,(await login(owners[0])).request)
    assert.equal(E.CAP_QA_LIVE, '1')
    const userId = owners[0]
    await db.userTokenBalance.upsert({where:{userId},create:{userId,balance:100},update:{balance:100}})
    const body = new FormData()
    body.set('message','For my '+sport+' salary cap dynasty league, explain in two sentences how our cap growth affects keeping veterans versus rookies. Include the current base cap amount before rollover from my settings.')
    body.set('leagueId',leagueId)
    body.set('sport',sport)
    const requestId = require('node:crypto').randomUUID()
    body.set('requestId', requestId)
    const send = async () => {
      const res = await clients.get(0)('/api/chat/chimmy',{method:'POST',body,
        headers:{'x-chimmy-request-id':requestId},signal:AbortSignal.timeout(100000)})
      return {res,data:await res.json().catch(()=>null)}
    }
    let {res,data}=await send()
    if (res.status===409 && data?.code==='token_confirmation_required') {
      const preview=data.analysisPreview
      assert.ok(preview?.canUnlock && preview.quote && preview.tokenCost<=100,'invalid test quote')
      body.set('confirmTokenSpend','true')
      body.set('tokenQuote',preview.quote)
      ;({res,data}=await send())
    }
    const providers = data?.meta?.providerStatus ?? {}
    const text = String(data?.response || '')
    log(sport,'provider',res.status,JSON.stringify(providers).slice(0,140),String(data?.code||data?.source||'').slice(0,45),text.length,
      data?.meta?.leagueGrounding?.leagueId===leagueId,text.includes(String(expected)))
    assert.ok(res.ok && data?.meta?.leagueGrounding?.leagueId===leagueId && text.length>30 && Object.values(providers).some(x=>/^(ok|success|completed|available|used)$/i.test(String(x))) && text.includes(String(expected)),'no verified live cap reply')
    return text
  }
  return { api, control, cron, controls, exercise, create, trade, waivers, live }
}
