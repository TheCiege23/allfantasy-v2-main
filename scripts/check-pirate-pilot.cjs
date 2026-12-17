// Run only in a disposable, schema-initialized local PostgreSQL database.
const { spawn, spawnSync } = require('node:child_process')
const { randomBytes, randomUUID } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const url = process.env.PIRATE_LOCAL_TEST_DATABASE_URL
const target = new URL(url)

assert.equal(target.protocol, 'postgresql:')
assert.equal(target.host, '127.0.0.1:57942')
assert.equal(target.username, 'pirateqa')
assert.match(target.pathname, /^\/pirate_pilot(?:_\d+)?$/)
assert(target.password && !target.search && !target.hash)
const base = 'http://127.0.0.1:39287'
if (process.argv[2] !== 'isolated') {
  const { PATH, SystemRoot, TEMP, TMP, USERPROFILE, AF_NEXT_DIST_DIR } = process.env
  const child = spawnSync(
    process.execPath,
    ['--conditions=react-server', '--import', 'tsx', __filename, 'isolated', ...process.argv.slice(2)],
    {
      windowsHide: true,
      stdio: 'inherit',
      env: {
        PATH,
        SystemRoot,
        TEMP,
        TMP,
        USERPROFILE,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        AF_NEXT_DIST_DIR: AF_NEXT_DIST_DIR || '.next-pirate-final',
        DATABASE_URL: url,
        DIRECT_URL: url,
        PIRATE_LOCAL_TEST_DATABASE_URL: url,
        NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
        NEXTAUTH_URL: base,
      },
    },
  )
  process.exit(child.status ?? 1)
}
assert.equal(process.env.DATABASE_URL, url)
assert.equal(process.env.DIRECT_URL, url)

const { request } = require('@playwright/test')
const bcrypt = require('bcryptjs')
const { PrismaClient } = require('@prisma/client')
const db = new PrismaClient({ datasourceUrl: url })
const migration = process.argv[3] === 'migration'
const { scores, schedule, next } = migration ? {} : JSON.parse(readFileSync(process.argv[3], 'utf8'))
if (!migration) assert.equal(new Set(scores.map((p) => p.playerId)).size, 56)
assert([undefined, 'replay', 'upcoming'].includes(process.argv[4]))
const upcoming = process.argv[4] === 'upcoming'
const weekly = process.argv.includes('--weekly-deck') && !upcoming && !migration
const projectionFile = process.argv[5]
assert(!(upcoming && projectionFile), 'Projection input is only used for the Week 13 replay')
if (upcoming) {
  assert.equal(schedule.length, 16)
  assert(schedule.every((game) => game.weekOrRound === 15))
  assert.equal(next.weekOrRound, 16)
}
const week = upcoming ? 15 : 13
const key = randomUUID()
const contexts = []
let output = ''
let server
// Follow a queued reminder as a signed-in manager on the built app. The browser
// only talks to the disposable loopback server and cannot dispatch notifications.
async function checkReminderLink({ reminder, leagueId, manager, opponent }) {
  const { chromium } = require('@playwright/test')
  const href = reminder.metadata.actionHref
  assert.equal(href, '/league/' + leagueId + '?tab=pirate')
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({
      storageState: await manager.api.storageState(),
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block',
    })
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(45000)
    const deck = page.getByTestId('pirate-protection-deck')
    const picker = deck.locator('.pr-roster-picker select')
    const rows = deck.locator('.pr-protection-options .pr-row')
    await page.goto(base + href, { waitUntil: 'domcontentloaded' })
    await deck.waitFor()
    await rows.first().waitFor()
    assert.equal(await picker.inputValue(), manager.id)
    assert.equal(await rows.count(), 4)
    assert.equal(await deck.locator('.pr-protection-options [aria-pressed=true]').count(), 2)
    await picker.selectOption(opponent.id)
    await deck.getByText(/choices are private/).waitFor()
    assert.equal(await rows.count(), 4)
    assert.equal(await deck.locator('.pr-protection-options [aria-pressed=true], [data-testid^="pirate-locked-"]').count(), 0)
    console.log('Mobile reminder opened the right Pirate Deck, two own locks and four private opponent rows')
  } finally {
    await browser.close()
  }
}

