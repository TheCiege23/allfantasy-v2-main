// Current client controls, real authenticated loopback API. This does not replace
// the pilot's separate checks of the full built invitation and reminder pages.
const assert = require('node:assert/strict')
const { chromium } = require('@playwright/test')
const { bundle } = require('./check-pirate-dialogs.cjs')

const base = 'http://127.0.0.1:39287'
async function withManager(leagueId, manager, run) {
  const source = new URL(process.env.PIRATE_LOCAL_TEST_DATABASE_URL)
  assert.equal(source.host, '127.0.0.1:57942')
  assert.match(source.pathname, /^\/pirate_pilot(?:_\d+)?$/)
  // Prisma may append connection pool settings after the pilot checks the source.
  const active = new URL(process.env.DATABASE_URL)
  for (const key of ['connection_limit', 'pool_timeout']) active.searchParams.delete(key)
  assert(active.href === source.href && process.env.DIRECT_URL === source.href, 'Unexpected test database')
  assert.equal(process.env.NEXTAUTH_URL, base)
  const assets = await bundle(leagueId)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({
      storageState: await manager.api.storageState(),
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      serviceWorkers: 'block', reducedMotion: 'reduce',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const path = '/api/leagues/' + encodeURIComponent(leagueId) + '/pirate'
    const errors = []
    const posts = []
    page.on('pageerror', e => errors.push(e.name))
    await context.route('**/*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== base) return route.abort()
      if (url.pathname === '/pilot-controls') return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html data-mode="dark"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/pilot.css"><body><main id="root"></main><script src="/pilot.js"></script></body></html>',
      })
      if (url.pathname === '/pilot.css') return route.fulfill({ contentType: 'text/css', body: assets.css })
      if (url.pathname === '/pilot.js') return route.fulfill({ contentType: 'application/javascript', body: assets.js })
      if (url.pathname !== path && !url.pathname.startsWith(path + '/')) return route.abort()
      if (request.method() === 'POST') posts.push(request.postDataJSON())
      return route.continue()
    })
    const board = page.waitForResponse(r => r.url() === base + path)
    await page.goto(base + '/pilot-controls')
    // Do not click the launcher. The weekly prompt must open on its own.
    await page.getByRole('dialog').waitFor()
    const data = await (await board).json()
    assert.equal(data.myRosterId, manager.id)
    async function submit(button, suffix) {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && r.url() === base + path + suffix),
        button.click(),
      ])
      assert.equal(response.status(), 200)
      return response.json()
    }
    await run({ page, data, submit, posts, path })
    assert.equal(posts.length, 1)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

async function protect(leagueId, manager) {
  await withManager(leagueId, manager, async ({ page, data, submit, posts, path }) => {
    const roster = data.rosters.find(team => team.id === manager.id)
    const picks = [manager.ids[0], manager.ids[3]]
    const deck = page.getByTestId('pirate-protection-deck')
    const rows = deck.locator('.pr-protection-options button')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 4)
    for (const id of picks) {
      const player = roster.players.find(p => p.playerId === id)
      await deck.getByRole('button', { name: 'Lock ' + player.playerName, exact: true }).click()
    }
    await submit(deck.getByRole('button', { name: 'Save locks' }), '/protections')
    assert.deepEqual([...posts[0].playerIds].sort(), picks.sort())
    const week = page.waitForResponse(r => r.url().endsWith(path + '?view=week'))
    await page.reload()
    assert.equal((await (await week).json()).action, null)
    await page.getByRole('button', { name: 'Protect players', exact: true }).click()
    await deck.locator('[aria-pressed=true]').first().waitFor()
    assert.equal(await deck.locator('[aria-pressed=true]').count(), 2)
    for (const id of picks) {
      const name = roster.players.find(p => p.playerId === id).playerName
      assert.equal(await deck.getByRole('button', { name: 'Unlock ' + name, exact: true }).getAttribute('aria-pressed'), 'true')
    }
  })
  console.log('Weekly prompt saved two choices and restored them on return without a repeat submission')
}

async function settle(leagueId, claim, winner, loser, exchange) {
  const suffix = '/claims/' + claim.id
  const offered = exchange ? winner.ids[winner.returnIndex] : null
  await withManager(leagueId, winner, async ({ page, data, submit, posts }) => {
    const card = page.getByTestId('pirate-claim-' + claim.id)
    const rows = card.locator('.pr-claim-option')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 4)
    assert.equal(await card.locator('.pr-claim-option:disabled').count(), 2)
    const opponent = data.rosters.find(team => team.id === loser.id)
    const target = opponent.players.find(p => p.playerId === loser.ids[1])
    await rows.filter({ hasText: target.playerName }).click()
    if (exchange) await card.getByLabel('Optional player offered in return').selectOption(offered)
    const result = await submit(card.getByRole('button', { name: 'Send claim' }), suffix)
    assert.equal(posts[0].playerId, target.playerId)
    assert.equal(posts[0].offeredPlayerId, offered)
    assert.equal(result.claim.status, 'pending')
  })
  await withManager(leagueId, loser, async ({ page, submit }) => {
    const card = page.getByTestId('pirate-claim-' + claim.id)
    const result = await submit(card.getByRole('button', { name: exchange ? 'Accept trade' : 'Accept claim' }), suffix)
    assert.equal(result.claim.status, 'transferred')
  })
  console.log(exchange ? 'Mobile claim with return accepted' : 'Mobile one-way claim accepted')
}
module.exports = { protect, settle }
