/**
 * NFL redraft league page — player media smoke.
 *
 * Every player headshot URL is forced to 404, then each section of the league workspace
 * is opened in turn. The `<PlayerImage>` onError chain ends in an initials placeholder, so
 * no section may crash the page or unmount the workspace.
 *
 * Rewritten 2026-12-22 against the league workspace: the old version walked the
 * `league-tab-group-*` pills, which this page no longer renders. See
 * e2e/helpers/leagueWorkspace.ts.
 */

import { expect, test, type Page } from '@playwright/test'
import {
  LEAGUE_NAV_SECTIONS,
  expectLeagueWorkspaceReady,
  leagueNavButton,
  leagueWorkspace,
  openLeagueSection,
} from './helpers/leagueWorkspace'

test.describe.configure({ timeout: 180_000 })

const HARNESS_PATH = '/e2e/nfl-redraft-league-dashboard'
const NETWORK_IDLE_TIMEOUT_MS = 10_000

// Settings has its own spec; these are the sections that can show player rows.
const PLAYER_SECTIONS = ['Team', 'League', 'Trade', 'News', 'Draft'] as const

async function gotoHarnessReady(page: Page): Promise<void> {
  await page.goto(HARNESS_PATH, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.getByTestId('nfl-redraft-league-dashboard-harness').waitFor({ state: 'visible', timeout: 120_000 })
  await page.waitForLoadState('networkidle', { timeout: NETWORK_IDLE_TIMEOUT_MS }).catch(() => null)
  await expectLeagueWorkspaceReady(page)
}

test.describe('@nfl-redraft @league-shell player media fallback', () => {
  test('every league section opens without crashing when player images are broken', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error.message ?? error).slice(0, 200)))

    const blockedHosts = ['sleepercdn.com', 'a.espncdn.com', 'media.api-sports.io', 'r2.thesportsdb.com']
    await page.route('**/*', async (route) => {
      const url = route.request().url()
      const isBlockedImage =
        blockedHosts.some((h) => url.includes(h)) &&
        /\.(png|jpg|jpeg|webp)(\?|$)/i.test(url)
      if (isBlockedImage) {
        await route.fulfill({ status: 404, contentType: 'image/png', body: '' })
        return
      }
      await route.continue()
    })

    await gotoHarnessReady(page)

    // The harness has no roster rows, so sections render their empty states. The smoke is
    // that each one opens, becomes the current section, and leaves the workspace mounted.
    for (const section of PLAYER_SECTIONS) {
      await openLeagueSection(page, section)
      await expect(leagueWorkspace(page)).toBeVisible()
      await expect(page.getByTestId('nfl-redraft-league-dashboard-harness')).toBeVisible()
    }

    // After the whole cycle every section is still offered.
    for (const section of LEAGUE_NAV_SECTIONS) {
      await expect(leagueNavButton(page, section)).toBeVisible()
    }
    await expect(leagueWorkspace(page).getByRole('button', { name: 'League settings', exact: true })).toBeVisible()

    expect(pageErrors, 'no uncaught page error while walking the sections').toEqual([])
  })
})
