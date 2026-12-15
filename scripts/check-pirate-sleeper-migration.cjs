// Called only from the disposable localhost harness after database and process isolation checks.
const assert = require('node:assert/strict')

async function joinThroughPage({ engine, viewport, manager, link, rosterId, base }) {
  const { seatInviteUrl } = require('../lib/league-join/joinLanding.ts')
  const browser = await require('@playwright/test')[engine].launch({ headless: true })
  try {
    const ctx = await browser.newContext({
      viewport,
      storageState: await manager.api.storageState(),
      serviceWorkers: 'block',
    })
    await ctx.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    )
    const page = await ctx.newPage()
    page.setDefaultTimeout(30000)
    const invite = new URL(seatInviteUrl(link, rosterId))
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    // Fresh QA accounts can receive the optional age prompt while the invite loads.
    const agePrompt = page.getByRole('dialog', { name: 'Quick confirmation' })
    await page.addLocatorHandler(agePrompt, async () => {
      await agePrompt.getByRole('button', { name: 'Not now' }).click()
    })
    let submissions = 0
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/leagues/join' && r.method() === 'POST') submissions++
    })
    await page.goto(base + invite.pathname + invite.search, { waitUntil: 'load' })
    const button = page.getByTestId('league-join-button')
    await button.waitFor()
    await page.getByText('Offseason Rehearsal', { exact: false }).first().waitFor()
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      'Join page overflow',
    )
    const [response] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === '/api/leagues/join' && r.request().method() === 'POST'),
      button.click({ timeout: 15000 }),
    ])
    assert.equal(response.request().postDataJSON().rosterId, rosterId)
    assert.equal(response.status(), 200)
    const data = await response.json()
    assert(data.success && data.leagueId && !data.memberOnly)
    // A reload back to /join can still appear successful in the database.
    // Require a direct landing with one POST and no second click.
    await page.waitForURL(
      (u) =>
        u.origin === base &&
        u.pathname === '/league/' + data.leagueId &&
        (!data.preDraft || u.searchParams.get('tab') === 'draft'),
      { waitUntil: 'commit', timeout: 60000 },
    )
    assert.equal(submissions, 1)
    assert.deepEqual(errors, [])
    console.log(engine, viewport.width, 'px invitation sent the intended team through Join League')
  } finally {
    await browser.close()
  }
}

