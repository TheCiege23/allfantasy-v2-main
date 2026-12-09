import { expect, test } from '@playwright/test'

test.describe.configure({ timeout: 180_000 })

const viewports = [
  { label: 'PC', width: 1440, height: 900 },
  { label: 'tablet', width: 834, height: 1112 },
  { label: 'mobile', width: 390, height: 844 },
  { label: 'dual-screen mobile', width: 820, height: 890 },
]

for (const viewport of viewports) {
  test(`a ${viewport.label} manager can find every team in the large imported pairing`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    if (viewport.label === 'dual-screen mobile' && browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setDisplayFeaturesOverride', { features: [{ orientation: 'vertical', offset: 400, maskLength: 20 }] })
    }

    await page.goto('/e2e/college-pro-roster?view=standings&large=1', { waitUntil: 'domcontentloaded' })
    const standings = page.getByTestId('college-pro-standings')
    await expect(standings).toBeVisible()
    await expect(standings).toContainText('106 college teams')
    await standings.getByRole('button', { name: 'College', exact: true }).click()
    await expect(standings.getByRole('list', { name: 'College teams' }).getByRole('listitem')).toHaveCount(140)
    await standings.getByRole('searchbox').fill('College Team 140')
    await expect(standings.getByRole('listitem')).toHaveCount(1)
    await expect(standings.getByRole('listitem')).toContainText('College Team 140')
    await standings.getByRole('searchbox').clear()
    await standings.getByRole('button', { name: 'Pro', exact: true }).click()
    await expect(standings.getByRole('list', { name: 'Pro teams' }).getByRole('listitem')).toHaveCount(34)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}

test('an unlinked commissioner can confirm the second import from Home', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/e2e/college-pro-roster?view=home&link=1', { waitUntil: 'domcontentloaded' })
  const connection = page.getByTestId('college-pro-link')
  await expect(connection.getByRole('button', { name: 'Connect leagues' })).toBeDisabled()
  await connection.getByRole('combobox', { name: 'College league' }).selectOption('cbb')
  await expect(connection).toContainText('Road To Glory NCAA Basketball')
  await connection.getByRole('button', { name: 'Connect leagues' }).click()
  const home = page.getByTestId('college-pro-franchise-card')
  await expect(home.getByRole('link', { name: 'Open Pro roster' })).toBeVisible()
  await expect(home.getByRole('link', { name: 'Open College roster' })).toBeVisible()
  await expect.poll(async () => home.locator('img').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
})

for (const format of ['c2c', 'devy'] as const) {
  test(`the ${format} wizard reflects the chosen draft and college scoring in its review`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/create-league?e2eAuth=1&flow=wizard', { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('g30-create-league-wizard')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('g30-step-basics').click()
    await page.getByTestId(`g30-league-type-${format}`).click()
    await page.getByTestId('g30-league-name').fill(`Browser ${format} league`)
    await page.getByTestId('g30-step-draft').click()
    await page.getByRole('combobox', { name: 'How College points count' }).selectOption(format === 'c2c' ? 'combined' : 'stash')
    await page.getByTestId('g30-merged-college-draft-toggle').click()
    await page.getByTestId('g30-step-review').click()
    const review = page.getByTestId('college-competition-review')
    await expect(review).toContainText('One draft for both player pools')
    await expect(review).toContainText(format === 'c2c' ? 'one weekly matchup' : 'Keep college player rights')
  })
}

test('a commissioner can assign two more of 140 College teams to one Pro franchise on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/e2e/college-pro-roster?view=standings&large=1&commish=1', { waitUntil: 'domcontentloaded' })
  const standings = page.getByTestId('college-pro-standings')
  await expect(standings.getByTestId('college-pro-standings-row')).toHaveCount(34)
  await standings.getByText('Assign College teams', { exact: true }).click()
  const search = standings.getByRole('searchbox', { name: 'Find a College team' })
  await search.fill('College Team 139')
  await standings.getByRole('combobox', { name: 'Pro franchise for College Team 139' }).selectOption('pro-0')
  await search.fill('College Team 140')
  await standings.getByRole('combobox', { name: 'Pro franchise for College Team 140' }).selectOption('pro-0')
  await standings.getByRole('button', { name: 'Save 2 assignments' }).click()
  await expect(standings.getByRole('status')).toContainText('Team assignments saved')
  const franchise = standings.getByTestId('college-pro-standings-row').filter({ hasText: /^1Pro Team 1College Team 1/ })
  await expect(franchise).toContainText('College Team 139')
  await expect(franchise).toContainText('College Team 140')
  await expect(standings.getByTestId('college-pro-standings-unmatched')).toContainText('104 college teams')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('the C2C import page connects the two existing RTG-sized imports', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/leagues/import/c2c-connect', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ proId: 'rtg-pro', collegeId: 'rtg-college' })
      await route.fulfill({ json: { ok: true, scope: 'league', proLeagueId: 'rtg-pro' } })
      return
    }
    await route.fulfill({ json: { imports: [
      { id: 'rtg-pro', name: 'Road To Glory NFL', sport: 'NFL', platform: 'fantrax', season: 2026, leagueSize: 34 },
      { id: 'rtg-college', name: 'Road To Glory NCAA Football', sport: 'NCAAF', platform: 'fantrax', season: 2026, leagueSize: 140 },
      { id: 'cbb', name: 'College Basketball', sport: 'NCAAB', platform: 'fantrax', season: 2026, leagueSize: 100 },
    ] } })
  })
  await page.route('**/league/rtg-pro?tab=standings', (route) => route.fulfill({
    status: 302, headers: { location: '/e2e/college-pro-roster?view=standings&large=1&commish=1' },
  }))
  await page.goto('/import/c2c', { waitUntil: 'domcontentloaded' })
  await page.getByRole('combobox', { name: 'Pro import' }).selectOption('rtg-pro')
  const college = page.getByRole('combobox', { name: 'College import' })
  await expect(college.getByRole('option', { name: /College Basketball/ })).toHaveCount(0)
  await expect(college.getByRole('option', { name: /140 teams/ })).toHaveCount(1)
  await college.selectOption('rtg-college')
  await page.getByRole('button', { name: 'Connect both leagues' }).click()
  const open = page.getByRole('link', { name: 'Open Franchise standings' })
  await expect(open).toHaveAttribute('href', '/league/rtg-pro?tab=standings')
  await page.goto((await open.getAttribute('href'))!, { waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('college-pro-standings')).toBeVisible()
})
