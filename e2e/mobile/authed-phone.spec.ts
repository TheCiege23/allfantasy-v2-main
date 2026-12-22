import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { expect, test } from "@playwright/test"
import rawBaseline from "./undersized-target-baseline.authed.json"
import { compareTargets, type BaselineTarget } from "./targetRatchet"
import { probeGeometry } from "./geometryProbe"
import { diagnoseStylesheets, probeStylesheets, unstyledFailureMessage, type CssRequestFailure } from "./stylesheetGuard"
import { AUTHED_ROUTES } from "./authedRoutes"
import { loginAs } from "../helpers/credentials-login"
import { clickHydrated } from "../helpers/hydration"
import { TC_TRADE_SEED } from "../../scripts/seed-redraft-trade-walkthrough.constants"

/**
 * The AUTHENTICATED phone gate — the lane `phone-smoke.spec.ts` said belonged
 * somewhere else:
 *
 *   "An authenticated phone journey is worth having and belongs in its own lane."
 *
 * It is separate because the reason that spec is public-routes-only still holds:
 * a seeded database and a login are what make the `core` shards slow and flaky,
 * and the per-PR smoke must stay cheap. So this file is tagged `@db`,
 * `test:e2e:mobile` excludes `@db`, and `test:e2e:mobile:auth` runs only it.
 *
 * 🛑 WHY THESE SCREENS HAVE NEVER BEEN MEASURED ON A PHONE. `/core/*` is
 * auth-gated — `app/core/(shell)/[[...screen]]/page.tsx` redirects to `/login` without a
 * session and to `/import` without a league — so every mobile check the repo had
 * stopped at the marketing routes. Trade Center's phone CSS was written, shipped,
 * and never once rendered at 390px by anything automated. Four of its touch
 * targets turned out to be an equal-specificity coin toss against
 * `.af-core .af-btn { min-height: 36px }`; that was found by reading stylesheets,
 * not by running the app, because nothing could run the app here.
 */

/*
 * ⚠ A SEPARATE BASELINE FROM THE PUBLIC SMOKE, AND NOT FOR TIDINESS.
 * `target-ratchet.test.ts` pins `undersized-target-baseline.json` to cover
 * EXACTLY the routes phone-smoke visits. Adding an authed route to it broke that
 * assertion on the first CI run — correctly. Relaxing the check to a union of two
 * specs would have weakened a guard doing real work to accommodate a new lane.
 */
const BASELINE = rawBaseline as unknown as { routes: Record<string, BaselineTarget[]> }

/** Every league-scoped route falls back to the same picker (`PickALeague`). */
const PICKER_ROOT = ".af-pl"

const MIN_TARGET = 44
const MIN_FIELD_FONT = 16


/**
 * 🛑 THIS SUITE SEEDS LEAGUES AND USERS, SO IT REFUSES TO RUN ANYWHERE BUT A
 * LOCAL DATABASE. In this repo `.env` and `.env.local` are PRODUCTION, and
 * `@prisma/client` populates `process.env` from `.env` on import — so a developer
 * running this locally with no thought would point `seed-redraft-trade-walkthrough`
 * at the live database and create `tc-nfl-league` in it.
 *
 * ⚠ AN ALLOWLIST, NOT A DENYLIST, AND THE DIRECTION MATTERS. This file already
 * records that a `.vercel.app` hostname is not proof you are OFF production —
 * true, and it is why "block the known-bad host" is the wrong shape. Requiring
 * loopback is the conservative inverse: anything unrecognised skips.
 *
 * ⚠ AND IT SKIPS RATHER THAN FAILS. A suite that goes permanently red when it
 * cannot reach a database is a suite people stop reading, and `vitest.setup.db-guard`
 * learned the same thing — skip, so it still appears in the run summary.
 */
function isLoopbackDatabase(): boolean {
  const url = process.env.DATABASE_URL ?? ""
  if (!url) return false
  try {
    const host = new URL(url).hostname
    return host === "127.0.0.1" || host === "localhost" || host === "::1"
  } catch {
    return false
  }
}

const CAN_RUN = isLoopbackDatabase() && Boolean(process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET)