async function signupThroughPage({ db, email, link, rosterId, base, outbox, leagueId, otherManager }) {
  const { seatInviteUrl } = require('../lib/league-join/joinLanding.ts')
  const invite = new URL(seatInviteUrl(link, rosterId))
  const expected = '/join?' + new URLSearchParams({ code: invite.searchParams.get('code'), team: rosterId })
  const browser = await require('@playwright/test').chromium.launch({ headless: true })
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
    await ctx.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    )
    const page = await ctx.newPage()
    page.setDefaultTimeout(25000)
    const errors = []
    let joins = 0
    page.on('pageerror', (e) => errors.push(e.name))
    const post = (path) => (r) => new URL(r.url()).pathname === path && r.request().method() === 'POST'
    page.on('response', (r) => {
      if (post('/api/leagues/join')(r)) joins++
    })
    await page.goto(base + invite.pathname + invite.search)
    await page.getByRole('link', { name: 'Create account & join' }).click()
    await page.getByTestId('signup-title').filter({ hasText: 'Offseason Rehearsal' }).waitFor()
    const open = page.getByTestId('signup-use-email-open')
    if (await open.isVisible()) await open.click()
    const form = page.getByTestId('signup-email-form')
    await form.locator('input[type=email]').fill(email)
    await form.locator('#signup-password').fill('V6!' + require('node:crypto').randomBytes(14).toString('hex'))
    await form.getByRole('checkbox').check()
    const [registration] = await Promise.all([
      page.waitForResponse(post('/api/auth/register')),
      form.locator('button[type=submit]').click(),
    ])
    assert(registration.ok(), 'Registration returned ' + registration.status())
    assert.equal(registration.request().postDataJSON().seatInvite, expected)
    const messages = outbox.filter((m) => m.to === email)
    assert.equal(messages.length, 1, 'Expected one locally captured verification')
    console.log('Mobile invite signup and local mail capture passed')
    await page.waitForURL((u) => u.pathname === '/league/' + leagueId, { waitUntil: 'commit' })
    assert.equal(joins, 1)
    const user = await db.appUser.findUniqueOrThrow({ where: { email }, select: { id: true, emailVerified: true } })
    assert.equal(user.emailVerified, null)
    const mailbox = otherManager
      ? await browser.newContext({ storageState: await otherManager.api.storageState(), serviceWorkers: 'block' })
      : ctx
    const verify = async () => {
      const response = await mailbox.request.get(base + messages[0].testVerificationPath, { maxRedirects: 0 })
      assert([302, 303, 307].includes(response.status()))
      const dest = new URL(response.headers().location, base)
      assert(dest.pathname === '/verify' && !dest.searchParams.has('token'))
      return dest
    }
    const dest = await verify()
    assert.equal(dest.searchParams.get('verified'), 'email')
    assert.equal(dest.searchParams.get('returnTo'), expected)
    assert.equal(dest.searchParams.get('account'), otherManager ? 'other' : null)
    assert((await db.appUser.findUniqueOrThrow({ where: { email } })).emailVerified)
    assert((await verify()).searchParams.has('error'), 'Used verification link should be refused')
    if (otherManager) {
      let attemptedJoins = 0
      await mailbox.route('**/*', (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/leagues/join' && route.request().method() === 'POST') attemptedJoins++
        return url.origin === base ? route.continue() : route.abort()
      })
      const sharedPage = await mailbox.newPage()
      await sharedPage.goto(base + dest.pathname + dest.search)
      await sharedPage.getByRole('button', { name: 'Sign in to that account' }).waitFor()
      await sharedPage.getByRole('link', { name: 'Stay signed in' }).waitFor()
      // Wait past the ordinary verification countdown to rule out an automatic redirect.
      await sharedPage.waitForTimeout(6500)
      assert.equal(new URL(sharedPage.url()).pathname, '/verify')
      assert.equal(attemptedJoins, 0)
      assert.equal(joins, 1)
      assert.deepEqual(errors, [])
      console.log('Shared browser verified the intended email and offered an account switch without joining')
      return user
    }
    await page.goto(base + dest.pathname + dest.search)
    await page.waitForURL((u) => u.pathname + u.search === expected)
    const leagueLink = page.getByRole('link', { name: 'Open league' })
    await leagueLink.waitFor()
    assert.equal(new URL(await leagueLink.getAttribute('href'), base).pathname, '/league/' + leagueId)
    assert.equal(joins, 1)
    assert.deepEqual(errors, [])
    console.log('New manager verified, replay refused, one claim and correct league on return')
    return user
  } finally {
    await browser.close()
  }
}

