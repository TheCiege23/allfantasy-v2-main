import { expect, test } from "@playwright/test"

const pages = [
  ["/login", ".af-au-title"],
  ["/signup", ".af-au-title"],
  ["/pricing", ".af-pr-title"],
  ["/demo", ".af-lho-title"],
  ["/clubhouse", ".ch-h1"],
  ["/core/partners", ".af-lp-b2b-h2"],
  ["/blog", "main h1"],
  ["/league-types/faq", "main h1"],
  ["/privacy", ".af-legal-title"],
  ["/terms", ".af-legal-title"],
  ["/data-deletion", ".af-legal-title"],
  ["/privacy/choices", ".af-legal-title"],
] as const

for (const [path, selector] of pages) {
  test(`homepage journey lettering and heading fit on ${path}`, async ({ page }) => {
    test.setTimeout(process.env.AF_E2E_TURBO === "1" ? 900_000 : 180_000)
    await page.goto(path, { waitUntil: "domcontentloaded" })
    const title = page.locator(selector).first()
    await expect(title).toBeVisible()
    await expect(title).toHaveCSS("font-family", /^["']?Anton/)
    const accent = page.locator(".af-au-title + .af-au-sub, .ch-h1 em, .af-lp-b2b-h2 em, .af-reading h1 em, .af-pr-eyebrow")
    if (["/login", "/signup", "/clubhouse", "/core/partners", "/blog", "/league-types/faq", "/pricing"].includes(path)) {
      await expect(accent.first()).toHaveCSS("font-family", /Sedgwick Ave Display/)
    }
    await page.evaluate(() => document.fonts.ready.then(() => true))
    for (const width of [320, 375, 390, 430, 768, 1024, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 })
      await expect.poll(() => title.evaluate(el => Math.max(
        document.documentElement.scrollWidth - window.innerWidth,
        el.scrollWidth - el.clientWidth,
      )), { message: `${path} at ${width}px` }).toBeLessThanOrEqual(2)
      if (width === 320 && ["/privacy", "/pricing", "/demo", "/clubhouse"].includes(path)) {
        const toggle = page.locator("[data-af-mode-toggle]")
        await expect(toggle).toHaveCSS("position", "static")
        await toggle.getByRole("button").click({ trial: true })
        await page.evaluate(() => window.scrollTo(0, 0))
      }
    }
  })
}

test("isolated Player Finder keeps the search hint and controls usable @db", async ({ page, baseURL }) => {
  test.skip(process.env.AF_E2E_TURBO !== "1" || !baseURL || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(baseURL) ||
    !process.env.DATABASE_URL || new URL(process.env.DATABASE_URL).hostname !== "127.0.0.1",
    "Requires the isolated local Playwright server")
  test.setTimeout(900_000)
  const { registerAndLoginTo } = await import("./helpers/auth-flow")
  await registerAndLoginTo(page, null)
  await page.goto("/core/players", { waitUntil: "domcontentloaded", timeout: 780_000 })
  const input = page.locator('input.af-search-input[name="q"]').first()
  await expect(input).toBeVisible({ timeout: 120_000 })
  await page.evaluate(() => document.fonts.ready.then(() => true))
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    const fit = await input.evaluate(node => {
      const el = node as HTMLInputElement
      const ctx = document.createElement("canvas").getContext("2d")!
      const style = getComputedStyle(el)
      ctx.font = style.fontSize + " " + style.fontFamily
      return ctx.measureText(el.placeholder).width <=
        el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    })
    expect(fit, `search hint at ${width}px`).toBe(true)
    await page.locator(".af-pf-sport-label select").first().click({ trial: true })
    await page.locator(".af-pf-search-btn").first().click({ trial: true })
  }
})
