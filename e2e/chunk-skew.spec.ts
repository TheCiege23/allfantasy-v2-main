import { expect, test, type Page } from '@playwright/test'
import { answerCspReportsInBrowser } from './helpers/csp-report-sink'

/*
 * The 2026-12-12 crash in a real browser: a deploy lands between page load and the next lazy chunk.
 *
 * Simulated by turning every /_next/static request into a 404 after the page has booted — the
 * state of a tab still running the old build once the new container is serving. The fix under
 * test: the page reloads itself at once (and the reload, with the "deploy" over, works), or shows
 * "AllFantasy updated. Tap to refresh." when a reload would cut off music. Never the error panel.
 *
 * And the resume check: the version marker reports a new deployment while the app is away, and
 * the page reloads as it comes back.
 */

// Dev-server compiles on demand; give each test room.
test.setTimeout(180_000)

test.beforeEach(async ({ context, page }) => {
  await answerCspReportsInBrowser(context)
  page.on('console', (msg) => {
    if (process.env.CHUNK_SKEW_DEBUG) console.log(`[browser ${msg.type()}] ${msg.text().slice(0, 300)}`)
  })
})

/** `framenavigated` fires for iframes too; only the page's own reload counts. */
function mainFrameNavigates(page: Page) {
  return page.waitForEvent('framenavigated', { predicate: (frame) => frame === page.mainFrame(), timeout: 60_000 })
}

async function boot(page: Page, deployment: { id: string }, query = '') {
  await page.route('**/api/af-debug/sha', (route) =>
    route.fulfill({ json: { ok: true, deploymentId: deployment.id, buildId: 'af-stable-1' }, headers: { 'cache-control': 'no-store' } }),
  )
  // `next dev` restarts itself near its memory threshold; a refused connection then is the dev
  // server, not the code under test.
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(`/e2e/chunk-skew${query}`)
      break
    } catch (e) {
      if (attempt >= 4 || !String(e).includes('ERR_CONNECTION_REFUSED')) throw e
      await page.waitForTimeout(10_000)
    }
  }
  await expect(page.getByRole('button', { name: 'Open the next screen' })).toBeVisible()
  // Hydrated and the deployment baseline recorded.
  await waitForHydration(page)
  return page.getByTestId('booted-at').textContent()
}

/** Hydrated: `booted-at` holds a client timestamp (the server renders it empty). */
async function waitForHydration(page: Page) {
  await page.waitForFunction(() => /^\d+$/.test(document.querySelector('[data-testid="booted-at"]')?.textContent ?? ''), null, { timeout: 120_000 })
  await page.waitForTimeout(500)
}

/**
 * From now until the page next navigates, every /_next/static request 404s: the old build's chunks
 * are gone. The reload that follows is a fresh load of the "new build", so its requests go through.
 */
async function deployLands(page: Page) {
  const state = { stale: true }
  // The reload's own document request ends the stale window, BEFORE it asks for any chunk.
  // (`framenavigated` fires at commit, by which time the new page's chunks have already 404'd.)
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) state.stale = false
  })
  await page.route('**/_next/static/**', (route) => {
    if (process.env.CHUNK_SKEW_DEBUG) console.log(`[route] ${state.stale ? '404' : 'pass'} ${route.request().url().slice(-80)}`)
    return state.stale ? route.fulfill({ status: 404, body: 'Not Found' }) : route.continue()
  })
}

test('a missing chunk after a deploy reloads the page instead of showing an error', async ({ page }, testInfo) => {
  const before = await boot(page, { id: 'deploy-A' })
  await deployLands(page)

  const reloaded = mainFrameNavigates(page)
  await page.getByRole('button', { name: 'Open the next screen' }).click()
  await reloaded

  await expect(page.getByRole('button', { name: 'Open the next screen' })).toBeVisible()
  // The server renders `booted-at` empty, which already differs from `before`: wait for hydration
  // (a real timestamp) before judging it, or the next click lands before React attaches onClick.
  await waitForHydration(page)
  await expect(page.getByTestId('booted-at')).not.toHaveText(before ?? '')
  await expect(page.getByText('Something went wrong')).toHaveCount(0)
  await page.getByRole('button', { name: 'Open the next screen' }).click()
  // `next dev` compiles the chunk on first request, which can take a while.
  await expect(page.getByTestId('lazy-screen')).toBeVisible({ timeout: 60_000 })
  await page.screenshot({ path: testInfo.outputPath('after-reload.png') })
})

test('with music loaded it shows the update banner and keeps the page', async ({ page }, testInfo) => {
  const before = await boot(page, { id: 'deploy-A' }, '?music=1')
  await deployLands(page)
  await page.getByRole('button', { name: 'Open the next screen' }).click()

  const banner = page.getByTestId('af-update-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('AllFantasy updated.')
  await expect(page.getByTestId('booted-at')).toHaveText(before ?? '')
  await page.screenshot({ path: testInfo.outputPath('update-banner.png') })

  const reloaded = mainFrameNavigates(page)
  await banner.getByRole('button', { name: 'Tap to refresh' }).click()
  await reloaded
  await waitForHydration(page)
  await expect(page.getByTestId('booted-at')).not.toHaveText(before ?? '')
})

test('coming back from the back/forward cache onto a new deployment reloads', async ({ page }) => {
  const deployment = { id: 'deploy-A' }
  const before = await boot(page, deployment)
  deployment.id = 'deploy-B'
  const reloaded = mainFrameNavigates(page)
  // The reloader is lazy-loaded after hydration (and compiled on demand under `next dev`), so keep
  // announcing the resume until it is listening. Once it has checked, it reloads.
  const announce = setInterval(() => {
    void page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))).catch(() => {})
  }, 1000)
  try {
    await reloaded
  } finally {
    clearInterval(announce)
  }
  await waitForHydration(page)
  await expect(page.getByTestId('booted-at')).not.toHaveText(before ?? '')
})