module.exports = async function checkMigration({ db, tenant, key, addManager, call, base, outbox }) {
  const { SleeperAdapter } = require('../lib/league-import/adapters/sleeper/SleeperAdapter.ts')
  const { bootstrapLeagueFromImport } = require('../lib/league-import/LeagueCreationBootstrapService.ts')
  const {
    materializeRedraftSeasonForImportedLeague,
  } = require('../lib/league-import/canonicalSeasonMaterialization.ts')
  const { confirmLeagueType } = require('../lib/career/leagueTypeConfirmation.ts')
  const { convertImportedLeagueInPlace } = require('../lib/league/convertImportedLeagueInPlace.ts')
  const { isPirateLeague } = require('../lib/pirate/rules.ts')
  const { seedPirateClaims } = require('../lib/pirate/service.ts')
  const players = {}
  const indices = Array.from({ length: 14 }, (_, i) => i)
  const owners = indices.map((i) => ({
    user_id: 'source-' + key + '-' + i,
    display_name: 'Captain ' + (i + 1),
    avatar: 'pilot-' + key + '-' + i,
    metadata: { team_name: 'Ship ' + (i + 1) },
  }))
  const rosters = indices.map((i) => {
    const ids = ['QB', 'RB', 'WR', 'TE'].map((position, j) => {
      const id = 'qa' + key.slice(0, 8) + '-' + i + '-' + j
      players[id] = { name: 'Sample ' + i + ' ' + j, position, team: 'KC' }
      return id
    })
    return {
      roster_id: i + 1,
      owner_id: owners[i].user_id,
      players: ids,
      starters: [ids[0], ids[1], ids[2]],
      settings: { wins: 7, losses: 7 },
    }
  })
  const league = {
    league_id: 'sl-' + key,
    name: 'Offseason Rehearsal',
    season: '2026',
    sport: 'nfl',
    status: 'complete',
    total_rosters: 14,
    commissioner_id: owners[0].user_id,
    settings: { type: 0, num_teams: 14, playoff_week_start: 15, playoff_teams: 6 },
    roster_positions: ['QB', 'RB', 'WR', 'BN'],
    scoring_settings: { rec: 1, pass_td: 4, pass_yd: 0.04, rush_yd: 0.1, rush_td: 6, rec_yd: 0.1, rec_td: 6 },
  }
  // Deliberately reverse the provider's manager order so array-index pairing fails.
  const normalized = await SleeperAdapter.normalize({
    league,
    users: [...owners].reverse(),
    rosters,
    playerMap: players,
  })
  const captain = await addManager(0)
  const userId = captain.id
  await db.playerIdentityMap.createMany({
    data: Object.entries(players).map(([sleeperId, p]) => ({
      sport: 'NFL',
      sleeperId,
      canonicalName: p.name,
      normalizedName: p.name.toLowerCase(),
      position: p.position,
      currentTeam: p.team,
    })),
  })
  // Local equivalent of the existing import shell. No live provider, backfill, or avatar downloads.
  const { createLocalPirateFixture } = require('../lib/domain/localPirateFixture.ts')
  const row = await createLocalPirateFixture(db, { tenantId: tenant.id, userId }, {
    platform: 'sleeper',
    platformLeagueId: league.league_id,
    name: league.name,
    sport: 'NFL',
    season: 2026,
    status: 'complete',
    leagueSize: 14,
    leagueType: 'redraft',
    isDynasty: false,
    isCommissioner: true,
    lastSyncedAt: new Date(),
    syncStatus: 'synced',
    rosterSize: 4,
    settings: { roster_positions: league.roster_positions, scoringSettings: { rules: league.scoring_settings } },
  })
  const leagueId = row.id
  await bootstrapLeagueFromImport(leagueId, normalized, { userId, sourceManagerId: owners[0].user_id })
  const season = await materializeRedraftSeasonForImportedLeague(leagueId)
  assert.equal(season.rosterCount, 14)
  const teams = await db.leagueTeam.findMany({ where: { leagueId } })
  const portrait = (i) => 'https://sleepercdn.com/avatars/thumbs/' + owners[i].avatar
  const seats = indices.map((i) => teams.find((t) => t.externalId === String(i + 1)))
  for (const i of indices) {
    assert.equal(seats[i].avatarUrl, portrait(i))
    assert.equal(seats[i].platformUserId, owners[i].user_id)
    assert.equal(seats[i].claimedByUserId, i === 0 ? userId : null)
  }
  console.log('14 Sleeper portraits mapped by manager ID with reversed input order')
  assert.equal((await confirmLeagueType({ leagueId, userId, type: 'pirate', baseFormat: 'redraft' })).ok, true)
  const confirmations = await db.leagueAuditLog.findMany({
    where: { leagueId, userId, actionType: 'league_type_confirmed' },
    select: { afterState: true },
  })
  assert.deepEqual(confirmations, [{ afterState: { type: 'pirate', column: 'redraft', season: 2026 } }])
  console.log('Commissioner Pirate confirmation recorded once with the redraft base')
  const result = await convertImportedLeagueInPlace(db, { leagueId, userId })
  assert.equal(result.kind, 'converted')
  assert.equal(result.seats, 14)
  const hosted = await db.league.findUniqueOrThrow({ where: { id: leagueId } })
  assert.equal(hosted.platform, 'manual')
  assert.equal(hosted.leagueType, 'redraft')
  assert(isPirateLeague(hosted))
  assert.equal(await seedPirateClaims(leagueId, db), 0)
  const converted = await db.leagueTeam.findMany({ where: { leagueId } })
  const ids = seats.map((t) => converted.find((c) => c.id === t.id).externalId)
  assert.equal(new Set(ids).size, 14)
  const progress = () => call(captain.api, '/api/leagues/join?leagueId=' + leagueId)
  const initial = await progress()
  assert.equal(initial.claim.teamCount, 14)
  assert.equal(initial.claim.claimedCount, 1)
  const code = new URL(initial.inviteLink).searchParams.get('code')
  assert(code && code === initial.inviteCode)
  const join = (manager, i, status = 200) => call(manager.api, '/api/leagues/join', { code, rosterId: ids[i] }, status)
  const check = async (manager, i) => {
    const team = await db.leagueTeam.findUniqueOrThrow({ where: { id: seats[i].id } })
    assert.equal(team.claimedByUserId, manager.id)
    assert.equal(team.avatarUrl, portrait(i))
    const roster = await db.roster.findUniqueOrThrow({ where: { id: ids[i] } })
    assert.equal(roster.platformUserId, manager.id)
    const rr = await db.redraftRoster.findUniqueOrThrow({ where: { id: roster.redraftRosterId } })
    assert.equal(rr.ownerId, manager.id)
    assert.equal(rr.avatarUrl, portrait(i))
    const active = await db.redraftRosterPlayer.findMany({ where: { rosterId: rr.id, droppedAt: null } })
    assert.equal(active.length, 4)
    assert.deepEqual(active.map((p) => p.playerId).sort(), [...roster.playerData.players].sort())
  }
  await check(captain, 0)
  const first = await addManager(1)
  const next = await addManager(2)
  await call(first.api, '/api/leagues/join?leagueId=' + leagueId, null, 404)
  const joinPage = (manager, i, engine, width, height) =>
    joinThroughPage({ manager, rosterId: ids[i], link: initial.inviteLink, base, engine, viewport: { width, height } })
  await joinPage(first, 13, 'webkit', 390, 844)
  assert.equal((await join(first, 12)).alreadyMember, true)
  await check(first, 13)
  assert.match((await join(next, 13, 409)).error, /claimed|taken/i)
  assert.equal((await progress()).claim.claimedCount, 2)
  console.log('Converted league. First seat-specific invitation succeeded and taken seat refused')
  for (let i = 2; i < 14; i++) {
    if (i === 3 || i === 4) {
      const manager = await signupThroughPage({
        db,
        email: 'pilot' + key.slice(0, 7) + i + '@example.invalid',
        link: initial.inviteLink,
        rosterId: ids[14 - i],
        base,
        outbox,
        leagueId,
        otherManager: i === 4 ? first : null,
      })
      await check(manager, 14 - i)
      await check(first, 13)
      assert.equal((await progress()).claim.claimedCount, i + 1)
      continue
    }
    const manager = i === 2 ? next : await addManager(i)
    if (i === 2) await joinPage(manager, 14 - i, 'chromium', 1366, 768)
    else assert((await join(manager, 14 - i)).success)
    await check(manager, 14 - i)
  }
  const final = await progress()
  assert.equal(final.claim.claimedCount, 14)
  assert.equal(final.claim.teamCount, 14)
  assert.equal(await db.roster.count({ where: { leagueId } }), 14)
  assert.equal(await db.pirateClaim.count({ where: { leagueId } }), 0)
  console.log(
    '14 signed-in managers, 13 seat claims, 56 players and all portraits verified through conversion and joining',
  )
}
