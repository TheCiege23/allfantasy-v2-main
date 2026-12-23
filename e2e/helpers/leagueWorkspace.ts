import { expect, type Locator, type Page } from '@playwright/test'
import { clickHydrated } from './hydration'

/*
 * The league page is the WORKSPACE now, not the old tab bar.
 *
 * `LeagueShell` computes `workspaceShell = nativeWorkspace || !embedMode` and renders
 * `LeagueHeader` (the `league-tab-group-*` / `league-tab-*` strip) only when that is false,
 * which leaves it to imported leagues embedded in the dashboard frame. Every other league
 * page renders `NativeLeagueWorkspace`: a "League navigation" landmark whose "This league"
 * group holds one button per section, the active one carrying aria-current="page".
 *
 * Specs that waited on `league-tab-group-league` or on role=tab "Home" timed out every
 * night for that reason. The names below are read from the page snapshot Playwright saved
 * for those failures (run 50920699299), not from memory.
 */
export const LEAGUE_NAV_SECTIONS = ['Draft', 'Team', 'League', 'Trade', 'News', 'Settings'] as const
export type LeagueNavSection = (typeof LEAGUE_NAV_SECTIONS)[number]

export function leagueWorkspace(page: Page): Locator {
  return page.getByTestId('native-league-workspace')
}

export function leagueNav(page: Page): Locator {
  return page.getByRole('navigation', { name: 'League navigation' })
}

/** The "This league" group: the section buttons, without the "Your record" group beside it. */
export function leagueNavSections(page: Page): Locator {
  return leagueNav(page).locator('[data-nav-group]').filter({
    has: page.getByRole('heading', { name: 'This league', exact: true }),
  })
}

export function leagueNavButton(page: Page, section: LeagueNavSection): Locator {
  return leagueNavSections(page).getByRole('button', { name: section, exact: true })
}

export async function expectLeagueWorkspaceReady(page: Page, timeout = 45_000): Promise<void> {
  await expect(leagueWorkspace(page)).toBeVisible({ timeout })
  await expect(leagueNav(page)).toBeVisible({ timeout })
}

/** Clicks a section and waits until the workspace marks it as the current one. */
export async function openLeagueSection(page: Page, section: LeagueNavSection): Promise<void> {
  const button = leagueNavButton(page, section)
  await clickHydrated(button)
  await expect(button).toHaveAttribute('aria-current', 'page', { timeout: 30_000 })
}
