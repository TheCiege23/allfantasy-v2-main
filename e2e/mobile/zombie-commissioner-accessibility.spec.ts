import { expect, test, type Page } from '@playwright/test'
import { clickHydrated } from '../helpers/hydration'
import { buildZombieInventoryPayload, buildZombieLeagueGetPayload, installZombieLeagueE2EMocks } from '../helpers/mockZombieLeagueE2E'

/*
 * The Commissioner Hub (2026-12-02). The phone "Commissioner" button used to open a settings pop-up
 * (CommissionerSettingsModal) and three tests here drove it. Since that date the button opens the league's
 * Commissioner Hub, the one every format shares (ZombieLeagueShell.openOps), so all three waited out their
 * budget for a dialog that never opened: red on every attempt in both phone browsers (run 51047728863).
 *
 * The same panels are drawn in the hub now (components/league-settings/hub/ZombieEditors): its Zombie card
 * opens each weekly tool in place, and League Setup's "Zombie Rules" card holds the Whisperer and serum rules.
 * The real league page needs a signed-in commissioner and a league in the database, so the hub is driven
 * through /e2e/league-settings-hub, which draws the real hub and the real editors for a fixture league and
 * leaves their reads and saves to the spec.
 */
const HUB_LEAGUE_ID = 'kn-2026'
const hubUrl = (tab: 'hub' | 'setup') => `/e2e/league-settings-hub?type=zombie&role=commish&inline=1&tab=${tab}`

/** An opened editor scrolls itself into view smoothly, and a tap that lands mid-scroll can miss its target. */
async function scrollSettled(page: Page) {
  await expect.poll(async () => {
    const before = await page.evaluate(() => window.scrollY)
    await page.waitForTimeout(150)
    return (await page.evaluate(() => window.scrollY)) === before
  }, { message: 'the page never stopped scrolling', timeout: 10_000 }).toBe(true)
}

const sidewaysOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test.describe('@zombie iPhone commissioner accessibility', () => {
  const leagueId = 'e2e-zombie-phone-league'

  test('the phone Commissioner button is a full tap target and opens the Commissioner Hub', async ({ page }) => {
    test.setTimeout(120_000)
    await installZombieLeagueE2EMocks(page, leagueId)
    // The hub is the real league page, which needs a league in the database. Where the button goes is what is
    // under test here; what the hub then draws is the next test.
    await page.route(url => url.pathname === `/league/${leagueId}`, async route => {
      if (route.request().resourceType() !== 'document') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Commissioner Hub</title><main>Commissioner Hub</main>' })
    })
    await page.goto(`/zombie/${leagueId}`)
    // 60 s: the league name arrives after the shell, and on a cold first visit 30 s was not enough once in
    // Mobile Safari (run 51090322855; it passed on retry).
    await expect(page.getByRole('main').getByRole('heading', { name: 'E2E Zombie League' })).toBeVisible({ timeout: 60_000 })

    const opener = page.getByTestId('zombie-mobile-ops')
    await expect(opener).toBeVisible()
    expect(await opener.evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await clickHydrated(opener)
    await page.waitForURL(url => url.pathname === `/league/${leagueId}` && url.searchParams.get('view') === 'commissioner')
  })

  test('the hub keeps the Zombie tools labeled, reachable, and within the phone viewport', async ({ page }) => {
    // The hub page is large and compiles cold on its first visit.
    test.setTimeout(180_000)
    await installZombieLeagueE2EMocks(page, HUB_LEAGUE_ID)
    const overrideWrites: string[] = []
    await page.route('**/api/zombie/commissioner**', async route => {
      if (route.request().method() !== 'GET') {
        overrideWrites.push(route.request().method())
        await route.fulfill({ status: 400, json: { error: 'Viewing controls must not mutate the league.' } })
        return
      }
      await route.fulfill({ status: 200, json: { entries: [] } })
    })
    await page.route('**/api/zombie/status-board**', async route => {
      await route.fulfill({ status: 200, json: {
        sport: 'NFL', tierLabel: null, currentWeek: 3, totalWeeks: 14,
        cadence: { scoringPeriod: 'Thursday to Monday', lineupSummary: 'Lineups lock at each kickoff.', statCorrectionWindow: 'Stat corrections settle on Wednesday.', boardCadenceSummary: 'The board updates once the week is final.' },
        scheduleHint: 'Week 3 settles on Wednesday.',
        weeklyUpdate: { day: 2, hour: 9, autoPost: true, approval: false },
        recentResolutions: [],
      } })
    })
    await page.goto(hubUrl('hub'))

    /*
     * The hub opens on "Needs you now" with its tools folded into four sections (2026-12-05). The Zombie card is
     * inside "Rules and settings", so that section is opened first, as a commissioner would (run 51090322855:
     * the card is not on the page until it is).
     */
    const section = page.getByTestId('hub-door-rules')
    const sectionHead = section.locator('summary')
    await expect(sectionHead).toHaveText('Rules and settings', { timeout: 60_000 })
    expect(await sectionHead.evaluate(head => head.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await clickHydrated(sectionHead)
    await expect(section).toHaveAttribute('open', '')

    const card = page.locator('#af-lsh-zombie')
    await expect(card.getByRole('heading', { name: 'Zombie', exact: true })).toBeVisible()
    const rows = card.locator('button.af-lsh-nav')
    for (const row of ['status', 'updates', 'automation', 'overrides', 'audit', 'paid']) {
      await expect(card.getByTestId(`hub-zombie-${row}`)).toBeVisible()
    }
    const targets = await rows.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height))
    expect(Math.min(...targets)).toBeGreaterThanOrEqual(44)

    // Each row opens its tool in place, under the card, and the others stay one tap away.
    const editor = page.getByTestId('league-settings-inline-zombie')
    for (const [view, content] of [
      ['status', 'Recent weekly resolutions'],
      ['automation', 'Weekly Automation Pipeline'],
      ['overrides', 'Override Player Status'],
      ['audit', 'No audit entries match your filters.'],
    ]) {
      await scrollSettled(page)
      await clickHydrated(card.getByTestId(`hub-zombie-${view}`))
      await expect(editor).toHaveAttribute('data-panel', `zombie-tools:${view}`)
      await expect(page.getByTestId(`zombie-tools-${view}`).getByText(content, { exact: true })).toBeVisible()
      await expect(page.getByTestId('league-settings-inline-failed')).toHaveCount(0)
    }
    await scrollSettled(page)
    await card.getByTestId('hub-zombie-paid').click()
    await expect(editor).toHaveAttribute('data-panel', 'zombie-tools:paid')
    await expect(page.getByTestId('zombie-tools-paid')).toBeVisible()
    await expect(page.getByTestId('league-settings-inline-failed')).toHaveCount(0)
    expect(overrideWrites).toEqual([])
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1)

    await scrollSettled(page)
    await page.getByTestId('league-settings-inline-done').click()
    await expect(editor).toHaveCount(0)
    await expect(card.getByTestId('hub-zombie-status')).toBeVisible()
  })
  test('opens Enhanced Armory from the phone drawer and sends a serum command', async ({ page }) => {
    test.setTimeout(120_000)
    const chimmyDm = { bodies: [] as Array<Record<string, unknown>> }
    await installZombieLeagueE2EMocks(page, leagueId, { chimmyDm })
    await page.goto(`/zombie/${leagueId}`)
    await expect(page.getByTestId('zombie-nav-more')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('zombie-nav-more').click()
    const drawer = page.getByRole('dialog')
    const armoryLink = drawer.locator(`a[href="/zombie/${leagueId}/items"]`)
    await expect(armoryLink).toBeVisible()
    expect(await armoryLink.evaluate(link => link.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await armoryLink.click()

    await expect(page.getByRole('heading', { name: 'The Armory' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('armory-weapons')).toBeVisible()
    const shield = page.getByRole('button', { name: 'Shield me this week' })
    await expect(shield).toBeVisible()
    expect(await shield.evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await shield.click()
    await expect.poll(() => chimmyDm.bodies).toContainEqual(expect.objectContaining({
      leagueId, message: '@Chimmy use serum protect myself',
      commandId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    }))
    await expect(page.getByRole('status').filter({ hasText: /Chimmy received/ })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  })

  test('keeps Simple Zombie focused on serums on a phone', async ({ page }) => {
    test.setTimeout(120_000)
    await installZombieLeagueE2EMocks(page, leagueId)
    await page.route('**/api/zombie/inventory**', async route => {
      await route.fulfill({ status: 200, json: {
        ...buildZombieInventoryPayload(), experienceMode: 'simple',
      } })
    })
    await page.goto(`/zombie/${leagueId}/items`)
    await expect(page.getByRole('heading', { name: 'The Armory' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('armory-serums')).toBeVisible()
    await expect(page.getByTestId('armory-simple-note')).toBeVisible()
    await expect(page.getByTestId('armory-weapons')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Arm Knife/ })).toHaveCount(0)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  })

  test('keeps horde alerts touchable and victory cards readable with reduced motion', async ({ page }) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await installZombieLeagueE2EMocks(page, leagueId)
    await page.route('**/api/zombie/league**', async route => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' || url.pathname !== '/api/zombie/league') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 200, json: {
        ...buildZombieLeagueGetPayload(leagueId),
        hordeSitOuts: { myPendingResponse: { sitOutId: 'sit-out-1', week: 3 } },
        winCards: [{
          role: 'Whisperer', winnerName: 'Whisperer E2E', opponentName: 'E2E Survivors',
          winnerScore: 105, opponentScore: 97, week: 3,
        }],
      } })
    })
    await page.goto(`/zombie/${leagueId}`)
    const bell = page.getByRole('button', { name: /Horde alerts/ })
    await expect(bell).toBeVisible({ timeout: 30_000 })
    expect(await bell.evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    expect(await bell.evaluate(button => button.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44)
    await bell.click()
    await expect(bell).toHaveAttribute('aria-expanded', 'true')
    const accept = page.getByRole('button', { name: 'Sit out' })
    const decline = page.getByRole('button', { name: 'Stay active' })
    await expect(accept).toBeVisible()
    await expect(decline).toBeVisible()
    for (const button of [accept, decline]) {
      const size = await button.evaluate(element => {
        const rect = element.getBoundingClientRect()
        return { width: rect.width, height: rect.height }
      })
      expect(size.width).toBeGreaterThanOrEqual(44)
      expect(size.height).toBeGreaterThanOrEqual(44)
    }
    const cards = page.getByRole('region', { name: 'Horde wins' })
    await expect(cards.getByText('Whisperer E2E wins')).toBeVisible()
    await expect(cards.getByText(/105\.0–97\.0/)).toBeVisible()
    const decoration = cards.locator('article [aria-hidden="true"]')
    expect(await decoration.evaluate(element => getComputedStyle(element).animationName)).toBe('none')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  })
  test('saves NBA Whisperer choices in Zombie Rules, reads them back after reopening, and shows the fixed serum rules', async ({ page }) => {
    test.setTimeout(180_000)
    await installZombieLeagueE2EMocks(page, HUB_LEAGUE_ID)
    const state = { whispererCount: 1, whispererSelectionMode: 'random', whispererAmbushCount: 3, ambushCountPerWeek: 1 }
    const writes: Array<Record<string, unknown>> = []
    await page.route('**/api/zombie/league**', async route => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' || url.pathname !== '/api/zombie/league') {
        await route.fallback()
        return
      }
      const pack = buildZombieLeagueGetPayload(HUB_LEAGUE_ID)
      await route.fulfill({ status: 200, json: { ...pack, league: {
        ...pack.league, status: 'setup', sport: 'NBA', experienceMode: 'enhanced',
        whispererRecord: null, whispererCount: state.whispererCount,
        whispererSelectionMode: state.whispererSelectionMode, whispererAmbushCount: state.whispererAmbushCount,
        config: { whispererSelection: state.whispererSelectionMode, ambushCountPerWeek: state.ambushCountPerWeek,
          serumReviveCount: 2, autoSerumRevive: true },
      } } })
    })
    await page.route('**/api/zombie/settings', async route => {
      if (route.request().method() !== 'PATCH') {
        await route.fallback()
        return
      }
      const body = route.request().postDataJSON() as Record<string, unknown>
      writes.push(body)
      Object.assign(state, body)
      await route.fulfill({ status: 200, json: { zombieLeague: state, config: state } })
    })
    await page.goto(hubUrl('setup'))

    // League Setup's "Zombie Rules" card: its Edit button opens the rules in the card.
    const rules = page.locator('#af-lsh-rules')
    await expect(rules.getByRole('heading', { name: 'Zombie Rules', exact: true })).toBeVisible({ timeout: 60_000 })
    const edit = rules.getByRole('button', { name: 'Edit', exact: true })
    await clickHydrated(edit)
    const editor = page.getByTestId('zombie-rules-editor')
    await expect(editor).toBeVisible()
    await expect(editor.getByLabel('Selection mode', { exact: true })).toBeEnabled()
    await editor.getByLabel('Selection mode', { exact: true }).selectOption('veteran_priority')
    await editor.getByLabel('Whisperer seats', { exact: true }).selectOption('2')
    await editor.getByLabel('Season ambushes', { exact: true }).fill('5')
    await editor.getByLabel('Per-week cap', { exact: true }).fill('2')
    await scrollSettled(page)
    await editor.getByRole('button', { name: 'Save Whisperer settings' }).click()
    await expect(editor.getByRole('status').filter({ hasText: 'Whisperer settings saved' })).toBeVisible()
    await expect.poll(() => writes).toContainEqual({
      leagueId: HUB_LEAGUE_ID, whispererSelectionMode: 'veteran_priority', whispererCount: 2,
      whispererAmbushCount: 5, ambushCountPerWeek: 2,
    })

    /*
     * Serum rules are the same for every sport now and cannot be edited (lib/zombie/zombieItemPolicy: every
     * supported sport is a policy sport). This test saved "3 serums, automatic" for NBA; the panel no longer
     * offers that save, so what is checked is that it says the rules are fixed and shows them read-only.
     */
    await expect(editor.getByText(/automatic revival requires two serums/)).toBeVisible()
    const serums = editor.getByLabel('Serums to revive', { exact: true })
    const automatic = editor.getByLabel('Automatic revival', { exact: true })
    await expect(serums).toBeDisabled()
    await expect(serums).toHaveValue('2')
    await expect(automatic).toBeDisabled()
    await expect(automatic).toBeChecked()
    expect(await automatic.locator('..').evaluate(label => label.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await expect(editor.getByRole('button', { name: 'Save serum settings' })).toBeDisabled()

    // Done closes the editor; opening it again reads the saved choices back from the league.
    await scrollSettled(page)
    await page.getByTestId('league-settings-inline-done').click()
    await expect(editor).toHaveCount(0)
    await scrollSettled(page)
    await edit.click()
    await expect(editor.getByLabel('Selection mode', { exact: true })).toHaveValue('veteran_priority')
    await expect(editor.getByLabel('Whisperer seats', { exact: true })).toHaveValue('2')
    await expect(editor.getByLabel('Season ambushes', { exact: true })).toHaveValue('5')
    await expect(editor.getByLabel('Per-week cap', { exact: true })).toHaveValue('2')
    expect(writes).toHaveLength(1)
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1)
  })

  test('keeps active-season Zombie rules visibly locked in the hub without a save request', async ({ page }) => {
    test.setTimeout(180_000)
    await installZombieLeagueE2EMocks(page, HUB_LEAGUE_ID)
    const writes: string[] = []
    await page.route('**/api/zombie/settings', async route => {
      writes.push(route.request().method())
      await route.fulfill({ status: 409, json: { error: 'Competitive Zombie rules are locked for this season.' } })
    })
    await page.goto(hubUrl('setup'))
    const rules = page.locator('#af-lsh-rules')
    await expect(rules.getByRole('heading', { name: 'Zombie Rules', exact: true })).toBeVisible({ timeout: 60_000 })
    await clickHydrated(rules.getByRole('button', { name: 'Edit', exact: true }))
    const editor = page.getByTestId('zombie-rules-editor')
    await expect(editor.getByText('Competitive Zombie rules are locked for this season.', { exact: true })).toBeVisible()
    await expect(editor.getByLabel('Serums to revive', { exact: true })).toBeDisabled()
    await expect(editor.getByLabel('Automatic revival', { exact: true })).toBeDisabled()
    await expect(editor.getByRole('button', { name: 'Save serum settings' })).toBeDisabled()
    await expect(editor.getByLabel('Selection mode', { exact: true })).toBeDisabled()
    await expect(editor.getByRole('button', { name: 'Save Whisperer settings' })).toBeDisabled()
    expect(writes).toEqual([])
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1)
  })

})
