import { expect, test, type Page } from '@playwright/test'
import { expectLeagueWorkspaceReady, leagueWorkspace, openLeagueSection } from './helpers/leagueWorkspace'

test.describe.configure({ timeout: 180_000 })

const HARNESS_PATH = '/e2e/nfl-redraft-league-dashboard'
const FIXTURE_LEAGUE_ID = 'e2e-nfl-redraft-fixture'

/*
 * The shell's internal fetches 404 in dev and can keep the network busy. An unbounded
 * networkidle wait used the whole 180s test budget, so bound it and rely on the
 * workspace waits for readiness.
 */
const NETWORK_IDLE_TIMEOUT_MS = 10_000

/*
 * Rewritten 2026-12-22 against the league workspace. This spec used to wait for
 * `g32-nfl-redraft-home` (NflRedraftLeagueHomeDashboard) and the `league-tab-group-draft`
 * pill. Neither renders on this page any more: the shell draws NativeLeagueWorkspace, and
 * a pre-draft league opens on its "Draft day" screen. See e2e/helpers/leagueWorkspace.ts.
 */
async function gotoHarnessReady(page: Page): Promise<void> {
  await page.goto(HARNESS_PATH, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.getByTestId('nfl-redraft-league-dashboard-harness').waitFor({ state: 'visible', timeout: 120_000 })
  await page.waitForLoadState('networkidle', { timeout: NETWORK_IDLE_TIMEOUT_MS }).catch(() => null)
  await expectLeagueWorkspaceReady(page)
}

test.describe('@nfl-redraft @league-shell pre-draft-home', () => {
  test('a pre-draft league opens on its Draft day screen with the ways in a commissioner needs', async ({ page }) => {
    await gotoHarnessReady(page)

    // Opening the league must not bounce the user to another route.
    expect(new URL(page.url()).pathname).toBe(HARNESS_PATH)

    const workspace = leagueWorkspace(page)
    await expect(workspace.getByRole('heading', { name: 'E2E NFL Redraft', level: 1 })).toBeVisible()
    await expect(workspace.getByRole('heading', { name: 'Draft day', level: 1 })).toBeVisible()

    // The fixture has 3 claimed teams in a 12-team league.
    await expect(workspace).toContainText('3 of 12 joined')

    // The three things a commissioner can do before a draft exists.
    const draftRoom = workspace.getByRole('link', { name: 'Enter draft room', exact: true })
    await expect(draftRoom).toBeVisible()
    await expect(draftRoom).toHaveAttribute('href', `/league/${FIXTURE_LEAGUE_ID}/draft`)
    await expect(workspace.getByRole('button', { name: 'Share invite link', exact: true })).toBeVisible()
    const mockDraft = workspace.getByRole('link', { name: 'Practice with a mock draft', exact: true })
    await expect(mockDraft).toBeVisible()
    await expect(mockDraft).toHaveAttribute('href', new RegExp(`^/mock-draft\\?leagueId=${FIXTURE_LEAGUE_ID}`))

    // The Draft section is reachable from the navigation and keeps the user on this page.
    await openLeagueSection(page, 'Draft')
    expect(new URL(page.url()).pathname).toBe(HARNESS_PATH)
    await expect(workspace).toBeVisible()
  })
})