test.describe("@db @mobile authenticated phone contract", () => {
  test.describe.configure({ timeout: 240_000 })
  test.skip(
    !CAN_RUN,
    "Needs a LOOPBACK DATABASE_URL and NEXTAUTH_SECRET. Skipped rather than run: .env/.env.local are production here.",
  )

  /*
   * 🛑 THE CONSTANTS COME FROM A MODULE THAT IMPORTS NOTHING, AND THE SEED ITSELF
   * IS ONLY EVER RUN AS A SUBPROCESS. Both halves matter.
   *
   * `seed-redraft-trade-walkthrough.ts` does `new PrismaClient()` at module scope,
   * and importing `@prisma/client` populates `process.env` from `.env` — production
   * here. Importing it from a spec would do that during test COLLECTION, in every
   * lane, including ones that never touch a database.
   *
   * ⚠ A DYNAMIC `await import()` WAS TRIED FIRST AND FAILED IN CI:
   * `SyntaxError: Cannot use import statement outside a module`. Playwright
   * transpiles a spec's STATIC imports; a runtime dynamic import of a `.ts` file
   * goes to Node's loader, which sees raw TypeScript. The fix is a constants module,
   * not a cleverer import.
   */
  test.beforeAll(() => {
    execFileSync(process.execPath, ["--import", "tsx", resolve(__dirname, "../../scripts/seed-redraft-trade-walkthrough.ts")], {
      stdio: "inherit",
      env: process.env,
    })
  })

  /*
   * 🛑 THIS HOOK WORKS, BUT NOT BY COMPILING ANYTHING. IT ABSORBS A DEV-SERVER
   * RESTART THAT OTHERWISE LANDS INSIDE THE FIRST TEST. Do not remove it.
   *
   * `next dev` (14.2) checks the heap in the `finally` of EVERY request and exits
   * to be respawned once `used_heap_size > 0.8 * heap_size_limit`, logging
   * "Server is approaching the used memory threshold, restarting...". This lane
   * sets no NODE_OPTIONS, so the wrapper's `--max-old-space-size=4096` applies,
   * and global-setup's 33 route compiles leave the heap past that line — so the
   * FIRST request after global-setup trips it. Without this hook, that request is
   * the test's own login, and the navigation issued into the respawn window
   * hangs silently until the 240s test timeout. Measured over 55 mobile-auth jobs
   * up to 2026-09-12, PR #754's run 34717571125 among them:
   *
   *   no hook, no restart                          11 jobs   0 timeouts
   *   no hook, restart at/before test start         8 jobs   0 timeouts
   *   no hook, restart 3–26s into the tests        32 jobs  25 timeouts
   *   this hook (restart fires inside it, 0–3s)     4 jobs   0 timeouts
   *
   * Every one of the 25 timeouts followed a restart. It is NOT a cold compile:
   * global-setup's `/dashboard` hop is redirected to `/core` and already compiles
   * the catch-all, and this hook sees `/core/trades 200 ~1s`, not a 307. The warm
   * fetches' status is irrelevant — their job is to be the request that trips the
   * restart, which is why `/commissioner-os` often logs `skipped (TypeError)`.
   *
   * ⚠ IT IS A RACE, NOT A FIX. One hooked job (34722623272) still flaked with
   * `ECONNREFUSED` in loginAs: the test began before the respawn finished. The
   * lever the core lane already pulled for the same restarts is
   * `NODE_OPTIONS: --max-old-space-size=8192` in `.github/workflows/playwright.yml`.
   * Why a navigation into the window HANGS rather than erroring is not measured.
   */
  test.beforeAll(async ({}, testInfo) => {
    const WARM_TIMEOUT_MS = 180_000
    test.setTimeout(WARM_TIMEOUT_MS * AUTHED_ROUTES.length + 30_000)
    const baseURL = String(testInfo.project.use.baseURL)
    for (const { route } of AUTHED_ROUTES) {
      const started = Date.now()
      try {
        const res = await fetch(`${baseURL}${route}`, {
          redirect: "manual",
          signal: AbortSignal.timeout(WARM_TIMEOUT_MS),
        })
        await res.text().catch(() => "")
        console.log(`[authed-warmup] ${route} ${res.status} ${Date.now() - started}ms`)
      } catch (err) {
        console.log(`[authed-warmup] ${route} skipped (${(err as Error).name}) ${Date.now() - started}ms`)
      }
    }
  })

  for (const { route, login, leagueScopedRoot } of AUTHED_ROUTES) {
    test(`${route} holds the phone contract when signed in`, async ({ page }) => {
      const cssFailures: CssRequestFailure[] = []
      const isStylesheet = (req: { resourceType(): string; url(): string }) =>
        req.resourceType() === "stylesheet" || /\.css(\?|$)/.test(req.url())
      page.on("requestfailed", (req) => {
        if (isStylesheet(req)) cssFailures.push({ url: req.url(), reason: req.failure()?.errorText ?? "request failed" })
      })
      page.on("response", (res) => {
        if (isStylesheet(res.request()) && res.status() >= 400)
          cssFailures.push({ url: res.url(), reason: `status ${res.status()}` })
      })

      const who = login === "commissioner" ? TC_TRADE_SEED.commissionerLogin : TC_TRADE_SEED.managerLogins[0]!
      await loginAs(page, who, TC_TRADE_SEED.password)

      /*
       * 🛑 A LEAGUE-SCOPED ROUTE RENDERS A DIFFERENT SCREEN AT THE SAME PATHNAME,
       * AND THE PREMISE GUARD CANNOT SEE THE DIFFERENCE. `/core/my-team` loads the
       * roster only when a league is in context; with none it renders the
       * cross-league "pick a league" board instead — same URL, no redirect, every
       * assertion below still passing. That is a green My Team that never rendered
       * a roster, which is the same class of false pass the guard below exists for.
       *
       * The league id comes from the seed rather than a literal, so a reseed that
       * renames it fails loudly here instead of silently measuring the picker.
       */
      const target = leagueScopedRoot
        ? `${route}?league=${encodeURIComponent(TC_TRADE_SEED.leagues.nfl.leagueId)}`
        : route
      const response = await page.goto(target, { waitUntil: "domcontentloaded" })
      expect(response?.status(), `${target} should not be an error page`).toBeLessThan(400)

      /*
       * 🛑 THE PREMISE GUARD, AND IT IS THE WHOLE REASON THIS LANE CAN BE
       * TRUSTED. `/core/*` redirects to `/login` without a session and to
       * `/import` without a league. Both redirects render a perfectly valid page
       * with no overflow, no small fields and no undersized targets — so every
       * assertion below would PASS while measuring a screen that is not Trade
       * Center. An authenticated gate that silently tests the signed-out page is
       * the most expensive kind of green.
       */
      const landed = new URL(page.url()).pathname
      expect(landed, `${route} redirected to ${landed} — the session or the seeded league is missing`).toBe(route)

      await page.waitForLoadState("load", { timeout: 30_000 }).catch(() => {})

      /*
       * 🛑 `load` IS NOT READY, AND THIS LANE HAD NO GATE AT ALL. `/core/*` streams:
       * `loading.tsx` covers the SHELL phase and `CoreScreenSkeleton` (`.af-sk-*`)
       * covers the screen body behind it, so `load` can fire over a fallback that
       * has no topbar and therefore no `.af-help-dot`. The ratchet then reports the
       * baselined dots as "no longer undersized — delete them", which is an
       * instruction to delete correct entries because a run measured nothing.
       *
       * Measured across runs of the same commit: `/core` at 212 af elements passes,
       * the same route at 47 fails that way. 47 is the fallback.
       *
       * ⚠ `phone-smoke.spec.ts` HAS GUARDED THIS SINCE IT WAS WRITTEN, and
       * `login-field-probe.spec.ts` documents the exact trap ("probing at `load`
       * measures the loading shell"). This lane simply never adopted it — and
       * `ROUTE_READY_SELECTOR` covers only `/login`, so calling the shared helper
       * would have been a no-op here. Hence a gate expressed in this lane's own
       * terms: the shell's topbar is real, and no skeleton block is left on screen.
       */
      if (route.startsWith("/core")) {
        await expect(
          page.locator(".af-topbar"),
          `${route} never rendered the shell topbar — the phone checks would be measuring a streaming fallback`,
        ).toBeVisible({ timeout: 30_000 })
        await expect(
          page.locator(".af-sk-block"),
          `${route} still showed CoreScreenSkeleton — the screen body had not streamed in`,
        ).toHaveCount(0, { timeout: 30_000 })
      }

      /*
       * 🛑 THE SECOND HALF OF THE PREMISE, FOR LEAGUE-SCOPED ROUTES. The pathname
       * check above cannot distinguish `/core/my-team` WITH a league (the roster,
       * `.af-mt`) from the same path WITHOUT one (the "pick a league" board,
       * `.af-pl`). No redirect happens, so `landed` is identical for both, and the
       * picker is a small tidy page that passes every measurement below.
       *
       * So assert the screen by its own root. Both directions, deliberately: the
       * roster present AND the picker absent. Asserting only the first would still
       * pass if a future layout rendered both, which is exactly the ambiguity this
       * guard exists to remove.
       */
      if (leagueScopedRoot) {
        const screen = await page.locator(leagueScopedRoot).count()
        const picker = await page.locator(PICKER_ROOT).count()
        expect(
          { screen, picker },
          `${route} did not render the league-scoped screen — ` +
            `expected ${leagueScopedRoot} and not the league picker (${PICKER_ROOT}). ` +
            `Since the read-failure fix, a screen that is NEITHER means the load threw: ` +
            `look for "[core/<screen>] read failed" in the server output above, which now ` +
            `names the cause instead of silently falling through to the picker.`,
        ).toEqual({ screen: 1, picker: 0 })
      }

      const stylesheet = await page.evaluate(probeStylesheets)
      console.log(`[stylesheet-guard] ${route} ${JSON.stringify(stylesheet)} cssFailures=${JSON.stringify(cssFailures)}`)

      const verdict = diagnoseStylesheets(stylesheet, cssFailures)
      expect(verdict.styled, unstyledFailureMessage(route, verdict)).toBe(true)

      const report = await page.evaluate(probeGeometry, { minTarget: MIN_TARGET, minFont: MIN_FIELD_FONT })

      /*
       * ⚠ SOFT FROM HERE DOWN, HARD ABOVE — AND THE SPLIT IS THE POINT. The three
       * checks above decide whether this is the right page at all (not an error,
       * not a redirect, actually styled); if one fails, every number below
       * describes the wrong screen, so the test must stop. The four below are
       * independent measurements of the right screen. As hard asserts, the first
       * red one hid the rest: /commissioner-os reported only its 481px overflow,
       * and its four 36px controls surfaced one whole CI round-trip later.
       */
      expect.soft(
        report.overflow,
        `${route} scrolls sideways: scrollWidth ${report.scrollWidth} vs viewport ${report.innerWidth}
` +
          `widest offenders (right edge past the viewport): ${JSON.stringify(report.overflowing)}`,
      ).toBeFalsy()

      expect.soft(
        report.smallFields,
        `${route} has form fields under ${MIN_FIELD_FONT}px, which makes iOS Safari zoom in on focus and never back out`,
      ).toEqual([])

      /*
       * ⚠ TARGETS RATCHET AGAINST THE SAME BASELINE FILE, KEYED BY ROUTE, and
       * these routes start EMPTY because nothing has ever measured them. If the
       * first CI run is red, that is the lane working: it is reporting debt that
       * has been invisible since the screen shipped, not a regression anyone
       * introduced. Baseline what it finds, deliberately, one entry at a time.
       */
      const { regressions, stale } = compareTargets(report.smallTargets, BASELINE.routes[route] ?? [])

      expect.soft(
        regressions,
        `${route} has controls under ${MIN_TARGET}x${MIN_TARGET} that are not in ` +
          /*
           * ⚠ NAME THE AUTHED FILE, NOT THE PUBLIC ONE. This message said
           * `undersized-target-baseline.json` while the spec reads
           * `.authed.json` — so it sent the reader to edit the wrong file, where
           * adding the route would then break `target-ratchet.test.ts`'s
           * "covers exactly the smoke routes" pin. A misleading error message
           * that causes a SECOND failure is worse than a vague one.
           */
          `e2e/mobile/undersized-target-baseline.authed.json — NOT the public baseline,\n` +
          `which target-ratchet.test.ts pins to exactly the three smoke routes.\n` +
          `stylesheet state at measurement: ${JSON.stringify(stylesheet)}`,
      ).toEqual([])

      expect.soft(
        stale,
        `${route} has baseline entries that are no longer undersized — delete them`,
      ).toEqual([])
    })
  }

  /*
   * 🛑 THE LEAGUE TRAY IS CLOSED IN EVERY ROUTE ABOVE, SO NONE OF THEM COULD SEE IT BREAK. Reported from
   * an iPhone 2026-10-08: the open tray was wider than the screen, so iOS panned it sideways and swipes
   * never reached the league list. The page-level overflow probe cannot see that — the tray is
   * `position: fixed` and scrolls itself. `league-tray-layout.spec.ts` gates every PR on the same
   * contract with copied markup; this is the real tray, opened the way a user opens it.
   */
  test("the league tray opens full width and does not pan sideways", async ({ page }) => {
    await loginAs(page, TC_TRADE_SEED.managerLogins[0]!, TC_TRADE_SEED.password)
    /*
     * Two full-screen dialogs can sit over /core for this seeded manager, and either one swallows
     * the tap on the bar. Neither is what this test is about, so both are kept off the screen
     * WITHOUT changing the account: the route tests above measure /core for the same manager.
     *
     * - AgeConfirmationPrompt (`position: fixed; inset: 0; z-index: 9999`): the seed creates
     *   managers with no age confirmation. Its own "Not now" is a sessionStorage flag, set here
     *   before the app runs.
     * - TeamFollowPrompt (`inset: 0; z-index: 9000`): closes itself, without recording a dismissal,
     *   when the follows API answers `follows: null`.
     */
    await page.addInitScript(() => {
      try { sessionStorage.setItem("af_age_prompt_dismissed", "1") } catch { /* storage blocked */ }
    })
    await page.route("**/api/user/team-follows**", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: { sports: [], teams: [], follows: null } })
        : route.fallback(),
    )
    const response = await page.goto("/core", { waitUntil: "domcontentloaded" })
    expect(response?.status(), "/core should not be an error page").toBeLessThan(400)
    expect(new URL(page.url()).pathname, "/core redirected — the session or the seeded league is missing").toBe("/core")
    await expect(page.locator(".af-topbar")).toBeVisible({ timeout: 30_000 })
    await expect(page.locator(".af-sk-block")).toHaveCount(0, { timeout: 30_000 })
    // 60 s: the prompt is in the server HTML and only closes once the page is interactive. On run
    // 51070699837 it was still there after 15 s, on an attempt that began with a 107 s reseed.
    await expect(page.getByTestId("team-follow-prompt")).toHaveCount(0, { timeout: 60_000 })
    await expect(page.getByRole("dialog", { name: "Quick confirmation" })).toHaveCount(0)

    // League-first opens it from the header switcher; the standard shell from More → Leagues
    // (Waivers took the bar's Leagues slot, 2026-11-07).
    const leagueFirstSwitch = page.locator('.af-lf-switch:visible')
    if (await leagueFirstSwitch.count()) {
      await leagueFirstSwitch.first().click()
    } else {
      /*
       * By role, not by item class. The bar is JourneyPrimary now (components/core-app/JourneyNav.tsx,
       * 2026-12-15): still `nav.af-tabbar`, but its items are `.af-journey-link`, so
       * `.af-tabbar button.af-tabbar-item` matched nothing and this click waited out the whole test
       * (240 s, five of six attempts on run 51047728863). The older bar's More button has the same
       * role and name, so this finds either.
       */
      const more = page.locator('.af-tabbar').getByRole('button', { name: 'More', exact: true })
      /*
       * Wait for the bar to be interactive, then confirm the sheet opened. On run 51070699837, Mobile
       * Chrome, the gates above passed in 50 ms and the tap landed 131 ms later on server HTML: it
       * "succeeded", nothing opened, and the next tap waited 223 s for a sheet that was never there.
       * Mobile Safari, slower to reach this line, passed.
       */
      await clickHydrated(more)
      await expect(more).toHaveAttribute('aria-expanded', 'true')
      await page.locator('[data-testid="af-more-leagues"]').click()
    }
    const rail = page.locator(".af-rail")
    await expect(rail).toBeVisible()
    await expect(page.locator(".af-rail-scroll .af-rail-tile").first(), "the tray opened with no leagues in it").toBeVisible()
    // Let the 180ms slide-in finish, or the tiles are measured mid-transform.
    await expect.poll(() => rail.evaluate((el) => getComputedStyle(el).transform)).toBe("none")

    const g = await rail.evaluate((el) => {
      el.scrollLeft = 200
      const panned = el.scrollLeft
      el.scrollLeft = 0
      const outside = [...el.querySelectorAll<HTMLElement>(".af-rail-scroll > .af-rail-tile, .af-rail-foot > .af-rail-tile")]
        .map((t) => t.getBoundingClientRect())
        .filter((r) => r.left < -0.5 || r.right > window.innerWidth + 0.5)
        .map((r) => `${Math.round(r.left)}..${Math.round(r.right)}`)
      return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, panned, outside, innerWidth: window.innerWidth }
    })
    expect(g.scrollWidth, `the open tray is ${g.scrollWidth}px wide in a ${g.clientWidth}px box`).toBeLessThanOrEqual(g.clientWidth)
    expect(g.panned, `a sideways swipe moved the tray ${g.panned}px`).toBe(0)
    expect(g.outside, `tray tiles drawn past the ${g.innerWidth}px screen`).toEqual([])
  })
})
