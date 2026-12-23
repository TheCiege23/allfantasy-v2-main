/**
 * NFL redraft league page — navigation stays small, and settings is one click away.
 *
 * Rewritten 2026-12-22 against the league workspace. The old version counted six tabs in
 * `LeagueHeader` and opened a settings MODAL from `league-header-settings`. This page no
 * longer renders that header: the workspace has a "League navigation" with six sections,
 * and on a league hosted on AF the heading's "League settings" button opens the Settings
 * SECTION (`handleUserTabChange('settings')`), not a dialog. See
 * e2e/helpers/leagueWorkspace.ts.
 *
 * ⚠ Not carried over: the old spec also asserted the commissioner audit-log panel inside
 * the modal. That panel lives in the modal's Commissioner hub, which this page does not
 * open, so those assertions were dropped rather than pointed at a guess.
 */

import { expect, test, type Page } from '@playwright/test'
import { clickHydrated } from './helpers/hydration'
import {
  LEAGUE_NAV_SECTIONS,
  expectLeagueWorkspaceReady,
  leagueNavButton,
  leagueNavSections,
  leagueWorkspace,
} from './helpers/leagueWorkspace'

test.describe.configure({ timeout: 180_000 })

const HARNESS_PATH = '/e2e/nfl-redraft-league-dashboard'
const NETWORK_IDLE_TIMEOUT_MS = 10_000

// Screens that are reached from inside a section, and must not grow into top-level entries.
const FORBIDDEN_TOP_LEVEL = ['War Room', 'AI Coaching', 'Chimmy Coaching', 'History', 'Commissioner Panel', 'Audit Log']

async function gotoHarnessReady(page: Page): Promise<void> {
  await page.goto(HARNESS_PATH, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.getByTestId('nfl-redraft-league-dashboard-harness').waitFor({ state: 'visible', timeout: 120_000 })
  await page.waitForLoadState('networkidle', { timeout: NETWORK_IDLE_TIMEOUT_MS }).catch(() => null)
  await expectLeagueWorkspaceReady(page)
}

test.describe('@nfl-redraft @league-shell settings-gear consolidation', () => {
  test('the league navigation shows exactly six sections and League settings opens the Settings section', async ({ page }) => {
    await gotoHarnessReady(page)

    // 1: exactly the six sections, and nothing else at the top level.
    const sectionButtons = leagueNavSections(page).getByRole('button')
    await expect(sectionButtons).toHaveCount(LEAGUE_NAV_SECTIONS.length)
    for (const section of LEAGUE_NAV_SECTIONS) {
      await expect(leagueNavButton(page, section)).toBeVisible()
    }
    const labels = (await sectionButtons.allTextContents()).map((label) => label.trim())
    for (const forbidden of FORBIDDEN_TOP_LEVEL) {
      expect(labels, `"${forbidden}" must not be a top-level section`).not.toContain(forbidden)
    }

    // 2: the heading's settings button is visible to the commissioner.
    const settingsButton = leagueWorkspace(page).getByRole('button', { name: 'League settings', exact: true })
    await expect(settingsButton).toBeVisible()

    // 3: it opens the Settings section in place: no dialog, same page.
    await clickHydrated(settingsButton)
    await expect(leagueNavButton(page, 'Settings')).toHaveAttribute('aria-current', 'page', { timeout: 30_000 })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe(HARNESS_PATH)
    await expect(leagueWorkspace(page)).toBeVisible()
  })
})
