import { expect, test, type Page } from '@playwright/test'

/*
 * 480 s, up from 120 s. The second test follows four cards, and each click is the first visit
 * this run makes to that tool, so `next dev` builds the route then. The waits below were 15 s
 * to `load`; they are now 90 s to `commit` (the address changing is what the test is about, not
 * the tool finishing its first render). Measured: this test failed or needed a retry in every
 * core run of 2026-12-22, always on one of these waits, e.g. "navigated to
 * /app/matchup-simulation, domcontentloaded event fired" and then 15 s gone before `load`.
 */
test.describe.configure({ mode: 'serial', timeout: 480_000 })

async function openHarness(page: Page) {
  await page.goto('/e2e/advantage-dashboard', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Advantage Dashboard Harness' })).toBeVisible()
  await expect(page.getByTestId('advantage-hydrated-flag')).toContainText(/hydrat/i)
  await expect(page.getByTestId('advantage-card-trend-alerts')).toBeVisible()
}

test.describe('@advantage dashboard click audit', () => {
  test('dashboard renders live previews for each intelligence surface', async ({ page }) => {
    await openHarness(page)

    await expect(page.getByTestId('advantage-hero-summary')).toContainText(/advantage pulse/i)
    await expect(page.getByTestId('advantage-card-trend-alerts')).toContainText('Sky Moore')
    await expect(page.getByTestId('advantage-card-coach-advice')).toContainText('Open Waiver AI')
    await expect(page.getByTestId('advantage-card-power-rankings')).toContainText('Alpha Gridiron')
    await expect(page.getByTestId('advantage-card-simulation-insights')).toContainText(
      'NFL Alpha'
    )
  })

  test('every dashboard card opens its related tool', async ({ page }) => {
    await openHarness(page)

    const trendCard = page.getByTestId('advantage-card-trend-alerts')
    await expect(trendCard).toHaveAttribute('href', '/app/trend-feed')
    await Promise.all([
      page.waitForURL(/\/app\/trend-feed/, { timeout: 90_000, waitUntil: 'commit' }),
      trendCard.click(),
    ])

    await openHarness(page)

    const coachCard = page.getByTestId('advantage-card-coach-advice')
    await expect(coachCard).toHaveAttribute('href', '/app/coach')
    await Promise.all([
      page.waitForURL(/\/app\/coach/, { timeout: 90_000, waitUntil: 'commit' }),
      coachCard.click(),
    ])

    await openHarness(page)

    /*
     * ⚠ THIS CARD POINTED AT A DEPRECATED ALIAS, AND THE WAIT COULD NEVER MATCH.
     *
     * middleware.ts (redirectDeprecatedAppRoutes) 307s /app/power-rankings to
     * /power-rankings. So the href assertion passed, the click navigated fine, and
     * waitForURL(/\/app\/power-rankings/) then waited 15s for a URL the browser had
     * already been redirected away from — reported as a click that went nowhere.
     * The card now links to the canonical path, so there is no redirect to lose.
     * Since 2026-10-01 that path is the rankings hub's power panel; /power-rankings redirects there.
     */
    const powerCard = page.getByTestId('advantage-card-power-rankings')
    await expect(powerCard).toHaveAttribute('href', '/core/rankings?scope=league&panel=power')
    await Promise.all([
      /*
       * 240 s for this card only. It is the one that opens something under `/core`, and the dev
       * server's first build of `/core` is slow: 78-126 s where it was timed on other specs
       * (`/core/partners`). On core run 51020442252 the two cards before this one answered in
       * 5-8 s and this one had not answered when the 90 s wait ended; the retry, with `/core`
       * built, passed in 51 s.
       */
      page.waitForURL(/\/core\/rankings\?scope=league&panel=power/, { timeout: 240_000, waitUntil: 'commit' }),
      powerCard.click(),
    ])

    await openHarness(page)

    const simulationCard = page.getByTestId('advantage-card-simulation-insights')
    await expect(simulationCard).toHaveAttribute('href', '/app/matchup-simulation')
    await Promise.all([
      page.waitForURL(/\/app\/matchup-simulation/, { timeout: 90_000, waitUntil: 'commit' }),
      simulationCard.click(),
    ])
  })
})