async function login(user, password) {
  const api = await request.newContext({ baseURL: base, maxRedirects: 0, timeout: 30000 })
  contexts.push(api)
  const { csrfToken } = await (await api.get('/api/auth/csrf')).json()
  const response = await api.post('/api/auth/callback/credentials', {
    form: {
      login: user.username,
      password,
      csrfToken,
      callbackUrl: base,
      json: 'true',
    },
  })
  if (response.status() === 429)
    throw Error('Limited at account ' + contexts.length + ' retry in ' + response.headers()['retry-after'])
  const session = await (await api.get('/api/auth/session')).json()
  assert.equal(session?.user?.id, user.id, 'Sign-in failed, HTTP ' + response.status())
  return api
}
async function call(api, path, data, status = 200) {
  const r = data ? await api.post(path, { data }) : await api.get(path)
  const body = await r.json().catch(() => ({ error: 'Unexpected non-JSON response' }))
  assert.equal(r.status(), status, path + ' ' + r.status() + ' ' + (body.error || ''))
  return body
}
async function checkProtectedTrade(leagueId, teams, masks) {
  // Exercise the authenticated Trade OS endpoints with two non-commissioners.
  const [left, right] = teams.slice(1, 3)
  const pair = [left, right]
  const linked = await Promise.all(
    pair.map((team) => db.roster.findUniqueOrThrow({ where: { redraftRosterId: team.id } })),
  )
  const tradePath = '/api/leagues/' + leagueId + '/trades'
  const propose = (slot, expected) =>
    call(
      left.api,
      tradePath,
      {
        proposerRosterId: linked[0].id,
        receiverRosterId: linked[1].id,
        assets: pair.map((team, i) => ({
          fromRosterId: linked[i].id,
          toRosterId: linked[1 - i].id,
          itemType: 'player',
          itemReference: team.ids[slot],
        })),
      },
      expected,
    )
  const denied = await propose(1, 400)
  assert.match(denied.error, /protected/i)
  const offer = await propose(3, 200)
  const accept = tradePath + '/' + offer.tradeId + '/accept'
  const accepted = await call(right.api, accept, {})
  assert.equal(accepted.status, 'processed')
  assert.match((await call(right.api, accept, {}, 400)).error, /not pending/i)
  assert.equal(await db.tradeExecutionSnapshot.count({ where: { leagueId, genericTradeId: offer.tradeId } }), 1)
  const after = await masks()
  for (const [i, team] of pair.entries()) {
    const incoming = pair[1 - i].ids[3]
    assert.deepEqual(after.byRoster[team.id].sort(), [team.ids[0], incoming].sort())
    const mirror = await db.roster.findUniqueOrThrow({ where: { id: linked[i].id } })
    assert.deepEqual(mirror.playerData.players.sort(), [...team.ids.slice(0, 3), incoming].sort())
    assert.deepEqual(mirror.playerData.reserve, [team.ids[2]])
    const rows = await db.redraftRosterPlayer.findMany({ where: { playerId: incoming, droppedAt: null } })
    assert.deepEqual(
      rows.map((r) => r.rosterId),
      [team.id],
    )
  }
  console.log('Trade OS protected exchange processed with both ownership records and protection sets updated')
}

