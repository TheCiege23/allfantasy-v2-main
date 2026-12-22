import { expect, test } from "@playwright/test"
import { waitForHydrated } from "./helpers/hydration"

test.describe.configure({ timeout: 120_000, mode: "serial" })

type MediaTool = "podcast" | "video" | "blog" | "social"

type MediaItem = {
  id: string
  type: MediaTool
  provider: "heygen" | "openai" | "grok"
  status: "completed" | "draft"
  approved: boolean
  title: string
  previewText?: string | null
  previewUrl?: string | null
  playbackUrl?: string | null
  articleSlug?: string | null
  shareUrl: string
  createdAt: string
}

type MockState = {
  generateBodies: Record<MediaTool, Array<Record<string, unknown>>>
  approveBodies: Record<MediaTool, Array<Record<string, unknown>>>
  publishBodies: Record<MediaTool, Array<Record<string, unknown>>>
}

const TOOL_LABELS: Record<MediaTool, string> = {
  podcast: "Fantasy Podcast Generator",
  video: "Video Generator",
  blog: "Blog Generator",
  social: "Social Clip Generator",
}

async function gotoWithRetry(page: Parameters<typeof test>[0]["page"], url: string) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" })
      return
    } catch (error) {
      const message = String((error as Error)?.message ?? error)
      const canRetry =
        attempt < 6 &&
        (message.includes("net::ERR_ABORTED") ||
          message.includes("NS_BINDING_ABORTED") ||
          message.includes("net::ERR_CONNECTION_RESET") ||
          message.includes("NS_ERROR_CONNECTION_REFUSED") ||
          message.includes("Failure when receiving data from the peer") ||
          message.includes("Could not connect to server") ||
          message.includes("interrupted by another navigation"))
      if (!canRetry) throw error
      await page.waitForTimeout(400 * attempt)
    }
  }
}

/**
 * Resolves once the browser's main thread has gone idle (bounded at 3s).
 *
 * `waitForHydrated` says React has REACHED an element. It does not say React has finished: the
 * app router hydrates inside a transition, in slices, and this page was measured misbehaving in
 * that stretch (see ensureToolOpen). An idle callback is starved while those slices are queued,
 * so it is a "the page has stopped starting up" signal that reads no React internal.
 */
async function waitForMainThreadIdle(page: Parameters<typeof test>[0]["page"]) {
  await page
    .evaluate(
      () =>
        new Promise<void>((resolve) => {
          const idle = (window as any).requestIdleCallback as
            | ((callback: () => void, options: { timeout: number }) => void)
            | undefined
          if (!idle) {
            setTimeout(resolve, 250)
            return
          }
          idle(() => resolve(), { timeout: 3_000 })
        })
    )
    .catch(() => null)
}

/*
 * THIS TEST FILLED THE FORM 10-20ms AFTER THE TOOL OPENED, AND THE PAGE DROPPED IT. Read off the
 * recorded steps of all 21 attempts in eight core runs (2026-12-21 and 12-22):
 *
 *   13 untraced attempts (every first and third try)   13 failed `Expected "SOCCER", Received
 *      "NFL"`. The tool opened, the sport and week fields were filled 10-20ms later, and the
 *      page then showed, and sent, its defaults.
 *    8 traced attempts (the first retry records a trace, which slows the gaps between actions)
 *      none failed that way. 4 passed. 3 timed out at 120s: the first card click took effect
 *      late, and the old loop's second card click then waited on a card that had gone. 1 lost
 *      its connection.
 *
 * So the same input is dropped at ~20ms and kept at ~50ms, which is why the "flaky" label was
 * wrong: it was a certain failure on any try that did not happen to be recording.
 *
 * WHY the fields drop input in that window is NOT established: traces exist only for the
 * first retry, and no first retry failed that way. What is established is that it needs input
 * within milliseconds of a click made while the page is still starting up, which no person can
 * do. So this waits for the page instead of racing it, and the assertions stay strict: input
 * dropped AFTER the page has settled would still fail, and should.
 *
 * The old loop also clicked twice per try (a forced click, then a DOM click) with no timeout on
 * either. One bounded click is enough once the card is hydrated.
 */
async function ensureToolOpen(page: Parameters<typeof test>[0]["page"], tool: MediaTool): Promise<boolean> {
  const generateButton = page.getByRole("button", { name: /^Generate /i }).first()
  const card = page.getByTestId(`media-tool-card-${tool}`)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await generateButton.isVisible().catch(() => false)) return true
    await waitForHydrated(card, 15_000)
    await waitForMainThreadIdle(page)
    await card.click({ timeout: 5_000 }).catch(() => null)
    const opened = await generateButton.waitFor({ state: "visible", timeout: 5_000 }).then(
      () => true,
      () => false
    )
    if (opened) return true
    await page.reload({ waitUntil: "domcontentloaded" }).catch(() => null)
  }
  return generateButton.isVisible().catch(() => false)
}

