import { expect, test } from '@playwright/test'
import { buildDynastyRolloverPlan, type DynastyRolloverInput } from '../lib/season-rollover/dynastyRolloverWizard'

const input: DynastyRolloverInput = {
  season: 2026, nextSeason: 2027, seasonOver: true, started: false, champion: 'Aces',
  rookieDraft: 'none', draftOrder: { source: 'max_pf', finalOrderSaved: false },
  taxi: { slots: 3, yearsLimit: 2, allowNonRookies: false, maxSeasons: 2, toBench: 2, unverified: 1 },
  contracts: null, dues: { enabled: true, amountDollars: 100, unpaidTeams: 0, setForNextSeason: false },
  schedule: { matchups: 0, weeks: 0 }, overLimitTeams: 0,
}

for (const width of [320, 390, 1280]) {
  test('keeper window and dynasty rollover at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    let locked = false
    await page.route('**/api/leagues/preview-dynasty/rollover', route => route.fulfill({ json: {
      applies: true, kind: 'dynasty', leagueName: 'Aces', season: 2026, nextSeason: 2027, show: true,
      input, plan: buildDynastyRolloverPlan(input), extras: null,
    } }))
    await page.route('**/api/keeper/context?*', route => route.fulfill({ json: {
      league: { keeperCount: 2 }, viewerRoster: { id: 'r', seasonId: 's' },
      session: { id: 'a', seasonId: 's', status: locked ? 'locked' : 'open', deadline: '2099-07-01T00:00:00Z', teamsSubmitted: 1, totalTeams: 4 },
    } }))
    await page.route('**/api/keeper/eligibility?*', route => route.fulfill({ json: {
      raw: [{ playerId: 'p', isEligible: true, projectedCostRound: 3, yearsKept: 0 }],
    } }))
    await page.route('**/api/redraft/roster?*', route => route.fulfill({ json: {
      roster: { players: [{ playerId: 'p', playerName: 'Jordan Brooks', position: 'WR', team: 'ATL' }] },
    } }))
    await page.route('**/api/keeper/selections?*', route => route.fulfill({ json: {
      records: locked ? [{ playerId: 'p', status: 'locked', costRound: 3 }] : [],
    } }))
    await page.goto('/e2e/season-rollover', { waitUntil: 'domcontentloaded' })
    await page.getByTestId('keeper-select-p').click()
    const save = page.getByRole('button', { name: 'Save keepers' })
    await expect(save).toBeEnabled()
    await expect(page.getByTestId('dyn-rollover-create-draft')).toHaveText('Create the rookie draft', { timeout: 60000 })
    await expect(page.locator('#ch-rollover-h')).toHaveText('Next season')
    await expect(page.getByTestId('dyn-rollover-start')).toBeDisabled()
    await expect(page.locator('.af-rollover-head')).toHaveCount(2)
    await page.evaluate(() => document.fonts.ready)
    for (const head of await page.locator('.af-rollover-head').all()) {
      await expect(head.locator('h2')).toHaveCSS('font-family', /Anton/)
      await expect(head.locator('h2')).toHaveCSS('font-weight', '400')
      await expect(head.locator('.af-rollover-note')).toHaveCSS('font-family', /Sedgwick/)
      await expect(head.locator('.af-rollover-note')).toHaveCSS('color', 'rgb(100, 230, 255)')
      await expect(head).toHaveCSS('font-family', /Archivo/)
    }
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth &&
      [...document.querySelectorAll('.af-rollover')].every(el => el.scrollWidth <= el.clientWidth + 1))
    expect(await fits()).toBe(true)
    if (process.env.AF_ROLLOVER_SHOTS) {
      await page.screenshot({ path: process.env.AF_ROLLOVER_SHOTS + '/rollover-' + width + '.png', fullPage: true })
    }
    locked = true
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('keeper-status-p')).toContainText('Locked in')
    await expect(save).toHaveCount(0)
    await expect(page.getByTestId('dyn-rollover-wizard')).toBeVisible()
    expect(await fits()).toBe(true)
  })
}
