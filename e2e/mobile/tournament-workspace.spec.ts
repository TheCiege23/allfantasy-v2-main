import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { expect, test, type Page } from '@playwright/test'
import { loginAs } from '../helpers/credentials-login'
import type { SeasonBlueprint } from '../../lib/tournament/seasonBlueprint'

async function fits(page: Page) {
  await expect(page.locator('.af-tourney')).toBeVisible()
  await expect(page.locator('main')).toHaveCount(1)
  await expect(page.locator('[data-af-mode-toggle]')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
}

test('phone layout carries a new tournament from the directory through opening its league @db', async ({ page }) => {
  test.skip(process.env.AF_TOURNAMENT_WORKSPACE_BROWSER !== '1', 'Requires a disposable loopback tournament workspace database')
  test.setTimeout(600_000)
  // The local dev server may compile each route on its first request.
  const navigation = expect.configure({ timeout: 120_000 })
  const database = new URL(process.env.DATABASE_URL ?? '')
  expect([database.hostname, database.pathname]).toEqual(['127.0.0.1', '/af_tournament_workspace'])
  expect(process.env.COMMISH_TENANT_ID).toBe('tournament-workspace')
  const { prisma } = require('../../lib/prisma') as typeof import('../../lib/prisma')
  expect((await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`)[0]?.name).toBe('af_tournament_workspace')
  const { defaultSeasonRules } = require('../../lib/tournament/seasonRules') as typeof import('../../lib/tournament/seasonRules')
  const { seasonContractHash } = require('../../lib/tournament/seasonCalendarVerification') as typeof import('../../lib/tournament/seasonCalendarVerification')
  const { openSeasonRegistration, joinSeasonTournament, freezeSeasonOpeningField } = require('../../lib/tournament/seasonRegistration') as typeof import('../../lib/tournament/seasonRegistration')
  const { provisionNextSeasonLeague } = require('../../lib/tournament/seasonNativeProvisioning') as typeof import('../../lib/tournament/seasonNativeProvisioning')

  const marker = randomUUID()
  const ownerId = 'ux-' + marker
  const password = 'Local-Preview-Only-' + marker
  const name = 'Buffalo Mobile ' + marker.slice(0, 6)
  const email = ownerId + '@example.invalid'
  const entrants = Array.from({ length: 36 }, (_, i) => ownerId + '-' + (i + 1))
  await prisma.tenant.upsert({
    where: { id: 'tournament-workspace' }, update: {},
    create: { id: 'tournament-workspace', slug: 'tournament-workspace', name: 'Tournament workspace UX' },
  })
  await prisma.appUser.create({ data: { id: ownerId, email, username: ownerId, displayName: 'Pilot Commissioner', emailVerified: new Date(), passwordHash: await bcrypt.hash(password, 6) } })

  await page.setViewportSize({ width: 320, height: 740 })
  await loginAs(page, email, password)
  // The fixture represents an existing commissioner who already accepted the age prompt.
  expect((await page.request.post('/api/auth/confirm-age')).ok()).toBe(true)
  await page.route('**/api/meta/events', route => route.fulfill({ status: 204 }))
  await page.route('**/api/analytics/app-open', route => route.fulfill({ status: 204 }))
  await page.goto('/tournament-hub')
  await expect(page.getByRole('heading', { name: 'Your tournaments', level: 1 })).toBeVisible()
  await fits(page)
  const setup = page.getByRole('link', { name: 'Plan tournament', exact: true })
  await expect(setup).toBeInViewport()
  await setup.tap({ timeout: 120_000 })
  await navigation(page.getByRole('heading', { name: 'Choose a tournament format', level: 1 })).toBeVisible()
  await fits(page)
  await page.getByLabel('Opening field').selectOption('3', { timeout: 120_000 })
  await page.getByRole('button', { name: 'Continue to tournament settings' }).tap({ timeout: 120_000 })
  await expect(page.getByRole('heading', { name: 'Tournament settings', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Back to tournament format' }).tap()
  await navigation(page.getByRole('heading', { name: 'Choose a tournament format', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Continue to tournament settings' }).tap()
  await page.getByLabel('Tournament name').fill(name)
  await fits(page)
  const phase = page.waitForResponse(response => response.url().endsWith('/api/tournament/setup') && response.request().method() === 'POST', { timeout: 120_000 })
  await page.getByRole('button', { name: 'Save tournament plan' }).tap()
  const saved = await phase
  expect(saved.status()).toBe(201)
  const { id: tournamentId } = await prisma.tournamentShell.findFirstOrThrow({
    where: { commissionerId: ownerId, name }, select: { id: true },
  })
  await navigation(page).toHaveURL('/tournament-hub/' + tournamentId)
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await fits(page)
  const plannedRooms = page.getByRole('list', { name: 'Tournament rooms' })
  const room = plannedRooms.getByRole('heading', { level: 3 }).first()
  const roomName = await room.innerText()
  await plannedRooms.getByLabel('Preview league: ' + roomName).tap()
  await expect(plannedRooms.getByText('12 seats. The league opens after managers are assigned to this stage.').first()).toBeVisible()
  await expect(plannedRooms.getByRole('link', { name: /^Open league/ })).toHaveCount(0)

  // Supply synthetic calendar evidence only. Registration, field freeze and native provisioning use the production services.
  const event = await prisma.tournamentAuditLog.findFirstOrThrow({ where: { tournamentId, action: 'season_blueprint_created' } })
  const config = event.data as unknown as SeasonBlueprint
  expect(config.participants).toBe(36)
  const hour = 3_600_000
  const kickoff = Date.now() + 21 * 24 * hour
  const at = (hours: number) => new Date(kickoff + hours * hour).toISOString()
  const rules = defaultSeasonRules(config.sport, config.scoring)
  rules.calendar = {
    timezone: 'America/New_York', seasonLabel: 'Synthetic browser season', sourceUrl: 'https://example.invalid/nfl',
    scheduleReviewed: true, regularSeasonStartsAt: at(0), regularSeasonEndsAt: at(config.finalWeek * 168),
    periods: Array.from({ length: config.finalWeek }, (_, i) => ({
      number: i + 1, startsAt: at(i * 168), endsAt: at(i * 168 + 120), finalizesAt: at(i * 168 + 144),
    })),
    drafts: [
      { stage: 1, startsAt: at(-72), completeBy: at(-36) },
      { stage: 2, startsAt: at(config.firstCutWeek * 168 + 12), completeBy: at(config.firstCutWeek * 168 + 36) },
      { stage: 3, startsAt: at(config.secondCutWeek * 168 + 12), completeBy: at(config.secondCutWeek * 168 + 36) },
    ],
  }
  const publishedConfig = { ...config, rules }
  const hash = seasonContractHash({ config: publishedConfig, calendarDigest: marker, acceptExcludedGames: false, acceptPendingGames: false })
  const [publication] = await prisma.$transaction([
    prisma.tournamentAuditLog.create({ data: {
      tournamentId, action: 'season_rules_published', actorType: 'commissioner', actorId: ownerId, targetType: 'tournament', targetId: tournamentId,
      data: { version: 1, sourceRevision: event.id, config: publishedConfig, hash, calendar: { digest: marker, checkedAt: new Date().toISOString(), regularGames: 0, pendingGames: 0, excludedGames: [] }, acceptExcludedGames: false, acceptPendingGames: false },
    } }),
    prisma.tournamentShell.update({ where: { id: tournamentId }, data: { status: 'rules_published' } }),
    prisma.appUser.createMany({ data: entrants.map(id => ({ id, email: id + '@example.invalid', username: id, displayName: id })) }),
  ])
  const invite = await openSeasonRegistration(ownerId, tournamentId, publication.id, at(-96), 0)
  const token = new URL(invite.invitePath, 'http://127.0.0.1').searchParams.get('invite')!
  for (const entrant of entrants) expect((await joinSeasonTournament(entrant, tournamentId, token, publication.id, hash)).status).toBe('registered')
  const { freezeId } = await freezeSeasonOpeningField(ownerId, tournamentId, publication.id)
  expect(await provisionNextSeasonLeague(ownerId, tournamentId, freezeId)).toMatchObject({ created: true, completed: 1, total: 3 })
  const league = await prisma.tournamentLeague.findFirstOrThrow({ where: { tournamentId, leagueId: { not: null } } })

  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('link', { name: 'Open league: ' + league.name })).toBeVisible()
    await fits(page)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await Promise.all([
    page.waitForURL('**/league/' + league.leagueId, { waitUntil: 'domcontentloaded', timeout: 180_000 }),
    page.getByRole('link', { name: 'Open league: ' + league.name }).tap({ timeout: 180_000 }),
  ])
  await navigation(page.getByText(league.name, { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