function buildGeneratedItem(tool: MediaTool, count: number): MediaItem {
  const id = `media-${tool}-${count}`
  const createdAt = new Date().toISOString()
  if (tool === "video") {
    return {
      id,
      type: tool,
      provider: "heygen",
      status: "completed",
      approved: false,
      title: "Weekly recap video",
      previewUrl: `https://cdn.example.com/${id}.mp4`,
      playbackUrl: `https://cdn.example.com/${id}.mp4`,
      shareUrl: `/fantasy-media/${id}`,
      createdAt,
    }
  }
  if (tool === "podcast") {
    return {
      id,
      type: tool,
      provider: "heygen",
      status: "completed",
      approved: false,
      title: "Fantasy podcast episode",
      previewUrl: `https://cdn.example.com/${id}.mp4`,
      playbackUrl: `https://cdn.example.com/${id}.mp4`,
      shareUrl: `/fantasy-media/${id}`,
      createdAt,
    }
  }
  if (tool === "blog") {
    return {
      id,
      type: tool,
      provider: "openai",
      status: "draft",
      approved: false,
      title: "Weekly strategy blog",
      previewText: "Actionable strategy insights for this week.",
      articleSlug: `weekly-strategy-${count}`,
      shareUrl: `/blog/weekly-strategy-${count}`,
      createdAt,
    }
  }
  return {
    id,
    type: tool,
    provider: "grok",
    status: "draft",
    approved: false,
    title: "Social clip draft",
    previewText: "League winners and rivalry moments.",
    shareUrl: `/social-clips/${id}`,
    createdAt,
  }
}

async function setupMediaMocks(page: Parameters<typeof test>[0]["page"]): Promise<MockState> {
  const state: MockState = {
    generateBodies: { podcast: [], video: [], blog: [], social: [] },
    approveBodies: { podcast: [], video: [], blog: [], social: [] },
    publishBodies: { podcast: [], video: [], blog: [], social: [] },
  }
  const items = new Map<string, MediaItem>()
  const counts: Record<MediaTool, number> = { podcast: 0, video: 0, blog: 0, social: 0 }

  await page.addInitScript(() => {
    ;(window as any).__mediaWorkflowSharedPayloads = []
    ;(window as any).__mediaWorkflowDownloads = []

    Object.defineProperty(window.navigator, "canShare", {
      configurable: true,
      value: () => true,
    })
    Object.defineProperty(window.navigator, "share", {
      configurable: true,
      value: async (payload: unknown) => {
        ;(window as any).__mediaWorkflowSharedPayloads.push(payload)
      },
    })

    const originalAnchorClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      ;(window as any).__mediaWorkflowDownloads.push({
        href: this.getAttribute("href") ?? "",
        download: this.getAttribute("download") ?? "",
      })
      return originalAnchorClick.call(this)
    }
  })

  await page.route("**/api/media/**", async (route) => {
    const request = route.request()
    if (request.method() !== "POST") {
      await route.continue()
      return
    }
    const pathname = new URL(request.url()).pathname
    const toolMatch = pathname.match(/\/api\/media\/(podcast|video|blog|social)\/?$/)
    if (!toolMatch) {
      await route.continue()
      return
    }

    const tool = toolMatch[1] as MediaTool
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>
    const action = String(body.action ?? "generate").toLowerCase()

    if (action === "generate") {
      state.generateBodies[tool].push(body)
      counts[tool] += 1
      const item = buildGeneratedItem(tool, counts[tool])
      items.set(item.id, item)
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(item) })
      return
    }

    const id = String(body.id ?? "")
    const existing = items.get(id)
    if (!existing) {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Not found" }) })
      return
    }

    if (action === "preview") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(existing) })
      return
    }

    if (action === "approve") {
      state.approveBodies[tool].push(body)
      const updated = { ...existing, approved: true }
      items.set(updated.id, updated)
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) })
      return
    }

    if (action === "publish") {
      state.publishBodies[tool].push(body)
      if (!existing.approved) {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: "Approve content before publishing." }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...existing, publishStatus: "success", publishMessage: "Published." }),
      })
      return
    }

    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Invalid action" }) })
  })

  return state
}

