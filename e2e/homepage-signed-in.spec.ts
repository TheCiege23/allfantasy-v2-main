import { test, expect } from "@playwright/test"

// Run against a disposable local account with a persisted import. No writes
// to the league or account. Fail on a dropped session or dev server restart.
test("signed-in journey layouts on a seeded league @db", async ({ page, baseURL, browserName }) => {
  const { AF_QA_LEAGUE, AF_QA_LOGIN, AF_QA_PASSWORD, DATABASE_URL, DIRECT_URL } = process.env
  test.skip(!AF_QA_LEAGUE || !AF_QA_LOGIN || !AF_QA_PASSWORD, "Requires disposable fixture credentials")
  if (baseURL !== "http://127.0.0.1:3187" || !DATABASE_URL ||
      DIRECT_URL !== DATABASE_URL || new URL(DATABASE_URL).hostname !== "127.0.0.1") {
    throw new Error("Only run on the isolated local QA server")
  }
  test.setTimeout(3_600_000)
  const csrf = await page.request.get("/api/auth/csrf", { timeout: 300_000 })
  await page.request.post("/api/auth/callback/credentials?json=true", {
    form: { csrfToken: (await csrf.json()).csrfToken, login: AF_QA_LOGIN!, password: AF_QA_PASSWORD!, callbackUrl: "/core", json: "true" },
    timeout: 300_000,
  })
  const verifySession = async () => {
    // A long route compile can leave the request context with an idle socket.
    // Only retry ECONNRESET on this idempotent read, never the credentials POST.
    const response = await page.request.get("/api/auth/session", { timeout: 180_000, maxRetries: 1 })
    expect(Boolean((await response.json()).user?.id)).toBe(true)
  }
  await verifySession()
  let documents = 0
  page.on("request", request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++
  })
  const league = encodeURIComponent(AF_QA_LEAGUE!)
  for (const [path, selector] of [
    ["/core", ".af-td-top h1"],
    [`/core?league=${league}`, ".af-lho-title"],
    [`/core/commissioner?league=${league}`, "[data-testid=commissioner-headline],.af-ch-title"],
    ["/core/players", ".af-pf-title"],
    ["/core/notifications", ".af-nt-heading"],
    ["/settings?tab=notifications", "fieldset:has([data-testid=notifications-categories]) h2"],
    ["/import?provider=fantrax", ".af-im-title"],
  ]) {
    await test.step(path.split("?")[0], async () => {
      const before = documents
      const response = await page.goto(path, { waitUntil: "domcontentloaded", timeout: 900_000 })
      expect(response?.ok()).toBe(true)
      const heading = page.locator(selector).first()
      await expect(heading).toBeVisible({ timeout: 180_000 })
      await expect(heading).toHaveCSS("font-family", /Anton|Sedgwick/) // "All set" is in the script face
      await page.evaluate(async () => { await document.fonts.ready })
      if (path === "/core" && process.env.AF_QA_PREBUILT === "1" && (browserName === "chromium" || browserName === "webkit")) {
        await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker?.controller), { timeout: 60_000 }).toBe(true)
      }
      for (const width of [320, 375, 390, 430, 768, 1024, 1366, 1440, 1920]) {
        await page.setViewportSize({ width, height: width < 500 ? 844 : 900 })
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), {
          timeout: 30_000, message: `Document overflow at ${width}px`,
        }).toBeLessThanOrEqual(0)
        if (path === "/core" || path === "/core/players" || path.startsWith("/core/commissioner?")) {
          const bubble = page.locator(".af-cm-launch")
          await expect(bubble).toBeVisible()
          await expect.poll(() => bubble.evaluate(button => {
            const b = button.getBoundingClientRect()
            return Array.from(document.querySelectorAll(".af-content :is(a[href],button,input,select,summary,textarea)"))
              .filter(el => {
                const r = el.getBoundingClientRect()
                if (!r.width || !r.height) return false
                // A full-width row that only runs under the bubble at one end is still easy to tap.
                const x = Math.min(r.right, b.right) - Math.max(r.left, b.left), y = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)
                return x > 0 && y > 0 && x * y > r.width * r.height * 0.25
              }).length
          }), { message: `Chat covers a control at ${width}px` }).toBe(0)
        }
      }
      await verifySession()
      expect(documents - before, "Unexpected document navigation during layout checks").toBe(1)
    })
  }

  const player = process.env.AF_QA_PLAYER
  if (player) {
    await test.step("mobile player profile clears the chat launcher", async () => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`/core/players?player=${encodeURIComponent(player)}`, { waitUntil: "domcontentloaded" })
      const close = page.locator(".af-pf-psheet[data-open] .af-pf-psheet-close")
      const chat = page.locator(".af-cm-launch")
      for (const width of [320, 375, 390, 430, 720]) {
        await page.setViewportSize({ width, height: 844 })
        await expect(close).toBeVisible()
        await expect(chat).toBeHidden()
      }
      await close.click()
      await expect(close).toBeHidden()
      await expect(chat).toBeVisible()
      await chat.click()
      await expect(page.locator(".af-cm").first()).toBeVisible()
      await expect.poll(() => new URL(page.url()).searchParams.has("player")).toBe(false)
      await verifySession()
    })
  }
})
