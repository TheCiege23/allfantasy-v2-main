// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { queuePirateClaimReminders, settlePirateClaim } from '@/lib/pirate/service'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

// Only run on a disposable local database initialized with the app schema.
const url = process.env.PIRATE_LOCAL_TEST_DATABASE_URL
it.skipIf(!url)('commits one transfer and one ledger pair when two workers settle the same claim', async () => {
  const target = new URL(url!)
  if (target.hostname !== '127.0.0.1' || target.username !== 'pirateqa' || target.search) {
    throw new Error('Expected a local disposable Pirate test database')
  }
  const db = new PrismaClient({ datasourceUrl: url! })
  const key = randomUUID()
  const now = new Date('2026-09-17T11:00:00Z')
  try {
    const tenant = await db.tenant.create({ data: { slug: key, name: 'Pirate QA' } })
    const owner = await db.appUser.create({ data: { username: 'qa' + key.slice(0, 12) } })
    const league = await db.league.create({ data: {
      userId: owner.id, tenantId: tenant.id, platform: 'af', platformLeagueId: key,
      leagueType: 'pirate', sport: 'NFL', season: 2026, rosterSize: 12,
    } })
    const season = await db.redraftSeason.create({ data: {
      leagueId: league.id, sport: 'NFL', season: 2026, totalWeeks: 1, playoffStartWeek: 2,
    } })
    const scope = { leagueId: league.id, seasonId: season.id }
    const [winner, loser] = await Promise.all(['winner', 'loser'].map(ownerName =>
      db.redraftRoster.create({ data: { ...scope, ownerId: randomUUID(), ownerName } })))
    const game = await db.redraftMatchup.create({ data: {
      ...scope, week: 1, homeRosterId: winner.id, awayRosterId: loser.id, homeScore: 100, awayScore: 95, status: 'final',
    } })
    await db.fantasyScheduleGame.create({ data: {
      sport: 'NFL', season: '2026', week: 1, homeTeam: 'BUF', awayTeam: 'NYJ', source: 'sim',
      providerGameId: key, expiresAt: now, kickoffTime: new Date('2026-09-13T17:00:00Z'),
    } })
    await db.redraftRosterPlayer.create({ data: {
      rosterId: loser.id, playerId: key, playerName: 'Pirate QA', position: 'WR', sport: 'NFL',
      slotType: 'IR', addedAt: new Date('2026-09-01T00:00:00Z'),
    } })
    const claim = await db.pirateClaim.create({ data: {
      ...scope, week: 1, matchupId: game.id, winnerRosterId: winner.id, loserRosterId: loser.id,
      status: 'pending', playerId: key, deadlineAt: new Date(now.getTime() - 1),
    } })
    await Promise.all([queuePirateClaimReminders(league.id, db), queuePirateClaimReminders(league.id, db)])
    const reminders = await db.notificationOutbox.findMany({ where: { leagueId: league.id } })
    expect(reminders.map(row => row.channel).sort()).toEqual(['in_app', 'push'])
    for (const reminder of reminders) {
      expect(reminder).toMatchObject({ userId: loser.ownerId, eventType: 'pirate_claim_response',
        metadata: { pirateClaimId: claim.id, actionHref: '/league/' + league.id + '?tab=pirate' } })
    }
    const settle = () => settlePirateClaim({ claimId: claim.id, now, timeout: true, note: 'Worker retry' }, db)
    const results = await Promise.allSettled([settle(), settle()])
    expect(results.filter(r => r.status === 'fulfilled'), JSON.stringify(results)).toHaveLength(1)
    expect(await db.pirateClaim.findUniqueOrThrow({ where: { id: claim.id } })).toMatchObject({ status: 'transferred' })
    expect(await db.redraftRosterPlayer.findMany({ where: { playerId: key, droppedAt: null },
      select: { rosterId: true, slotType: true } })).toEqual([{ rosterId: winner.id, slotType: 'BENCH' }])
    const events = await db.redraftLeagueTransaction.findMany({
      where: { ...scope, type: { in: ['pirate_loss', 'pirate_claim'] } },
    })
    expect(events.map(row => row.type).sort()).toEqual(['pirate_claim', 'pirate_loss'])
  } finally {
    await db.$disconnect()
  }
}, 30_000)
