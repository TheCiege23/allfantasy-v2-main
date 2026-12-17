// Local dialog smoke test. Browser requests stay inside Playwright. No live league is needed.
const { chromium, webkit } = require('@playwright/test')
const assert = require('node:assert/strict')
const { build } = require('esbuild')
const postcss = require('postcss')
const tailwind = require('tailwindcss')

async function bundle(leagueId = 'test', home = false) {
  const files = await build({
    stdin: { contents: `
      import { createRoot } from 'react-dom/client'
      import { PirateActionLauncher } from './components/pirate/PirateActionLauncher'
      import './components/league/league-transactions.css'
      createRoot(document.getElementById('root')).render(
        <PirateActionLauncher leagueId={${JSON.stringify(leagueId)}} primary="protections" live home={${home}} isCommissioner={window.pilotCommissioner === true} />
      )`, resolveDir: process.cwd(), loader: 'tsx' },
    external: ['/images/*', '/league-art/*'], plugins: [{
      name: 'local-links',
      setup(ctx) {
        ctx.onResolve({ filter: /^@\/lib\/core-app\/teamLogo$/ }, () => ({ path: 'logo', namespace: 'images' }))
        ctx.onLoad({ filter: /.*/, namespace: 'images' }, () => ({ contents: 'export const teamLogoUrl = () => null' }))
        ctx.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'local' }))
        ctx.onLoad({ filter: /.*/, namespace: 'local' }, () => ({ contents: 'export default "a"' }))
      },
    }], jsx: 'automatic', bundle: true, write: false, outfile: 'pirate.js',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  // The release pass uses the styles actually shipped for the league route.
  // Keep the small source-only fixture available when no Next build exists.
  if (process.argv.includes('--built-css')) {
    const { readFileSync } = require('node:fs')
    const { join } = require('node:path')
    const dir = process.env.AF_NEXT_DIST_DIR || '.next'
    const { pages } = JSON.parse(readFileSync(join(dir, 'app-build-manifest.json'), 'utf8'))
    const entries = ['/layout', '/league/layout', '/league/[leagueId]/layout', '/league/[leagueId]/page']
    const paths = new Set(entries.flatMap(entry => pages[entry] || []).filter(path => path.endsWith('.css')))
    const css = [...paths].map(path => readFileSync(join(dir, path), 'utf8')).join('\n')
    assert.ok(css.includes('.af-pirate-dialog') && css.includes('.pr-pirate-deck'), 'Missing compiled Pirate styles')
    console.log('Testing compiled league styles from', paths.size, 'CSS files')
    return { js: files.outputFiles.find(f => f.path.endsWith('.js')).text, css }
  }
  const css = await postcss([tailwind({ content: ['./components/pirate/*.tsx', './components/ui/{AppModal,dialog}.tsx'] })])
    .process('@tailwind base; @tailwind components; @tailwind utilities;', { from: undefined })
  return { js: files.outputFiles.find(f => f.path.endsWith('.js')).text,
    css: css.css + files.outputFiles.find(f => f.path.endsWith('.css')).text }
}

function fixture() {
  const rosters = ['mine', 'rival'].map(id => ({
    id, teamName: id + ' very long team name for a small screen',
    players: Array.from({ length: 40 }, (_, i) => ({
      id: id + i, playerId: id + i, position: 'WR', team: 'BUF', playerName: id + ' Player ' + i,
      slotType: i === 39 ? 'IR' : i < 10 ? 'FLEX' : 'BN', injuryStatus: i === 39 ? 'Out' : null,
    })),
  }))
  return {
    league: { id: 'test', sport: 'NFL', name: 'Pirate Test', rosterLimit: 40 },
    rules: { protectionLimit: 3 }, season: { playoffStartWeek: 15 }, week: 7,
    lockAt: '2099-10-01T00:00:00Z', canEditProtections: true, myRosterId: 'mine', rosters,
    protections: [{ rosterId: 'rival', week: 6, status: 'active', playerIds: ['rival0'] }],
    claims: [{ id: 'c', week: 6, winnerRosterId: 'mine', loserRosterId: 'rival', status: 'awaiting_selection' }],
    claimEligibility: { c: rosters[1].players.slice(1).map(p => p.id) },
    lineupRulings: [], lineupPreviews: {}, lineupEvidence: { c: { decision: 'legal' } },
  }
}

