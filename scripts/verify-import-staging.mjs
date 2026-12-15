// Run from the repository root with Node 22+ and Playwright Chromium installed.
// Uses only the dedicated QA accounts. May create one unconfirmed Fantrax
// receipt in staging. Never accepts an attestation or a provider invitation.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { chromium } from 'playwright'

const origin = 'https://allfantasy-import-staging-staging.up.railway.app'
const api = origin + '/api/leagues/import/batches'
const id = 'be3136a4-6237-41bb-9952-49665d310dfa'
const marker = 'Staging receipt ' + id.slice(0, 8)
const receipt = origin + '/import?batch=' + id
const env = parseEnv(readFileSync('.env.staging-test-accounts.local', 'utf8'))
const browser = await chromium.launch(process.env.QA_USE_CHROME === '1' ? { channel: 'chrome' } : {})

async function signIn(role, width, destination) {
  const email = env['QA_' + role + '_EMAIL']
  assert.equal(email, 'qa-import-' + role.toLowerCase() + '@example.com')
  const password = env['QA_' + role + '_PASSWORD']
  assert(password, 'Missing staging test password')
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'en-US' })
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  await page.goto(destination, { waitUntil: 'domcontentloaded' })
  const login = page.locator('input[name="af-login"]')
  await login.waitFor()
  const url = new URL(page.url())
  assert.equal(url.origin, origin)
  assert.equal(url.pathname, '/login')
  if (destination === receipt) assert.equal(url.searchParams.get('callbackUrl'), '/import?batch=' + id)
  await login.fill(email)
  await page.locator('input[name="af-password"]').fill(password)
  await login.locator('xpath=ancestor::form').locator('button[type="submit"]').first().click()
  await page.waitForURL(u => u.origin === origin && u.pathname === '/import')
  const session = await context.request.get(origin + '/api/auth/session', { maxRedirects: 0 })
  assert.equal(session.status(), 200)
  assert.equal((await session.json()).user?.email, email)
  return page
}

async function read(page) {
  const res = await page.request.get(api + '?id=' + id, { maxRedirects: 0 })
  assert.equal(res.status(), 200)
  assert.match(res.headers()['cache-control'], /no-store/)
  const data = await res.json()
  assert.equal(data.enabled, true)
  return data.job
}

async function checkOwner(page) {
  await page.getByTestId('import-results').getByText(marker, { exact: false }).first().waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  assert.equal((await read(page)).id, id)
}

try {
  const guest = await browser.newContext()
  assert.equal((await guest.request.get(api, { maxRedirects: 0 })).status(), 401)
  await guest.close()
  const owner = await signIn('A', 1366, origin + '/import')
  let job = await read(owner)
  if (!job) {
    const state = await owner.request.get(api, { maxRedirects: 0 })
    assert.equal(state.status(), 200)
    const current = await state.json()
    assert(current.ready && (!current.job || current.job.finished), 'Worker busy or unavailable')
    const res = await owner.request.post(api, { maxRedirects: 0, data: {
      id, provider: 'fantrax', items: [{ name: marker, sourceId: '9lj5smn5mw7g062o' }],
    } })
    assert.equal(res.status(), 202)
    job = (await res.json()).job
  }
  assert.equal(job.id, id)
  const deadline = Date.now() + 120000
  while (!job.finished && Date.now() < deadline) {
    await owner.waitForTimeout(2500)
    job = await read(owner)
  }
  assert(job.finished, 'Timed out waiting for the QA receipt')
  assert.deepEqual(job.outcomes, ['needs-attestation'])
  await owner.goto(receipt, { waitUntil: 'domcontentloaded' })
  await checkOwner(owner)
  await owner.context().close()

  const outsider = await signIn('C', 390, receipt)
  await outsider.getByText(/Import not found/i).waitFor()
  assert.equal(await read(outsider), null)
  assert.equal(await outsider.getByText(marker, { exact: false }).count(), 0)
  await outsider.context().close()

  const mobile = await signIn('A', 390, receipt)
  await checkOwner(mobile)
  // Simulate only the expired read. All sign-ins and the preceding isolation checks
  // use the hosted endpoints with separate browser contexts.
  const readUrl = api + '?id=' + id
  let attempts = 0
  await mobile.route(readUrl, async route => {
    attempts++
    await route.fulfill({ status: 401, json: { error: 'UNAUTHENTICATED' } })
  })
  await mobile.goto(receipt, { waitUntil: 'domcontentloaded' })
  const loginLink = mobile.getByRole('alert').getByRole('link', { name: 'Sign in' })
  await loginLink.waitFor()
  assert.equal(await loginLink.getAttribute('href'), '/login?callbackUrl=' + encodeURIComponent('/import?batch=' + id))
  await mobile.waitForTimeout(3000)
  assert.equal(attempts, 1, 'The expired read kept polling')
  await mobile.context().close()
  console.log('PASS guest rejection, Fantrax confirmation gate, owner receipt, outsider isolation mobile sign-in return and simulated expiry')
} finally {
  await browser.close()
}
