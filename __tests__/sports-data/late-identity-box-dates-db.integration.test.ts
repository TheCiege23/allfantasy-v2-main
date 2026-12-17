/** @vitest-environment node */
import { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lateIdentityBoxDates } from '@/lib/sports-data/rollingInsightsGameLogs'

/** Skips unless a database was named: `vitest.setup.db-guard.ts` sets VITEST_NO_DATABASE when none was. */
const NO_DB = process.env.VITEST_NO_DATABASE === '1'
const RUN = `late-${Date.now()}`
const prisma = new PrismaClient()
const now = new Date('2026-12-17T12:00:00Z')
const expiresAt = new Date('2027-01-01T00:00:00Z')

async function game(day: string, away: string, home: string, opts: { points: number; readAt: string; status?: string }) {
  const id = `${day}-${away}-${home}`
  await prisma.sportsGame.create({ data: { sport: 'NCAAB', externalId: id, source: 'rolling_insights', homeTeam: 'HOM', awayTeam: 'AWY',
    homeScore: 80, awayScore: 60, status: opts.status ?? 'final', season: 2026, expiresAt } })
  await prisma.playerGameStat.create({ data: { playerId: `${RUN}-${id}`, sportType: 'NCAAB', gameId: id, season: 2026, weekOrRound: 1,
    statPayload: {}, normalizedStatMap: { stats: { points: opts.points } }, source: 'rolling_insights_live',
    gameDate: new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00Z`), fetchedAt: new Date(opts.readAt) } })
}

describe.skipIf(NO_DB)('lateIdentityBoxDates against a real database', () => {
  beforeAll(async () => {
    // A player on team 900001 gets his identity on Dec 17.
    await prisma.sportsPlayer.create({ data: { sport: 'NCAAB', externalId: `${RUN}-p`, name: 'Late Player', team: 'Test U', teamId: '900001',
      source: 'rolling_insights', expiresAt } })
    await prisma.playerIdentityMap.create({ data: { sport: 'NCAAB', rollingInsightsId: `${RUN}-p`, canonicalName: 'Late Player',
      normalizedName: 'late player', createdAt: new Date('2026-12-17T06:30:00Z') } })
    await game('20261208', '900002', '900001', { points: 131, readAt: '2026-12-10T07:00:00Z' }) // his team, short, read before
    await game('20261210', '900001', '900003', { points: 120, readAt: '2026-12-11T07:00:00Z' }) // the same, away
    await game('20261211', '900001', '900004', { points: 140, readAt: '2026-12-12T07:00:00Z' }) // already complete
    await game('20261212', '900001', '900005', { points: 120, readAt: '2026-12-17T07:00:00Z' }) // read after
    await game('20261213', '900006', '900007', { points: 120, readAt: '2026-12-14T07:00:00Z' }) // other teams
    await game('20261214', '900001', '900008', { points: 50, readAt: '2026-12-15T07:00:00Z', status: 'in_progress' })
  }, 30_000)

  afterAll(async () => {
    await prisma.playerGameStat.deleteMany({ where: { playerId: { startsWith: RUN } } })
    await prisma.sportsGame.deleteMany({ where: { sport: 'NCAAB', externalId: { contains: '-90000' } } })
    await prisma.playerIdentityMap.deleteMany({ where: { rollingInsightsId: `${RUN}-p` } })
    await prisma.sportsPlayer.deleteMany({ where: { externalId: `${RUN}-p` } })
    await prisma.$disconnect()
  })

  it('lists only short, finished games of his team that were read before he was known, newest first', async () => {
    expect(await lateIdentityBoxDates(prisma, 'NCAAB', now)).toEqual(['2026-12-10', '2026-12-08'])
  })

  it('a day leaves the list once it is read again', async () => {
    await prisma.playerGameStat.updateMany({ where: { gameId: '20261210-900001-900003' }, data: { fetchedAt: now } })
    expect(await lateIdentityBoxDates(prisma, 'NCAAB', now)).toEqual(['2026-12-08'])
  })
})
