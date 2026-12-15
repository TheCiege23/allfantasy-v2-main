// Only run on a disposable copy of a completed local upcoming or replay pilot.
// No provider credentials, push devices, other pending event types or email rows allowed.
const assert = require('node:assert/strict')
const url = new URL(process.env.DATABASE_URL)
assert(url.protocol === 'postgresql:' && url.host === '127.0.0.1:57942' && url.username === 'pirateqa')
assert(/^\/pirate_delivery_\d+$/.test(url.pathname) && !url.search && !url.hash)
assert(process.env.DIRECT_URL === process.env.DATABASE_URL)
for (const key of Object.keys(process.env)) {
  if (/^(VAPID|RESEND|APNS|TWILIO|RAILWAY|NEXT_PUBLIC_VAPID)/.test(key)) delete process.env[key]
}
global.fetch = async () => { throw Error('External delivery disabled') }
const { prisma: db } = require('../lib/prisma.ts')
const { readPirateWeekAction, savePirateProtections } = require('../lib/pirate/service.ts')
const { relayNotificationOutbox } = require('../lib/notifications/outboxRelay.ts')

async function checkFinishedClaims(leagueId) {
  const claims = await db.pirateClaim.findMany({ where: { leagueId, status: 'transferred' } })
  assert.equal(claims.length, 7)
  const rosters = await db.redraftRoster.findMany({ where: { seasonId: claims[0].seasonId } })
  const owners = new Map(rosters.map(row => [row.id, row.ownerId]))
  const where = { leagueId, eventType: { startsWith: 'pirate_claim_' } }
  const rows = await db.notificationOutbox.findMany({ where })
  assert.equal(rows.length, 42)
  for (const claim of claims) {
    const related = rows.filter(row => row.metadata?.pirateClaimId === claim.id)
    for (const event of ['pirate_claim_created', 'pirate_claim_response', 'pirate_claim_response_reminder']) {
      const pair = related.filter(row => row.eventType === event)
      assert.deepEqual(pair.map(row => row.channel).sort(), ['in_app', 'push'])
      const rosterId = event === 'pirate_claim_created' ? claim.winnerRosterId : claim.loserRosterId
      assert(pair.every(row => row.userId === owners.get(rosterId) && row.status === 'pending'))
    }
  }
  // Advance only the queue clock. Simulate a worker catching up after settlement.
  const now = new Date(Math.max(Date.now(), ...rows.map(row => row.sendAfter?.getTime() ?? 0)) + 1000)
  const result = await relayNotificationOutbox({ now })
  assert(result.claimed >= rows.length)
  // The relay counts skipped outcomes separately but stores them as terminal failures.
  assert(result.skipped >= rows.length)
  const stale = await db.notificationOutbox.count({
    where: { ...where, status: 'failed', lastError: 'pirate claim is no longer awaiting this action' },
  })
  assert.equal(stale, 42)
  assert.equal(await db.platformNotification.count({ where: { type: where.eventType } }), 0)
  assert.equal((await relayNotificationOutbox({ now })).claimed, 0)
  console.log('Seven winner and loser notification sequences correctly addressed. All 42 stale alerts suppressed.')
}

async function run() {
  assert.equal((await db.$queryRawUnsafe('select current_database() as name'))[0].name, url.pathname.slice(1))
  assert.equal(await db.appUser.count(), 14)
  assert.equal(await db.appUser.count({ where: { email: { endsWith: '@example.invalid' } } }), 14)
  assert.equal(await db.webPushSubscription.count(), 0)
  assert.equal(await db.league.count(), 1)
  const { id: leagueId, name } = await db.league.findFirstOrThrow()
  const queue = await db.notificationOutbox.findMany({ where: { status: { in: ['sending', 'pending'] } } })
  assert(queue.every(row => row.status === 'pending' && row.leagueId === leagueId &&
    row.eventType.startsWith('pirate_') && ['in_app', 'push'].includes(row.channel)))
  if (name === 'Pirate replay') return checkFinishedClaims(leagueId)
  assert.equal(name, 'Pirate upcoming')
  const where = { leagueId, eventType: 'pirate_protection_reminder' }
  assert.equal(await db.notificationOutbox.count(), 28)
  const pending = await db.notificationOutbox.findMany({ where: { ...where, status: 'pending' } })
  assert.equal(pending.length, 28)
  assert(pending.every(row => ['in_app', 'push'].includes(row.channel) && row.metadata?.pirateProtection?.week === 15))
  assert.equal(new Set(pending.map(row => row.sendAfter.getTime())).size, 1)
  const sets = await db.pirateProtectionSet.findMany({ where: { leagueId, week: 15 } })
  assert.equal(sets.length, 14)
  assert(sets.every(set => set.playerIds.length === 2))
  const team = await db.redraftRoster.findUniqueOrThrow({ where: { id: sets[0].rosterId } })
  const weeklyAction = () => readPirateWeekAction(leagueId, team.ownerId, new Date(), db)
  assert.equal(await weeklyAction(), null)
  await savePirateProtections({ leagueId, actorUserId: team.ownerId, rosterId: team.id, week: 15, playerIds: [] }, db)
  assert.equal((await weeklyAction())?.label, 'Protect your players', 'Clearing all locks should restore the weekly action')

  const now = new Date(pending[0].sendAfter.getTime() + 1000)
  assert.equal((await relayNotificationOutbox({ now: new Date(now.getTime() - 2000), dryRun: true })).claimed, 0)
  const result = await relayNotificationOutbox({ now })
  console.log('Protection delivery', result.byChannel)
  assert.equal(result.claimed, 28)
  assert.equal(result.sent, 1)
  assert.equal(result.skipped, 27)
  const skipped = await db.notificationOutbox.count({
    where: { ...where, lastError: 'Pirate protection reminder no longer needed' },
  })
  assert.equal(skipped, 26)
  assert.equal(await db.notificationOutbox.count({
    where: { ...where, userId: team.ownerId, channel: 'push', lastError: 'no push subscriptions' },
  }), 1)
  const delivered = await db.notificationOutbox.findFirstOrThrow({ where: { ...where, status: 'sent' } })
  assert.equal(delivered.channel, 'in_app')
  assert.equal(delivered.userId, team.ownerId)
  assert.equal(delivered.metadata.actionHref, '/league/' + leagueId + '?tab=pirate')
  assert.equal((await relayNotificationOutbox({ now })).claimed, 0)
  assert.equal(await db.platformNotification.count({ where: { userId: team.ownerId, type: where.eventType } }), 1)
  // A rescheduled first game cannot reopen the original deadline.
  const earlier = new Date(sets[0].lockAt.getTime() - 60000)
  await db.pirateProtectionSet.update({ where: { id: sets[0].id }, data: { lockAt: earlier } })
  assert.equal((await weeklyAction()).deadline.getTime(), earlier.getTime())
  assert.equal(await readPirateWeekAction(leagueId, team.ownerId, earlier, db), null)
  await db.pirateProtectionSet.update({ where: { id: sets[0].id }, data: { status: 'void' } })
  assert.equal(await weeklyAction(), null)
  console.log('One in-app reminder for the unfinished roster, no external notifications or repeats')
}
run().catch(error => {
  console.error(error.name, error.code || '', error.stack.split('\n').filter(line => line.includes('check-pirate-reminder-delivery')))
  process.exitCode = 1
}).finally(() => db.$disconnect())