// Switch a single touch session between a cover screen and two hinged displays.
// Chrome reports the segment geometry to CSS. Assert it so a plain resize can't pass.
async function changeDisplay(page, cdp, mode) {
  const split = mode !== 'cover'
  const sideBySide = mode === 'vertical'
  const width = !split ? 344 : sideBySide ? 704 : 720
  const height = !split || sideBySide ? 720 : 704
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 1, mobile: true,
    devicePosture: { type: split ? 'folded' : 'continuous' },
    ...(split ? { displayFeature: { orientation: mode, offset: 344, maskLength: 16 } } : {}),
  })
  await page.waitForFunction(({ width, height, split, sideBySide }) =>
    innerWidth === width && innerHeight === height &&
    matchMedia('(horizontal-viewport-segments: 2)').matches === (split && sideBySide) &&
    matchMedia('(vertical-viewport-segments: 2)').matches === (split && !sideBySide),
    { width, height, split, sideBySide })
  const box = await page.getByRole('dialog').boundingBox()
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1,
    mode + ' dialog leaves the visible screen ' + JSON.stringify(box))
  if (split) {
    const start = sideBySide ? box.x : box.y
    const size = sideBySide ? box.width : box.height
    assert.ok(start + size <= 344 || start >= 360, mode + ' hinge intersects dialog ' + JSON.stringify(box))
  }
  const body = await page.getByTestId('app-modal-body').evaluate(el => [el.scrollWidth - el.clientWidth, el.clientHeight])
  assert.ok(body[0] <= 1 && body[1] >= 96, mode + ' unusable dialog body ' + body)
}

