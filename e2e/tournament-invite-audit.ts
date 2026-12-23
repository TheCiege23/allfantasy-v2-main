import { expect, type Page } from '@playwright/test'

const preview = '/dev/tournament-invite-readiness'

async function fitsViewport(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
}

/**
 * The page scrolls smoothly (`scroll-behavior: smooth`, app/globals.css), so following an in-page link
 * starts an animation. "In viewport" is true long before it ends.
 *
 * Mobile Safari, NFL and MLB invite, failed all three attempts of run 51047728863: the trace has the
 * rules link tapped at 2.9 s and the checkbox tap failing at 3.1 s with "Clicking the checkbox did not
 * change its state", while the page was still travelling. Nobody taps a box 0.2 s after the link that
 * scrolled it off screen. Mobile Chrome passed the same test, and the shorter NBA page passed on both.
 */
async function scrollSettled(page: Page) {
  await expect.poll(async () => {
    const before = await page.evaluate(() => window.scrollY)
    await page.waitForTimeout(150)
    return (await page.evaluate(() => window.scrollY)) === before
  }, { message: 'the page never stopped scrolling', timeout: 10_000 }).toBe(true)
}

export async function auditTournamentInvite(page: Page, sport: 'NFL' | 'NBA' | 'MLB' = 'NBA') {
  let submitted: Record<string, unknown> | null = null
  await page.route('**/api/tournament/season-registration', async route => {
    submitted = route.request().postDataJSON()
    await route.fulfill({ json: { status: 'registered' } })
  })
  await page.goto(preview + '?view=invite&sport=' + sport)
  if (sport !== 'NBA') {
    await expect(page.getByRole('heading', { name: 'Synthetic ' + sport + ' 36-manager pilot' })).toBeVisible()
    await expect(page.getByText(/three drafts and a 12-manager points final/)).toBeVisible()
  }
  await expect(page.getByRole('note')).toContainText('Synthetic browser preview')
  const join = page.getByRole('button', { name: 'Join tournament' })
  await expect(join).toBeDisabled()
  const joinBounds = (await join.boundingBox())!
  const previewNoteBounds = (await page.getByRole('note').boundingBox())!
  expect(joinBounds.y - previewNoteBounds.height).toBeLessThan(page.viewportSize()!.height)
  const rules = page.getByRole('region', { name: 'Published tournament rules' })
  const rulesLink = page.getByRole('link', { name: 'Read the published rules' })
  await expect(rulesLink).toHaveAttribute('href', '#published-tournament-rules')
  expect(await rules.evaluate(section => section.getBoundingClientRect().top)).toBeGreaterThan(joinBounds.y)
  await rulesLink.click()
  await expect(rules.getByRole('heading', { name: 'Published tournament rules' })).toBeInViewport()
  await scrollSettled(page)
  await page.getByLabel('I accept this published tournament rule version').check()
  await join.click()
  await expect(page.getByText('Your tournament place is reserved.')).toBeVisible()
  await expect.poll(() => submitted).toMatchObject({ action: 'join', publicationId: 'synthetic-publication', acceptedHash: 'synthetic-rule-version', acceptedRules: true })
  await fitsViewport(page)
}

export async function auditTournamentAssignment(page: Page, sport: 'NFL' | 'NBA' | 'MLB' = 'NBA') {
  await page.goto(preview + '?view=assigned&sport=' + sport)
  await expect(page.getByRole('link', { name: 'Open my draft room' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Reveal my league' }).click()
  const link = page.getByRole('link', { name: 'Open my draft room' })
  await expect(link).toHaveAttribute('href', '/drafts/synthetic-draft')
  await expect(link).toBeInViewport()
  const box = await link.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  await fitsViewport(page)
}

export async function auditTournamentCommissioner(page: Page) {
  let released = false
  let submitted: Record<string, unknown> | null = null
  await page.route('**/api/tournament/season-setup*', async route => {
    if (route.request().method() === 'POST') {
      submitted = route.request().postDataJSON()
      released = true
      await route.fulfill({ json: { released: true } })
      return
    }
    const league = (key: string, name: string, isReleased: boolean) => ({
      key, name, art: { sideId: 'gold', emblemId: 'basketball' }, division: 'Gold', slots: 8,
      state: 'created', leagueId: 'native-' + key, draftReleased: isReleased, draftId: isReleased ? 'draft-' + key : null,
    })
    await route.fulfill({ json: { setup: {
      freezeId: 'synthetic-freeze', launchReady: false, draftReleaseEnabled: true, scoringSource: null, scoringPeriods: [],
      leagues: [league('one', 'Opening One', true), league('two', 'Opening League with a Very Long Name for Phone Width', released)],
    } } })
  })
  await page.goto(preview + '?view=commissioner')
  await expect(page.getByRole('heading', { name: 'Create opening leagues and drafts' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open draft room' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Release opening draft' }).click()
  await expect.poll(() => submitted).toMatchObject({ action: 'release_draft', tournamentId: 'synthetic-tournament', freezeId: 'synthetic-freeze', key: 'two' })
  await expect(page.getByRole('link', { name: 'Open draft room' })).toHaveCount(2)
  await fitsViewport(page)
}