async function checkProjectedPickup(leagueId, winnerId, own, opponent, buildPostWinPickupAnswer) {
  const nfl = 'NFL'
  const rules = { rec: 1, rec_yd: 0.1, rush_yd: 0.1, rush_td: 6, rec_td: 6, fum_lost: -2 }
  const league = await db.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
  await db.league.update({
    where: { id: leagueId },
    data: { settings: { ...league.settings, scoring_settings: rules } },
  })
  const { projections, games: slate } = JSON.parse(readFileSync(projectionFile, 'utf8'))
  const exp = new Date(Date.now() + 86400000)
  await db.sportsGame.createMany({
    data: slate.map(({ homeTeam, awayTeam, startTime }, i) => ({
      sport: nfl,
      externalId: 'game-' + i,
      homeTeam,
      awayTeam,
      season: 2026,
      seasonType: 'regular',
      week: 14,
      startTime: new Date(startTime.replace(' ', 'T') + 'Z'),
      source: 'espn',
      expiresAt: exp,
    })),
  })
  await db.playerIdentityMap.createMany({
    data: projections.map(({ sleeperId, currentTeam, playerName, position }) => ({
      sport: nfl,
      id: 'pilot-' + sleeperId,
      canonicalName: playerName,
      normalizedName: playerName.toLowerCase(),
      position,
      currentTeam,
      sleeperId,
    })),
  })
  await db.sportsPlayerRecord.createMany({
    data: projections.map(({ sleeperId, currentTeam, playerName, position }) => ({
      sport: nfl,
      id: sleeperId,
      name: playerName,
      team: currentTeam,
      position,
      stats: {},
      projections: {},
      dataSource: 'pilot',
    })),
  })
  await db.aFProjectionSnapshot.createMany({
    data: projections.map(({ sleeperId, playerName, position, afProjection, rates }) => ({
      sport: nfl,
      playerId: 'pilot-' + sleeperId,
      playerName,
      position,
      season: 2026,
      afProjection,
      baselineProjection: afProjection,
      adjustmentFactors: { perGameRates: rates },
      snapshotLookupKey: 'pilot-' + sleeperId,
    })),
  })

  // Independently score the replay's single FLEX using the six saved PPR weights.
  const byId = new Map(projections.map((p) => [p.sleeperId, p]))
  assert.equal(byId.size, 56)
  assert(scores.every((p) => byId.has(p.playerId)))
  const price = (id) => {
    const r = byId.get(id).rates
    const points =
      (r.receptions ?? 0) +
      0.1 * ((r.rushing_yards ?? 0) + (r.receiving_yards ?? 0)) +
      6 * ((r.receiving_touchdowns ?? 0) + (r.rushing_touchdowns ?? 0)) -
      2 * (r.fumbles_lost ?? 0)
    return Math.round(points * 100) / 100
  }
  const [protectedId, eligible, alternative] = opponent.ids
  const baseline = Math.max(...own.ids.slice(0, 3).map(price))
  assert(price(protectedId) > price(eligible))
  assert(price(eligible) > Math.max(baseline, price(alternative)))
  const gain = (price(eligible) - baseline).toFixed(1)
  const recommendation = await buildPostWinPickupAnswer(leagueId, winnerId, 'en', new Date(), week)
  assert(recommendation?.includes('Take ' + byId.get(eligible).playerName + ' (FLEX)'))
  assert(!recommendation.includes(byId.get(protectedId).playerName))
  assert(recommendation.includes('adds ' + gain + ' projected points'))
  console.log('Chimmy with projections', recommendation.slice(0, 270))
}

