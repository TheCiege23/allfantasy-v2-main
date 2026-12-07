// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { prisma } from '@/lib/prisma'
import { ensureNextRedraftSeasonShell } from '@/lib/redraft/offseason/ensureNextRedraftSeasonShell'

const enabled = process.env.RUN_DYNASTY_ROLLOVER_DB === '1'

if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? '')
  const direct = new URL(process.env.DIRECT_URL ?? target.href)
  for (const connection of [target, direct]) {
    if (!['127.0.0.1', 'localhost'].includes(connection.hostname) || connection.pathname !== '/dynasty_rollover_audit') {
      throw new Error('The dynasty rollover test requires the disposable local dynasty_rollover_audit database')
    }
  }
}

describe.runIf(enabled)('dynasty next-season shell in PostgreSQL', () => {
  afterAll(() => prisma.$disconnect())

  it('shares one shell across concurrent requests and preserves second-team managers', async () => {
    const id = randomUUID()
    const managerId = id + '-manager'
    const firstSeasonId = id + '-first'
    await prisma.tenant.upsert({
      where: { id: 'allfantasy' },
      create: { id: 'allfantasy', slug: 'allfantasy', name: 'Local dynasty database test' },
      update: {},
    })
    await prisma.appUser.create({ data: { id: managerId, username: managerId, email: managerId + '@test.invalid' } })
    try {
      await prisma.league.create({
        data: { id, userId: managerId, platform: 'manual', platformLeagueId: id, name: 'Dynasty rollover fixture', sport: 'NFL', leagueType: 'dynasty', isDynasty: true, season: 2026, leagueSize: 2 },
      })
      await prisma.redraftSeason.create({
        data: { id: firstSeasonId, leagueId: id, sport: 'NFL', season: 2026, status: 'complete', totalWeeks: 4, playoffStartWeek: 4 },
      })
      const secondOwner = 'roster:' + id
      await prisma.redraftRoster.createMany({
        data: [
          { seasonId: firstSeasonId, leagueId: id, ownerId: managerId, ownerName: 'Manager', teamName: 'First team' },
          { seasonId: firstSeasonId, leagueId: id, ownerId: secondOwner, managerUserId: managerId, ownerName: 'Manager', teamName: 'Second team' },
        ],
      })

      const [first, second] = await Promise.all([
        ensureNextRedraftSeasonShell(id, firstSeasonId),
        ensureNextRedraftSeasonShell(id, firstSeasonId),
      ])

      expect(first).toMatchObject({ season: 2027 })
      expect(second).toEqual(first)
      const season = await prisma.redraftSeason.findUniqueOrThrow({
        where: { leagueId_season: { leagueId: id, season: 2027 } },
        include: { rosters: true, schedule: true },
      })
      expect(season.rosters).toHaveLength(2)
      expect(season.rosters.find((roster) => roster.ownerId === secondOwner)?.managerUserId).toBe(managerId)
      expect(season.schedule).toHaveLength(3)
    } finally {
      await prisma.league.deleteMany({ where: { id } })
      await prisma.appUser.deleteMany({ where: { id: managerId } })
    }
  }, 30_000)
})
