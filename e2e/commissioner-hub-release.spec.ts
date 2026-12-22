import { expect, test } from '@playwright/test'
import { encode } from 'next-auth/jwt'
import { hasFeatureAccessForPlans } from '../lib/subscription/feature-access'
import { clickHydrated } from './helpers/hydration'

const guide = '/e2e/commissioner-hub-guide'
const flag = {
  id: 'hub-release-case',
  flagType: 'collusion',
  severity: 'high',
  status: 'open',
  summary: 'The traded assets have a 65% value gap.',
  aiConfidence: 0,
  tradeTransactionId: 'test-trade',
  affectedTeamNames: ['Eastside', 'Westside'],
  createdAt: '2026-10-25T14:00:00Z',
  evidenceJson: {
    reviewModel: 'trade-review',
    team1: { rosterId: 'east', teamName: 'Eastside' },
    team2: { rosterId: 'west', teamName: 'Westside' },
    assetsTeam1Gave: [{ name: 'Sample QB', position: 'QB', estimatedValue: 100 }],
    assetsTeam2Gave: [{ name: 'Sample RB', position: 'RB', estimatedValue: 35 }],
    valuation: { status: 'priced' },
    valueDifferentialPct: 65,
  },
}

test.describe('Commissioner Hub release', () => {
  test.describe.configure({ timeout: 180_000 })

  test.beforeEach(async ({ page, baseURL }) => {
    if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname)) {
      throw new Error('Commissioner Hub fixture checks require a local Next.js server.')
    }
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/confirm-age') {
        return route.fulfill({ json: { confirmed: true } })
      }
      return route.fulfill({ status: 404, json: {} })
    })
  })

  test('opens on Needs you and distinguishes a chopped team from an inactive dynasty manager', async ({ page }) => {
    await page.goto(guide + '?format=guillotine&plan=supreme', { waitUntil: 'domcontentloaded' })
    const tasks = page.locator('#ch-tasks')
    await expect(tasks.getByRole('heading', { name: 'Needs you now' })).toBeVisible()
    await expect(tasks).toContainText('Nothing needs attention right now.')
    await expect(page.getByTestId('hub-fold-ch-members')).not.toHaveAttribute('open', '')
    await page.getByTestId('hub-fold-ch-members').locator(':scope > summary').click()
    await expect(page.getByTestId('hub-fold-ch-members')).toContainText('Active Team')
    await expect(page.getByTestId('hub-fold-ch-members')).not.toContainText('Week Two Team')

    await page.goto(guide + '?format=dynasty&plan=supreme', { waitUntil: 'domcontentloaded' })
    await expect(tasks).toContainText('Week Two Team')
    await tasks.getByRole('link', { name: 'View manager activity' }).click()
    await expect(page.getByTestId('hub-fold-ch-members')).toHaveAttribute('open', '')
    await expect(page.getByTestId('hub-fold-ch-members').getByText('Week Two Team')).toBeVisible()
  })

  test('shows roto standings and explains why there is no matchup schedule check', async ({ page }) => {
    await page.goto(guide + '?format=roto&plan=supreme', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('link', { name: 'Roto standings' })).toHaveAttribute('href', /\?view=standings$/)
    await expect(page.locator('#ch-tasks')).not.toContainText('Unequal schedules')
    const health = page.getByTestId('hub-fold-ch-health')
    await health.locator(':scope > summary').click()
    await expect(health.getByText('Rotisserie ranks season-long categories without head-to-head matchups.')).toBeVisible()
  })

  test('keeps premium trade flags and activity depth out of the free view', async ({ page }) => {
    await page.goto(guide + '?format=dynasty&plan=free')
    const tasks = page.locator('#ch-tasks')
    await expect(tasks).toContainText('Week Two Team')
    await expect(tasks.getByRole('link', { name: 'Open review' })).toHaveCount(0)
    const members = page.getByTestId('hub-fold-ch-members')
    await members.locator(':scope > summary').click()
    await expect(members).toContainText('AF Commissioner')
  })

  for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
    test('keeps chart, activity and export controls usable at width ' + viewport.width, async ({ page }) => {
      await page.setViewportSize(viewport)
      const now = new Date()
      const today = now.toISOString().slice(0, 10)
      const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10)
      await page.route('**/health-summary', (route) => route.fulfill({ json: {
        score: { available: false, reason: 'Fixture for historical scores' },
        managersRead: true,
        managers: [],
        measuredHistory: [{ day: yesterday, score: 71 }, { day: today, score: 75 }],
      } }))
      await page.route('**/commissioner-operations?panel=activity', (route) => route.fulfill({ json: {
        source: 'Recorded manager activity', through: today, inactivityDays: 14,
        rows: [
          { id: 'active', name: 'Active Team', state: 'recorded', activeDays: [today], activeWeeks: [], months: {} },
          { id: 'unknown', name: 'Unknown Team', state: 'unverified', activeDays: [], activeWeeks: [], months: {} },
        ],
      } }))
      await page.goto(guide + '?format=guillotine&plan=supreme', { waitUntil: 'domcontentloaded' })
      const charts = page.getByTestId('commissioner-visuals')
      /*
       * THE PANEL THIS TEST WAS WRITTEN FOR GAINED TWO VIEWS (#4688, #4691, 2026-12-09), and the
       * test kept describing the old one. Manager activity now opens on "Columns" (managers active
       * by week); the per-manager cells this test checks are the "Calendar" view, one click away.
       * The health history is a plotted line whose points are buttons, where it used to be one
       * <span> per score. And every chart's export buttons sit inside a closed "Export chart"
       * disclosure. Nothing here was removed from the product; the test just has to get to it.
       */
      const activityView = charts.getByRole('group', { name: 'Manager activity view' })
      const calendar = activityView.getByRole('button', { name: 'Calendar', exact: true })
      await clickHydrated(calendar)
      await expect(calendar).toHaveAttribute('aria-pressed', 'true')
      await expect(charts.getByRole('button', { name: /Active Team, week of .+, 1 active day/ })).toBeVisible()
      await expect(charts.getByRole('button', { name: /Unknown Team, week of .* activity unverified/ }).first()).toHaveText('—')
      // Two recorded scores in the fixture, so two points on the health line.
      await expect(charts.getByRole('figure', { name: 'Measured league health history' }).getByRole('button')).toHaveCount(2)
      const chartCell = charts.getByRole('button', { name: /Active Team, week of .+, 1 active day/ })
      await chartCell.focus()
      await page.keyboard.press('Enter')
      // Each chart has its own status line now, so name the one this cell fills.
      await expect(charts.getByRole('status').filter({ hasText: 'Active Team' })).toContainText(today)
      const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      expect(horizontalOverflow).toBe(false)
      // The activity chart's own export disclosure (its label names the view on screen).
      const activityExport = charts.locator('details.af-ch-export').filter({
        has: page.locator('summary[aria-label="Export chart · Manager activity calendar"]'),
      })
      await activityExport.locator('summary').click()
      const download = page.waitForEvent('download')
      await activityExport.getByRole('button', { name: 'Download CSV', exact: true }).click()
      expect((await download).suggestedFilename()).toBe('commissioner-manager-activity.csv')
      if (viewport.width === 1440) {
        await activityExport.getByRole('button', { name: 'Copy chart image', exact: true }).click()
        await expect(activityExport.getByRole('status').filter({ hasText: /Chart copied\.|Chart downloaded\./ })).toBeVisible({ timeout: 15000 })
      }
      await charts.getByRole('link', { name: 'Full activity calendar' }).click()
      await expect(page.getByTestId('hub-operations-activity')).toHaveAttribute('open', '')
    })
  }

  test('pages through older Yahoo trades and keeps the unresolved counts visible', async ({ page }) => {
    let requests = 0
    await page.route('**/commissioner-operations*', async (route) => {
      const panel = new URL(route.request().url()).searchParams.get('panel')
      if (panel === 'activity') return route.fulfill({ json: { rows: [] } })
      if (panel === 'integrity') return route.fulfill({ json: { supported: true, yahooArchive: true } })
      const body = route.request().postDataJSON()
      expect(body.action).toBe('yahooArchive')
      requests++
      if (requests === 1) {
        return route.fulfill({ json: { priced: 2, alreadyReviewed: 0, unverified: 1, unpriced: 1, failed: 0,
          next: { id: 'next-yahoo', at: new Date().toISOString() } } })
      }
      expect(body.cursorId).toBe('next-yahoo')
      return route.fulfill({ json: { priced: 1, alreadyReviewed: 1, unverified: 0, unpriced: 0, failed: 0, next: null } })
    })
    await page.goto(guide + '?format=dynasty&plan=supreme')
    const panel = page.getByTestId('hub-operations-integrity')
    await panel.locator(':scope > summary').click()
    await panel.getByText('Review older Yahoo trades', { exact: true }).click()
    await panel.getByRole('button', { name: 'Review archived trades' }).click()
    await expect(panel.getByRole('status')).toContainText('2 graded')
    await panel.getByRole('button', { name: 'Review next batch' }).click()
    await expect(panel.getByRole('status')).toContainText('3 graded')
    await expect(panel.getByRole('status')).toContainText('End of the selected date range.')
  })

  for (const { action, outcome, mobile } of [
    { action: 'Dismiss', outcome: 'dismissed', mobile: false },
    { action: 'Escalate', outcome: 'escalated', mobile: true },
  ] as const) {
    test(`opens the linked flag and records it as ${outcome} for a Supreme commissioner`, async ({ page, baseURL }) => {
      if (mobile) await page.setViewportSize({ width: 390, height: 844 })
      const secret = process.env.NEXTAUTH_SECRET
      if (!secret || !baseURL) throw new Error('Set a local fixture NEXTAUTH_SECRET.')
      const fixtureUser = 'commissioner-release-browser-fixture'
      const session = await encode({ secret, token: { sub: fixtureUser, id: fixtureUser, username: fixtureUser } })
      await page.context().addCookies([{ url: baseURL, name: 'next-auth.session-token', value: session }])

      const plans = ['supreme'] as const
      const status = 'active'
      await page.route('**/api/subscription/entitlements?*', (route) => route.fulfill({
        json: {
          entitlement: { plans, status },
          hasAccess: hasFeatureAccessForPlans(plans, status, 'commissioner_integrity_monitoring'),
          requiredPlan: 'AF Commissioner',
        },
      }))

      let result: 'open' | typeof outcome = 'open'
      await page.route('**/api/leagues/*/integrity', (route) => route.fulfill({
        json: {
          canReview: true,
          openFlags: result === 'open' ? [flag] : [],
          recentDismissed: result === 'dismissed' ? [{ ...flag, status: result }] : [],
          recentEscalated: result === 'escalated' ? [{ ...flag, status: result }] : [],
          stats: { openCollusion: result === 'open' ? 1 : 0 },
        },
      }))
      await page.route('**/api/leagues/*/integrity/flags/' + flag.id, async (route) => {
        expect(route.request().method()).toBe('PATCH')
        expect(route.request().postDataJSON()).toEqual({ status: outcome })
        result = outcome
        return route.fulfill({ json: { flag: { ...flag, status: result } } })
      })

      await page.goto(guide + '?format=dynasty&plan=supreme')
      const tasks = page.locator('#ch-tasks')
      await expect(tasks).toContainText('Eastside / Westside')
      const review = tasks.getByRole('link', { name: 'Open review' })
      await expect(review).toHaveAttribute('href', /\/commissioner\/integrity\?flag=hub-release-case$/)
      await review.click()
      await expect(page).toHaveURL(/\/commissioner\/integrity\?flag=hub-release-case$/, { timeout: 60_000 })
      const caseCard = page.getByTestId('integrity-flag-' + flag.id)
      await expect(caseCard).toHaveAttribute('data-highlight', 'true')
      await expect(caseCard).toContainText('65% value gap')
      await caseCard.getByRole('button', { name: action, exact: true }).click({ timeout: 15_000 })
      await expect(page.getByText('No open flags on file.', { exact: false })).toBeVisible()
      await page.getByRole('button', { name: 'Reviewed (1)' }).click()
      await expect(caseCard.getByText(outcome, { exact: true })).toBeVisible()
      await page.reload()
      await expect(page.getByRole('button', { name: 'Reviewed (1)' })).toHaveAttribute('aria-pressed', 'true')
      await expect(caseCard).toHaveAttribute('data-highlight', 'true')
    })
  }
})