async function run() {
  const { updateMatchupScores } = require('../lib/redraft/scoringEngine.ts')
  const { queuePirateProtectionReminders, seedPirateClaims, maintainPirateClaims } = require('../lib/pirate/service.ts')
  const { assertPirateTradeAllowed } = require('../lib/pirate/tradeGuard.ts')
  const { prisma } = require('../lib/prisma.ts')
  assert.equal((await prisma.$queryRawUnsafe('SELECT current_database() AS name'))[0].name, target.pathname.slice(1))
  assert.equal(await db.league.count(), 0, 'Use a fresh isolated database')
  const verificationMail = []
  const preload = migration ? ['--require', require.resolve('./pirate-signup-mail-sink.cjs')] : []
  server = spawn(
    process.execPath,
    [...preload, 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '39287'],
    {
      windowsHide: true,
      ...(migration
        ? {
            stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
            env: {
              ...process.env,
              DATABASE_URL: url,
              DIRECT_URL: url,
              RESEND_API_KEY: 're_local_synthetic_only',
              RESEND_FROM: 'qa@example.invalid',
            },
          }
        : {}),
    },
  )
  server.on('message', (msg) => {
    if (typeof msg?.testVerificationPath === 'string') verificationMail.push(msg)
  })
  for (const pipe of [server.stdout, server.stderr])
    pipe.on('data', (chunk) => {
      output = (output + chunk).slice(-5000)
    })
  for (let i = 0; i < 100 && server.exitCode == null && !output.includes('Ready in'); i++) await sleep(300)
  assert(output.includes('Ready in'), 'Could not start production build')
  const tenant = await db.tenant.create({ data: { slug: key, name: 'Pirate local only' } })
  const addManager = async (i) => {
    if (i === 10) {
      console.log('Pausing for the sign-in rate limit')
      await sleep(65000)
    }
    const username = 'pilot' + key.slice(0, 7) + i
    const password = randomBytes(22).toString('hex')
    const user = await db.appUser.create({
      data: {
        username,
        email: username + '@example.invalid',
        emailVerified: new Date(),
        passwordHash: await bcrypt.hash(password, 10),
      },
    })
    return { ...user, api: await login(user, password) }
  }
  if (migration)
    return require('./check-pirate-sleeper-migration.cjs')({
      db,
      tenant,
      key,
      addManager,
      call,
      base,
      outbox: verificationMail,
    })
  const users = []
  for (let i = 0; i < 14; i++) users.push(await addManager(i))
  console.log('14 independent password sessions authenticated')
  const { createLocalPirateFixture } = require('../lib/domain/localPirateFixture.ts')
  const league = await createLocalPirateFixture(db, { tenantId: tenant.id, userId: users[0].id }, {
    platform: 'manual',
    platformLeagueId: 'manual-' + key,
    isCommissioner: true,
    leagueSize: 14,
    name: upcoming ? 'Pirate upcoming' : 'Pirate replay',
    sport: 'NFL',
    leagueType: 'pirate',
    season: 2026,
    rosterSize: 4,
    status: 'in_season',
    settings: {
      trade_review_mode: 'instant',
      starter_slots: { FLEX: 1 },
      pirate: { protectionLimit: 2, tradePolicy: 'protected_only' },
      roster: { config: { sections: [{ slots: upcoming ? { FLEX: 1, BN: 3 } : { FLEX: 1, BN: 2, IR: 1 } }] } },
    },
  })
  const leagueId = league.id
  await db.adminSubscriptionGrant.create({
    data: {
      userId: users[0].id,
      tier: 'commissioner',
      grantedByAdminId: users[0].id,
      grantedByEmail: users[0].email,
      reason: 'Disposable QA only',
      expiresAt: new Date(Date.now() + 86400000),
    },
  })
  const path = '/api/leagues/' + leagueId + '/pirate'
  await db.leagueSeason.create({
    data: { leagueId, platformLeagueId: key + 'old', season: 2025, championName: 'Pilot Champion' },
  })
  const season = await db.redraftSeason.create({
    data: {
      leagueId,
      sport: 'NFL',
      season: 2026,
      status: 'active',
      totalWeeks: 17,
      playoffStartWeek: 16,
      currentWeek: week,
    },
  })
  const scope = { leagueId, seasonId: season.id }
  const teams = []
  for (const [i, user] of users.entries()) {
    await db.redraftLeagueMember.create({
      data: { leagueId, userId: user.id, role: i ? 'MEMBER' : 'COMMISSIONER', teamNumber: i + 1 },
    })
    const roster = await db.redraftRoster.create({
      data: { ...scope, ownerId: user.id, ownerName: user.username, teamName: 'Crew ' + (i + 1) },
    })
    // The two trading teams protect a bench player. Keep IR separate from active capacity.
    const irIndex = upcoming ? -1 : i === 1 || i === 2 ? 2 : 3
    // Put Crew 8's stronger eligible projection on the bench instead of IR.
    const order = projectionFile && i === 7 ? [0, 3, 2, 1] : [0, 1, 2, 3]
    const players = order.map((j) => scores[i + j * 14])
    await db.redraftRosterPlayer.createMany({
      data: players.map(({ playerId, name, team, position }, j) => ({
        rosterId: roster.id,
        playerId,
        playerName: name,
        team,
        position,
        slotType: j === 0 ? 'FLEX' : j === irIndex ? 'IR' : 'BENCH',
        sport: 'NFL',
        injuryStatus: j === irIndex ? 'IR' : null,
      })),
    })
    await db.roster.create({
      data: {
        leagueId,
        platformUserId: user.id,
        redraftRosterId: roster.id,
        playerData: {
          players: players.map((p) => p.playerId),
          starters: [players[0].playerId],
          reserve: irIndex < 0 ? [] : [players[irIndex].playerId],
        },
      },
    })
    await db.leagueTeam.create({
      data: {
        leagueId,
        externalId: roster.id,
        teamName: roster.teamName,
        ownerName: user.username,
        platformUserId: user.id,
        claimedByUserId: user.id,
        isCommissioner: i === 0,
      },
    })
    teams.push({
      api: user.api,
      index: i, userId: user.id,
      id: roster.id,
      returnIndex: irIndex === 2 ? 1 : 2,
      ids: players.map((p) => p.playerId),
    })
  }
  const games = []
  for (let i = 0; i < 7; i++)
    games.push(
      await db.redraftMatchup.create({
        data: {
          ...scope,
          week,
          homeRosterId: teams[i].id,
          awayRosterId: teams[13 - i].id,
          status: 'active',
        },
      }),
    )
  if (upcoming) {
    const rows = [...schedule, next]
    await db.gameSchedule.createMany({
      data: rows.map(({ weekOrRound, homeTeam, awayTeam, startTime }, i) => ({
        sportType: 'NFL',
        season: 2026,
        weekOrRound,
        homeTeam,
        awayTeam,
        startTime: new Date(startTime.replace(' ', 'T') + 'Z'),
        externalId: key + i,
        status: 'scheduled',
      })),
    })
  } else {
    for (const offset of [0, 1])
      await db.fantasyScheduleGame.create({
        data: {
          sport: 'NFL',
          season: '2026',
          week: week + offset,
          homeTeam: 'BUF',
          awayTeam: 'NYJ',
          source: 'sim',
          providerGameId: key + offset,
          expiresAt: new Date(Date.now() + 9 * 86400000),
          kickoffTime: new Date(Date.now() + (weekly ? 1800000 : 25000) + offset * 7 * 86400000),
        },
      })
  }
  const [a, b] = teams
  const info = await call(a.api, path + '?view=week')
  assert.equal(info.previousChampion.championName, 'Pilot Champion')
  await call(b.api, path + '?view=commissioner_report', null, 403)
  const board = await call(a.api, path)
  assert.equal(board.week, week)
  assert.equal(board.myRosterId, a.id)
  assert.equal(board.rosters.length, 14)
  assert(board.rosters.every((r) => r.players.length === 4))
  assert(board.canEditProtections)
  console.log('14 complete rosters, history and commissioner gate verified', board.lockAt)
  await queuePirateProtectionReminders(leagueId, db)
  await queuePirateProtectionReminders(leagueId, db)
  const outbox = async (eventType) => db.notificationOutbox.findMany({ where: { leagueId, eventType } })
  const reminders = await outbox('pirate_protection_reminder')
  assert.equal(reminders.length, 28)
  assert.equal(new Set(reminders.map((r) => r.userId + r.channel)).size, 28)
  const save = (actor, team, idx, status = 200) =>
    call(actor.api, path + '/protections', { week, rosterId: team.id, playerIds: idx.map((j) => team.ids[j]) }, status)
  await save(a, b, [0, 1], 400)
  if (weekly) await require('./check-pirate-weekly.cjs').protectAll(leagueId, teams)
  else for (const team of teams) {
    if (upcoming && team === b) await require('./check-pirate-manager-actions.cjs').protect(leagueId, team)
    else await save(team, team, [0, 3])
  }
  const masks = () => call(b.api, path + '?view=roster_protections&week=' + week)
  assert.deepEqual(Object.keys((await masks()).byRoster), [b.id])
  console.log('14 protection sets saved, private before lock, 28 unique queued reminders')
  if (upcoming) {
    assert.equal(board.lockAt, '2026-12-18T01:15:00.000Z')
    const reminder = reminders.find(r => r.channel === 'push' && r.userId === users[1].id)
    assert(reminder, 'Expected a queued push for the second manager')
    await checkReminderLink({ reminder, leagueId, manager: b, opponent: a })
    console.log('Upcoming Week 15 ready locally, awaiting real kickoff')
    return
  }
  if (weekly) {
    const kickoffTime = new Date(Date.now() + 3000)
    const moved = await db.fantasyScheduleGame.updateMany({ where: { providerGameId: key + '0' }, data: { kickoffTime } })
    assert.equal(moved.count, 1)
    await sleep(3250)
  } else await sleep(Math.max(0, Date.parse(board.lockAt) - Date.now() + 150))
  const locked = await masks()
  assert.equal(Object.keys(locked.byRoster).length, 14)
  assert.deepEqual(locked.byRoster[a.id].sort(), [a.ids[0], a.ids[3]].sort())
  assert.match((await save(a, a, [0, 1], 400)).error, /lock|deadline|closed|late/i)
  const trade = (j) =>
    assertPirateTradeAllowed(
      leagueId,
      [a, b].map((t) => ({ assetType: 'player', fromRosterId: t.id, playerId: t.ids[j] })),
      db,
    )
  await trade(0)
  await assert.rejects(trade(1), /protected/i)
  console.log('Lock enforced, public badges and both trade decisions verified')
  await checkProtectedTrade(leagueId, teams, masks)
  await db.playerWeeklyScore.createMany({
    data: scores.map(({ playerId, stats, fantasyPts }) => ({
      playerId,
      sport: 'NFL',
      season: 2026,
      week,
      stats,
      fantasyPts,
      isFinalized: true,
    })),
  })
  for (const game of games) {
    const result = await updateMatchupScores(game.id)
    assert(result?.isComplete && result.homeScore > result.awayScore, JSON.stringify(result))
  }
  console.log('7 matchups finalized by scorer')
  await seedPirateClaims(leagueId, db)
  await seedPirateClaims(leagueId, db)
  const claims = await db.pirateClaim.findMany({ where: scope })
  assert.equal(claims.length, 7)
  const dashboard = await call(a.api, path)
  assert.equal(dashboard.week, 14)
  assert(dashboard.claims.length > 0)
  for (const c of claims) {
    const loser = teams.find((t) => t.id === c.loserRosterId)
    assert.deepEqual(dashboard.claimEligibility[c.id].sort(), loser.ids.slice(1, 3).sort())
  }
  const { buildPostWinPickupAnswer } = require('../lib/chimmy/postWinPickupAdvice.ts')
  const advice = await buildPostWinPickupAnswer(leagueId, users[0].id, 'en', new Date(), week)
  assert.match(advice, /Crew 14/)
  assert.match(advice, /once projections are available/)
  console.log('Chimmy', advice?.slice(0, 185))
  if (projectionFile) await checkProjectedPickup(leagueId, users[6].id, teams[6], teams[7], buildPostWinPickupAnswer)
  for (const [i, claim] of claims.entries()) {
    const w = teams.find((t) => t.id === claim.winnerRosterId),
      l = teams.find((t) => t.id === claim.loserRosterId)
    const endpoint = path + '/claims/' + claim.id
    const select = (actor, j, status = 200) =>
      call(
        actor.api,
        endpoint,
        { action: 'select', playerId: l.ids[j], offeredPlayerId: i === 1 ? w.ids[w.returnIndex] : null },
        status,
      )
    await select(l, 1, 400)
    assert.match((await select(w, 0, 400)).error, /protected/i)
    if (weekly) await require('./check-pirate-weekly.cjs').steal(leagueId, claim, w, l, i)
    else if (i < 2) await require('./check-pirate-manager-actions.cjs').settle(leagueId, claim, w, l, i === 1)
    else assert.equal((await select(w, 1)).claim.status, 'pending')
  }
  const auto = { leagueId, now: new Date(Date.now() + 25 * 3600000) }
  await maintainPirateClaims(auto, db)
  await maintainPirateClaims(auto, db)
  assert.equal(await db.pirateClaim.count({ where: { ...scope, status: 'transferred' } }), 7)
  for (const [i, claim] of claims.entries()) {
    const w = teams.find((t) => t.id === claim.winnerRosterId),
      l = teams.find((t) => t.id === claim.loserRosterId)
    const owners = async (playerId) =>
      (
        await db.redraftRosterPlayer.findMany({ where: { roster: { seasonId: season.id }, playerId, droppedAt: null } })
      ).map((p) => p.rosterId)
    assert.deepEqual(await owners(l.ids[1]), [w.id])
    assert.deepEqual(await owners(w.ids[w.returnIndex]), [i === 1 ? l.id : w.id])
    assert.deepEqual(await owners(l.ids[0]), [l.id])
  }
  for (const team of teams) {
    const mirror = await db.roster.findUniqueOrThrow({ where: { redraftRosterId: team.id } })
    const active = await db.redraftRosterPlayer.findMany({ where: { rosterId: team.id, droppedAt: null } })
    assert.deepEqual(mirror.playerData.players.sort(), active.map((p) => p.playerId).sort())
  }
  const events = await db.redraftLeagueTransaction.groupBy({ by: ['type'], where: scope, _count: true })
  console.log('7 unique transfers verified including 1 exchange and 5 accelerated timeouts', events)
  assert.equal(events.find((e) => e.type === 'pirate_claim')._count, 7)
  assert.equal(events.find((e) => e.type === 'pirate_loss')._count, 7)
  assert(events.find((e) => e.type === 'pirate_manager_action')._count >= 21)
  const report = await call(a.api, path + '?view=commissioner_report')
  assert.equal(report.completed, 7)
  assert.equal(report.teams.length, 14)
  const health = await call(a.api, '/api/commissioner/leagues/' + leagueId + '/health-summary')
  console.log('Commissioner report verified. Health', health.score?.score, health.score?.reason)
  assert.equal(health.phase, 'in_season')
  assert(health.score.available)
  const { getLeagueManagerHealth } = require('../lib/commissioner-hub/managerHealth.ts')
  const managers = await getLeagueManagerHealth(leagueId)
  assert.equal(managers.totalManagers, 14)
  assert(managers.rows.every((r) => r.lastActionAt))
  console.log('14 manager activity timestamps verified')
  if (weekly) await require('./check-pirate-weekly.cjs').review(leagueId, teams)
  // Fixture for the last round only. No regular-season game or series is treated as a real playoff.
  const seasonId = season.id
  await db.redraftSeason.update({ where: { id: seasonId }, data: { status: 'playoffs', currentWeek: 17 } })
  const bracket = await db.redraftPlayoffBracket.create({ data: { seasonId, structure: {}, status: 'active' } })
  const round = await db.redraftPlayoffRound.create({
    data: {
      id: randomUUID(),
      seasonId,
      bracketId: bracket.id,
      roundNumber: 1,
      roundName: 'Championship',
      status: 'completed',
    },
  })
  await db.redraftPlayoffSeed.createMany({
    data: [a, b].map((t, i) => ({ id: randomUUID(), seasonId, rosterId: t.id, seed: i + 1 })),
  })
  await db.redraftPlayoffMatchup.create({
    data: {
      id: randomUUID(),
      seasonId,
      roundId: round.id,
      matchupNumber: 1,
      homeRosterId: a.id,
      awayRosterId: b.id,
      homeScore: 101,
      awayScore: 98,
      homeSeed: 1,
      awaySeed: 2,
      winnerRosterId: a.id,
      status: 'completed',
      metadata: { bracketType: 'championship' },
    },
  })
  await seedPirateClaims(leagueId, db)
  assert.equal(await db.pirateClaim.count({ where: scope }), 7)
  const finish = '/api/redraft/seasons/finalize'
  await call(b.api, finish, { seasonId }, 403)
  const result = await call(a.api, finish, { seasonId })
  console.log('Season finish', result.status, result.offseasonEntered, result.championTeamName)
  assert.equal(result.championRosterId, a.id)
  assert.equal(result.offseasonEntered, true)
  assert.equal((await call(a.api, finish, { seasonId })).alreadyFinalized, true)
  assert.equal(await db.leagueChampionship.count({ where: { leagueId, season: 2026 } }), 1)
}
run()
  .catch((error) => {
    const clean = (s) =>
      String(s)
        .replace(/token=[^\s&]+/gi, 'token=[redacted]')
        .replaceAll(url, '[local database]')
        .replaceAll(target.password, '[redacted]')
    console.error(clean(error.stack).slice(-1150), migration ? '' : clean(output).slice(-590))
    process.exitCode = 1
  })
  .finally(async () => {
    if (weekly) await require('./check-pirate-weekly.cjs').close()
    server?.kill()
    await Promise.all(contexts.map((c) => c.dispose()))
    await db.$disconnect()
    await require('../lib/prisma.ts').prisma.$disconnect()
  })