async function test(browser, assets, width, height, fold = false) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: fold, hasTouch: fold, reducedMotion: 'reduce' })
  const cdp = fold ? await page.context().newCDPSession(page) : null
  page.setDefaultTimeout(10000)
  const data = fixture()
  const errors = []
  let claim
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.host !== 'pirate.test') return route.abort()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>' })
    if (req.method() === 'POST') {
      const body = req.postDataJSON()
      if (body.action === 'rank_claim') data.advanceClaim.playerIds = body.playerIds
      else if (url.pathname.endsWith('/protections')) data.protections.push({ ...body, status: 'active' })
      else claim = body
      return route.fulfill({ json: { message: 'Saved.' } })
    }
    // A saved protection set clears the weekly prompt on the next refresh.
    const action = data.canEditProtections && !data.protections.some(row => row.rosterId === data.myRosterId)
      ? { label: 'Protect your players', week: 7, deadline: data.lockAt }
      : null
    return route.fulfill({ json: url.search ? { action } : data })
  })
  async function open(name) {
    await page.getByRole('button', { name, exact: true }).click()
    await page.getByTestId('app-modal-body').locator('.pr-row').first().waitFor()
    const overflow = await page.getByTestId('app-modal-body').evaluate(el => el.scrollWidth - el.clientWidth)
    assert.ok(overflow <= 1, name + ' overflows horizontally by ' + overflow)
  }
  try {
    await page.goto('https://pirate.test/')
    await page.addStyleTag({ content: assets.css })
    await page.addScriptTag({ content: assets.js })
    await page.getByRole('dialog', { name: 'Protect your players' }).waitFor()
    await page.locator('.pr-protection-options button').first().waitFor()
    assert.equal(await page.locator('.pr-protection-options button').count(), 40)
    const lock = page.getByRole('button', { name: 'Lock mine Player 39' })
    if (fold) {
      await lock.tap()
      await changeDisplay(page, cdp, 'vertical')
      await page.getByRole('button', { name: 'Unlock mine Player 39' }).waitFor()
    } else await lock.click()
    await page.getByText('Save locks', { exact: true }).click()
    await page.getByText('Saved.', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await open('Protect players')
    await page.getByRole('button', { name: 'Unlock mine Player 39' }).waitFor()
    await page.locator('.pr-roster-picker select').selectOption('rival')
    await page.getByText(/choices are private/).waitFor()
    assert.equal(await page.locator('.pr-protection-options .pr-row').count(), 40)
    await page.keyboard.press('Escape')
    data.canEditProtections = false
    data.lockAt = '2020-01-01T12:00:00Z'
    data.protections.push({ rosterId: 'rival', week: 7, status: 'active', playerIds: ['rival39'] })
    await open('Protect players')
    assert.equal(await page.getByText('Save locks', { exact: true }).count(), 0)
    await page.getByTestId('pirate-locked-mine39').waitFor()
    await page.locator('.pr-roster-picker select').selectOption('rival')
    await page.getByTestId('pirate-locked-rival39').waitFor()
    assert.equal(await page.getByTestId('pirate-locked-rival0').count(), 0)
    await page.keyboard.press('Escape')
    await open('Pirate steals')
    await page.getByText(/Legal lineup at lock/).waitFor()
    const rows = page.getByRole('group', { name: 'Players you can steal' }).getByRole('button')
    assert.equal(await rows.count(), 40)
    assert.equal(await rows.first().isDisabled(), true)
    assert.match(await rows.last().innerText(), /IR.*Out/)
    if (fold) {
      await rows.last().tap()
      await changeDisplay(page, cdp, 'horizontal')
    } else await rows.last().click()
    const offer = fold || width >= 540 ? 'mine38' : null
    if (offer) await page.getByLabel('Optional player offered in return').selectOption(offer)
    if (fold) {
      await changeDisplay(page, cdp, 'cover')
      assert.equal(await page.getByLabel('Optional player offered in return').inputValue(), offer)
      await page.getByText('Send claim', { exact: true }).tap()
    } else await page.getByText('Send claim', { exact: true }).click()
    await page.getByText('Saved.', { exact: true }).waitFor()
    assert.equal(claim.playerId, 'rival39')
    assert.equal(claim.offeredPlayerId, offer)
    await page.keyboard.press('Escape')
    data.canEditProtections = true
    data.lockAt = '2099-10-01T00:00:00Z'
    data.protections = []
    data.claims = []
    data.advanceClaim = { opponentId: 'rival', playerIds: [] }
    await page.getByRole('button', { name: 'Pirate steals', exact: true }).click()
    const rank = page.getByLabel('Player to rank')
    await rank.selectOption('rival39')
    await page.getByText('Add to ranking').click()
    if (fold) {
      await changeDisplay(page, cdp, 'horizontal')
      await page.getByText('Save private picks').tap()
    } else await page.getByText('Save private picks').click()
    await page.getByText('Saved.', { exact: true }).waitFor()
    assert.deepEqual(data.advanceClaim.playerIds, ['rival39'])
    await page.getByText('Full opposing roster (40)').click()
    assert.equal(await page.locator('.pr-claim-options .pr-row').count(), 40)
    assert.equal(await page.getByText('Protections private', { exact: true }).count(), 40)
    assert.deepEqual(errors, [])
    console.log(browser.browserType().name(), width, height, fold ? 'hinge transitions PASS' : 'PASS')
  } catch (error) {
    console.error(width, errors, (await page.locator('body').innerText()).slice(0, 220))
    throw error
  } finally { await page.close() }
}

async function main() {
  const assets = await bundle()
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      if (engine === chromium) await test(browser, assets, 344, 720, true)
      for (const [width, height] of [[320, 640], [390, 844], [540, 720], [768, 1024], [1440, 900]]) {
        await test(browser, assets, width, height)
      }
    } finally { await browser.close() }
  }
}
module.exports = { bundle }
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
