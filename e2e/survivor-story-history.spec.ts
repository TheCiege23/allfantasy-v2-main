import { expect, test } from '@playwright/test'
import fixture from '../app/e2e/survivor/fixture.json'
import { SURVIVOR_EXTRA_API } from '../app/e2e/survivor/extraFixtures'

const story = SURVIVOR_EXTRA_API.find(entry => entry.path.endsWith('/season-story'))!.body as {
  season: number
  nodes: { key: string; card: unknown }[]
}

for (const width of [320, 390, 1280]) {
  test('Survivor history and season navigation at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/survivor/season') return route.fulfill({ json: fixture.season })
      if (url.pathname === '/api/league/settings') return route.fulfill({ json: fixture.settings })
      if (url.pathname.endsWith('/survivor/season-story')) {
        const year = Number(url.searchParams.get('season')) || story.season
        return route.fulfill({ json: {
          ...story, season: year, seasons: [2026, 2025, 2024, 2023, 2022],
          nodes: year === story.season ? story.nodes : [],
        } })
      }
      return route.fulfill({ status: 503, json: {} })
    })
    await page.goto('/e2e/survivor/e2e-survivor/story', { waitUntil: 'domcontentloaded' })
    const panel = page.getByTestId('survivor-season-story')
    const years = panel.getByRole('group', { name: 'Season' })
    await expect(panel.getByTestId('survivor-season-card')).toBeVisible({ timeout: 60000 })
    await expect(panel.getByTestId('survivor-trophy').first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await expect(panel.locator('h1')).toHaveCSS('font-family', /Anton/)
    await expect(panel.locator('.sv-story-season')).toHaveCSS('font-family', /Sedgwick/)
    await expect(panel.locator('.sv-story-season')).toHaveCSS('color', 'rgb(100, 230, 255)')
    await expect(panel).toHaveCSS('font-family', /Archivo/)
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    if (process.env.AF_STORY_SHOTS) await page.screenshot({ path: process.env.AF_STORY_SHOTS + '/story-' + width + '.png', fullPage: true })
    await years.getByRole('button', { name: '2025' }).click()
    await expect(panel.locator('.sv-story-season')).toHaveText('NFL · 2025')
    await expect(panel.getByTestId('survivor-season-card')).toHaveCount(0)
    await years.getByRole('button', { name: '2026' }).click()
    await expect(panel.getByTestId('survivor-season-card')).toBeVisible()
  })
}
