import { expect, test, type APIRequestContext } from "@playwright/test"

/**
 * Landing click audit, retargeted (again) at the landing `/` actually renders.
 *
 * `/` renders LandingV4 now (see app/page.tsx). This spec has already been
 * re-pointed once — from the scrollytelling landing to LandingNocturne — and
 * both times the failure read as a broken homepage rather than a replaced one:
 * every `nocturne-*` testid resolved to nothing. The ids it drives are now
 * `landing-nav-sign-in`, `landing-nav-primary` and `landing-hero-primary` on
 * LandingV4 itself, so the next redesign has a contract to carry forward
 * instead of a spec to discover.
 *
 * Kept: the parts that describe any landing page — that it renders, that its
 * internal links resolve, that the tool pages it advertises are reachable, and
 * that neither breakpoint scrolls sideways. Those were the assertions actually
 * earning their keep.
 *
 * Dropped: the theme-toggle and language-toggle sequences, and the mobile
 * sticky-CTA block. LandingV4 ships no theme control and no sticky mobile CTA;
 * its language switch is a pair of plain `/?lang=` links, which the link
 * sweep below already covers. Asserting more than that would be asserting a
 * different page than the one users get.
 */

test.describe("@growth landing page click audit", () => {
  test("isolated signup, session reload and mobile logout @db", async ({ page, baseURL }) => {
    test.skip(process.env.AF_E2E_TURBO !== "1" || !baseURL || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(baseURL) ||
      !process.env.DATABASE_URL || new URL(process.env.DATABASE_URL).hostname !== "127.0.0.1",
      "Requires the isolated local Playwright server")
    test.setTimeout(900_000)
    const { registerAndLoginTo } = await import("./helpers/auth-flow")
    await registerAndLoginTo(page, null)
    await page.setViewportSize({ width: 390, height: 844 })
    for (const path of ["/", "/?lang=es"]) {
      await page.goto(path, { waitUntil: "domcontentloaded", timeout: 600_000 })
      await expect(page.getByTestId("landing-mobile-primary")).toHaveAttribute("href", "/core")
      await expect(page.getByTestId("landing-commish-primary")).toHaveAttribute("href", "/import")
      await expect(page.getByTestId("landing-alerts-primary")).toHaveAttribute("href", "/core/players")
      await expect(page.getByTestId("landing-hero-primary")).toBeVisible()
      await page.reload({ waitUntil: "domcontentloaded" })
      await expect(page.locator(".af-lp-mobile-actions .aft-exit")).toBeVisible()
    }
    await expect(page.locator("[data-step][aria-pressed]").first()).toBeVisible()
    await page.locator(".af-lp-mobile-actions .aft-exit").click()
    await expect(page.getByTestId("landing-mobile-sign-in")).toBeVisible({ timeout: 90_000 })
    const session = await page.request.get("/api/auth/session")
    expect(session.ok()).toBe(true)
    expect((await session.json()).user).toBeFalsy()
  })

  for (const path of ["/", "/?lang=es"]) {
    test(`demo scoring toggle includes its visible label in its accessible name on ${path}`, async ({ page }) => {
      await page.goto(path, { waitUntil: "domcontentloaded" })
      await expect(page.locator("[data-premium]")).toHaveAccessibleName(/^TE \+0\.5\s+.+/)
    })
  }

  test.describe.configure({ timeout: 240_000 })

  /**
   * GET that survives the dev server restarting underneath it.
   *
   * `next dev` restarts itself when its heap fills, and a walk over two dozen routes nobody has
   * compiled yet is the kind of work that fills it. A restart reads here as `socket hang up
   * (ECONNRESET)` on whichever link was in flight, which is not that link being dead. Only a
   * transport failure is retried; an HTTP status, 404 and 500 included, is always the answer.
   */
  async function getReachable(request: APIRequestContext, href: string) {
    let lastError: unknown
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        return await request.get(href)
      } catch (error) {
        lastError = error
        if (!/ECONNRESET|ECONNREFUSED|socket hang up/i.test(String((error as Error)?.message ?? error))) throw error
        await new Promise((resolve) => setTimeout(resolve, 5_000 * attempt))
      }
    }
    throw lastError
  }

  test("full click audit: links, tool pages, desktop layout", async ({ page, request }) => {
    /*
     * THE 240s LIMIT WAS SHORTER THAN THE WALK. It is about 27 routes (18 landing links today,
     * plus the 9 tool pages), each one the dev server's first sight of it. Read link by link on
     * two core runs, `/core/partners` alone took 78s and 81s; the furthest any attempt got in
     * seven runs was 22 routes answered, and none of the 21 attempts finished. The rest of the
     * failures were a server restart resetting the link in flight (see getReachable).
     */
    test.setTimeout(720_000)
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto("/", { waitUntil: "domcontentloaded" })

    await expect(page.getByTestId("landing-nav-sign-in")).toBeVisible()
    await expect(page.getByTestId("landing-nav-primary")).toBeVisible()
    await expect(page.getByTestId("landing-hero-primary")).toBeVisible()
    // The headline ships server-rendered — a "Loading…" shell here would mean
    // crawlers and link previews see nothing.
    await expect(page.locator("h1").first()).toBeVisible()

    // Verify all internal links on the landing surface resolve.
    const hrefs = await page.locator("a[href]").evaluateAll((links) => {
      const origin = window.location.origin
      const unique = new Set<string>()

      for (const node of links) {
        const raw = node.getAttribute("href")
        if (!raw || raw.startsWith("mailto:") || raw.startsWith("tel:")) continue
        const url = new URL(raw, origin)
        if (url.origin !== origin) continue
        if (url.pathname.startsWith("/api")) continue
        unique.add(`${url.pathname}${url.search}`)
      }

      return Array.from(unique)
    })

    expect(hrefs.length, "landing page should link somewhere").toBeGreaterThan(0)

    for (const href of hrefs) {
      const res = await getReachable(request, href)
      // A gated route answering 307 to /login is reachable; a 404 or 500 is not.
      expect(res.status(), `Expected landing link ${href} to be reachable`).toBeLessThan(400)
    }

    // Verify core tool pages load.
    const toolRoutes = [
      "/trade-analyzer",
      "/waiver-wire",
      "/draft-helper",
      "/player-comparison",
      "/matchup-simulator",
      "/fantasy-coach",
      "/war-room",
      "/brackets",
      "/bracket",
    ]
    for (const route of toolRoutes) {
      const res = await getReachable(request, route)
      expect(res.status(), `Expected tool page ${route} to be reachable`).toBeLessThan(400)
    }

    const desktopHasOverflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth + 2
    })
    expect(desktopHasOverflow).toBeFalsy()
  })

  test("mobile layout click audit: 320–430px rendering, menu, and hero CTA", async ({ page }) => {
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/", { waitUntil: "domcontentloaded" })

      await expect(page.locator("h1").first()).toBeVisible()
      await expect(page.getByTestId("landing-player-check-input")).toBeVisible()
      await expect(page.getByTestId("landing-player-check-submit")).toBeInViewport()
      await expect(page.getByTestId("landing-hero-primary")).toBeVisible()
      await expect(page.getByTestId("landing-mobile-primary")).toBeVisible()

      const measurements = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>(".af-lp-nav")
        const mobileCta = document.querySelector<HTMLElement>("[data-testid='landing-mobile-primary']")
        const menu = document.querySelector<HTMLElement>(".af-lp-mobile-menu summary")
        return {
          overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
          navHeight: nav?.getBoundingClientRect().height ?? 0,
          ctaHeight: mobileCta?.getBoundingClientRect().height ?? 0,
          menuWidth: menu?.getBoundingClientRect().width ?? 0,
          menuHeight: menu?.getBoundingClientRect().height ?? 0,
        }
      })
      expect(measurements.overflow, `${width}px landing page scrolls sideways`).toBeFalsy()
      // Two rows by design below 640px (home-tour.css, 2026-12-15): crest and menu on the first,
      // the EN / ES switch with Sign in and Sign up on the second. Measured 117px at 320px. A third
      // row would be about 170px, so this still catches the header wrapping again.
      expect(measurements.navHeight, `${width}px mobile header should be at most two rows`).toBeLessThanOrEqual(128)
      expect(measurements.ctaHeight, `${width}px mobile CTA target`).toBeGreaterThanOrEqual(44)
      expect(measurements.menuWidth, `${width}px menu target width`).toBeGreaterThanOrEqual(44)
      expect(measurements.menuHeight, `${width}px menu target height`).toBeGreaterThanOrEqual(44)

      await page.locator(".af-lp-mobile-menu summary").click()
      await expect(page.getByTestId("landing-mobile-sign-in")).toBeVisible()
      await expect(page.locator(".af-lp-mobile-panel")).toBeVisible()
    }

    // Keep the original conversion contract after the full width matrix.
    await page.locator(".af-lp-mobile-menu summary").click()
    // One section below the hero since 2026-12-31: a Sleeper username opens the League Health page.
    await page.getByTestId("landing-report-username").fill("af-click-audit")
    await page.getByTestId("landing-hero-primary").click()
    await expect(page).toHaveURL(/\/league-health\?.*u=af-click-audit/, { timeout: 60_000 })
  })
})