async function runSingleToolAudit(
  page: Parameters<typeof test>[0]["page"],
  tool: MediaTool,
  state: MockState,
  options: { hasDownload: boolean }
) {
  await gotoWithRetry(page, "/media")
  await expect(page.getByRole("heading", { name: "Chimmy Media" })).toBeVisible()
  const opened = await ensureToolOpen(page, tool)
  // This used to `return` here when the tool would not open, so the test passed having audited
  // nothing. A click audit that clicked nothing is a failure.
  expect(opened, `${TOOL_LABELS[tool]} did not open`).toBe(true)
  const sportSelector = page.getByTestId("media-sport-selector")
  await expect(sportSelector).toBeVisible()
  await waitForHydrated(sportSelector)
  await waitForMainThreadIdle(page)

  await sportSelector.selectOption("SOCCER")
  if (tool === "podcast") await page.getByTestId("media-week-label-input").fill("Week 11")
  if (tool === "video") await page.getByTestId("media-video-type-selector").selectOption("sport_specific_content")
  if (tool === "blog") await page.getByTestId("media-blog-category-selector").selectOption("ai_explainer")
  if (tool === "social") await page.getByTestId("media-social-clip-type-selector").selectOption("ai_insight_moments")
  // The form must still show what was chosen: if React never took a change, its next render
  // puts the default back, and this names the field instead of the request body.
  await expect(sportSelector).toHaveValue("SOCCER")
  if (tool === "podcast") await expect(page.getByTestId("media-week-label-input")).toHaveValue("Week 11")

  await page.getByRole("button", { name: /^Generate /i }).first().click()
  await expect.poll(() => state.generateBodies[tool].length).toBeGreaterThan(0)

  const generated = state.generateBodies[tool][0] ?? {}
  expect(String(generated.sport ?? "")).toBe("SOCCER")
  await expect(page.getByText(/Provider:/)).toBeVisible()
  await expect(page.locator(`[data-media-type="${tool}"]`)).toBeVisible()
  await expect(page.getByText(/Approval:/)).toContainText(/pending/i)
  await expect(page.getByRole("button", { name: /^Publish$/ })).toBeDisabled()

  await page.getByRole("button", { name: /^Share$/ }).click()
  await expect
    .poll(async () => page.evaluate(() => (window as any).__mediaWorkflowSharedPayloads.length as number))
    .toBeGreaterThan(0)

  if (options.hasDownload) {
    await expect(page.getByRole("button", { name: /^Download$/ })).toBeVisible()
    await page.getByRole("button", { name: /^Download$/ }).click()
    await expect
      .poll(async () => page.evaluate(() => (window as any).__mediaWorkflowDownloads.length as number))
      .toBeGreaterThan(0)
  } else {
    await expect(page.getByRole("button", { name: /^Download$/ })).toHaveCount(0)
  }

  await page.getByRole("button", { name: /^Approve$/ }).click()
  await expect.poll(() => state.approveBodies[tool].length).toBeGreaterThan(0)
  await expect(page.getByText(/Approval:/)).toContainText(/approved/i)
  await expect(page.getByRole("button", { name: /^Publish$/ })).toBeEnabled()

  await page.getByRole("button", { name: /^Publish$/ }).click()
  const publishDialog = page.getByRole("dialog")
  await expect(publishDialog).toBeVisible()
  await publishDialog.getByRole("button", { name: /^Publish$/ }).click()
  await expect.poll(() => state.publishBodies[tool].length).toBeGreaterThan(0)
  await expect(page.getByText(/success|published/i).first()).toBeVisible()

  const beforeRetry = state.generateBodies[tool].length
  await page.getByRole("button", { name: /^Retry$/ }).click()
  await expect.poll(() => state.generateBodies[tool].length).toBeGreaterThan(beforeRetry)
}

test.describe("@media unified media workflow click audit", () => {
  test("podcast workflow wiring", async ({ page }) => {
    const state = await setupMediaMocks(page)
    await runSingleToolAudit(page, "podcast", state, { hasDownload: true })
  })

  test("video workflow wiring", async ({ page }) => {
    const state = await setupMediaMocks(page)
    await runSingleToolAudit(page, "video", state, { hasDownload: true })
  })

  test("blog workflow wiring", async ({ page }) => {
    const state = await setupMediaMocks(page)
    await runSingleToolAudit(page, "blog", state, { hasDownload: false })
  })

  test("social workflow wiring", async ({ page }) => {
    const state = await setupMediaMocks(page)
    await runSingleToolAudit(page, "social", state, { hasDownload: false })
  })
})
