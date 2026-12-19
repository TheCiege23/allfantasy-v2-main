import { expect, test } from '@playwright/test'
import { recapFixture, recapInput } from '../__tests__/season-recap/recapFixture'

for (const [width, height, lang] of [[320, 740, 'es'], [390, 844, 'en'], [844, 390, 'es'], [1280, 900, 'en']] as const) {
  test(`season history and awards at ${width}px in ${lang}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height })
    await page.context().addCookies([{ name: 'af_lang', value: lang, url: baseURL! }])
    await page.addInitScript(language => localStorage.setItem('af_lang', language), lang)
    const { teams } = recapInput()
    if (lang === 'es') teams[1]!.name = 'CampeonesDeLaConferenciaMetropolitanaDelPacífico'
    const recap = recapFixture({ teams, leagueId: 'preview-league' })
    await page.route('**/api/league/preview-league/season-history**', route => route.fulfill({ json: { recap } }))
    await page.goto('/e2e/season-wrapped?history=1&lang=' + lang)
    const root = page.locator('.af-season-recap')
    await expect(root.locator('h3')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await page.evaluate(() => document.fonts.ready.then(() => true))
    await expect(root).toHaveCSS('font-family', /Archivo/)
    await expect(root.locator('h3')).toHaveCSS('font-family', /Anton/)
    await expect(root.locator('.af-season-script')).toHaveCSS('font-family', /Sedgwick Ave Display/)
    await expect(root.locator('[data-champion]')).toContainText(recap.champion!.name)
    expect(await root.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    const shots = process.env.AF_RECAP_SHOTS
    if (shots) await page.screenshot({ path: shots + '/history-' + width + '.png' })
    const play = page.getByTestId('season-wrapped-play')
    await play.click()
    const deck = page.getByTestId('season-wrapped-deck')
    const slide = page.getByTestId('season-wrapped-slide')
    await expect(slide).toHaveAttribute('data-slide', 'cover')
    await expect(slide.locator('h2')).toHaveCSS('font-family', /Anton/)
    for (let i = 0; i < 30; i++) {
      const id = await slide.getAttribute('data-slide')
      expect(await slide.evaluate(el => el.scrollWidth - el.clientWidth), id ?? '').toBeLessThanOrEqual(1)
      if (id === 'champion') break
      await page.keyboard.press('ArrowRight')
      await expect(slide).not.toHaveAttribute('data-slide', id!)
    }
    await expect(slide).toHaveAttribute('data-slide', 'champion')
    await expect(slide).toContainText(recap.champion!.name)
    expect(await slide.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    if (shots) await page.screenshot({ path: shots + '/winner-' + width + '.png' })
    await page.keyboard.press('Escape')
    await expect(deck).toHaveCount(0)
    await expect(play).toBeFocused()
  })
}
