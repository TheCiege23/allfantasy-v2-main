import { expect, test } from '@playwright/test'
import { createLeagueId, mockDraftRoomApis, openDraftRoomHarness, prepareDraftRoomUsability } from '../helpers/draftRoomUsability'
import { auditTournamentAssignment, auditTournamentCommissioner, auditTournamentInvite } from '../tournament-invite-audit'

test.describe('NBA tournament invite readiness on phone browsers', () => {
  test.setTimeout(120_000)
  test('entrant accepts rules and joins', async ({ page }) => auditTournamentInvite(page))
  test('assigned manager opens the audited draft link', async ({ page }) => auditTournamentAssignment(page))
  test('commissioner releases a draft and gets its room link', async ({ page }) => auditTournamentCommissioner(page))
})

for (const sport of ['NFL', 'MLB'] as const) test.describe(sport + ' 36-manager pilot on phone browsers', () => {
  test.beforeEach(async ({ context }) => {
    await context.route('**/api/meta/events', route => route.fulfill({ status: 204 }))
  })

  test('manager accepts the rules and reveals the draft link', async ({ page, context }) => {
    await auditTournamentInvite(page, sport)
    // Registration refreshes its route. Inspect the assigned view in a fresh tab of the same device.
    const assignment = await context.newPage()
    try { await auditTournamentAssignment(assignment, sport) }
    finally { await assignment.close() }
  })

  test('draft room player, queue and board controls respond to touch', async ({ page }) => {
    test.setTimeout(180_000)
    const size = page.viewportSize()
    await prepareDraftRoomUsability(page)
    if (size) await page.setViewportSize(size)
    const leagueId = createLeagueId('e2e-' + sport.toLowerCase() + '-tournament-phone')
    await mockDraftRoomApis(page, leagueId, sport)
    await page.goto('/e2e/draft-room?leagueId=' + leagueId + '&sport=' + sport + '&e2eRoom=1', { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await openDraftRoomHarness(page)
    await page.getByTestId('draft-mobile-tab-players').tap()
    const players = page.getByTestId('draft-mobile-layout').getByTestId('draft-player-panel')
    await expect(players.getByTestId('draft-player-card-0')).toBeVisible()
    await expect(players.getByTestId('draft-player-button-0')).toBeVisible()
    for (const tab of ['queue', 'board']) {
      const control = page.getByTestId('draft-mobile-tab-' + tab)
      await control.tap()
      await expect(control).toHaveAttribute('aria-pressed', 'true')
    }
  })
})
