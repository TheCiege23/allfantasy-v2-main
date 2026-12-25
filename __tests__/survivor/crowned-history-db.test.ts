// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import type { SurvivorFinaleState } from '@/lib/survivor/SurvivorFinaleEngine'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/survivor/SurvivorVoteEngine', () => ({ getSeasonPointsFromRosterPerformance: async () => 1172 }))
vi.mock('@/lib/survivor/shareCards/hooks', () => ({ afterWinnerCrowned: vi.fn() }))
vi.mock('@/lib/survivor/survivorReunion', () => ({ openReunionChatOnce: vi.fn(async () => {}) }))

const enabled = process.env.RUN_DYNASTY_ROLLOVER_DB === '1'
if (enabled) {
  for (const value of [process.env.DATABASE_URL, process.env.DIRECT_URL]) {
    const url = new URL(value ?? '')
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/dynasty_rollover_audit') {
      throw new Error('Requires the disposable local season rollover database')
    }
  }
}

describe.runIf(enabled)('Survivor championship recovery on PostgreSQL', () => {
  afterAll(() => prisma.$disconnect())

  it('serializes concurrent crowns and repairs missing history once without a second announcement', async () => {
    const { recordCrownedWinner } = await import('@/lib/survivor/SurvivorFinaleEngine')
    const { loadSeasonStory } = await import('@/lib/survivor/seasonStoryServer')
    const leagueId = randomUUID()
    const userId = randomUUID()
    const rosterId = randomUUID()
    await prisma.tenant.upsert({
      where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Test' }, update: {},
    })
    await prisma.appUser.create({ data: { id: userId, username: userId, email: userId + '@test.invalid' } })
    try {
      await prisma.league.create({ data: {
        id: leagueId, userId, platform: 'manual', platformLeagueId: leagueId, name: 'Survivor replay',
        sport: 'NFL', season: 2026, leagueType: 'survivor', survivorMode: true,
      } })
      await prisma.roster.create({ data: { id: rosterId, leagueId, platformUserId: userId, playerData: {} } })
      await prisma.survivorPlayer.create({ data: { leagueId, userId, displayName: 'Jordan' } })
      await prisma.survivorChatChannel.create({ data: { leagueId, name: 'League', channelType: 'league' } })
      await prisma.leagueChampionship.create({ data: {
        leagueId, season: 2025, teamName: 'Prior champion', championUserId: userId, recordedBy: userId,
      } })
      const state: SurvivorFinaleState = {
        open: false, closed: true, finalists: [rosterId, 'runner-up'], finalistCount: 2, juryRosterIds: ['juror'],
        votes: [], votesSubmitted: 1, votesRequired: 1, pendingJuryRosterIds: [], voteCount: { [rosterId]: 1 },
        bonusVotesByFinalist: {}, winnerRosterId: rosterId, crownedAt: new Date('2027-01-13T02:00Z'),
        tieBreakSeasonPoints: null, votingDeadline: null, votingComplete: true,
      }
      const record = () => recordCrownedWinner(leagueId, state, 2026)
      expect(await Promise.all([record(), record()])).toEqual([{ winnerUserId: userId }, { winnerUserId: userId }])
      const where = { leagueId_season: { leagueId, season: 2026 } }
      await prisma.leagueChampionship.delete({ where })
      await record()
      await record()
      expect(await prisma.leagueChampionship.count({ where: { leagueId } })).toBe(2)
      expect(await prisma.survivorChatMessage.count({ where: { leagueId } })).toBe(1)
      expect(await prisma.aIBadge.count({ where: { userId, badgeType: 'survivor_champion' } })).toBe(1)
      expect(await prisma.survivorPlayer.count({ where: { leagueId, playerState: 'survivor_winner' } })).toBe(1)
      const story = await loadSeasonStory(leagueId, 2025)
      expect(story?.season).toBe(2025)
      expect(story?.trophies).toMatchObject([
        { season: 2026, championName: 'Jordan' }, { season: 2025, championName: 'Prior champion' },
      ])
    } finally {
      await prisma.aIBadge.deleteMany({ where: { userId } })
      await prisma.league.deleteMany({ where: { id: leagueId } })
      await prisma.appUser.deleteMany({ where: { id: userId } })
    }
  }, 120_000)
})
