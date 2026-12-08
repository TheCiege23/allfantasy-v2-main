import type { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPiratePlayerPresentation } from '@/lib/pirate/playerPresentation'

const mocks = vi.hoisted(() => ({
  nflMedia: vi.fn(),
  storedHeadshots: vi.fn(),
  teamLogos: vi.fn(),
  formerPlayers: vi.fn(),
  leagueScores: vi.fn(),
  weeklyStats: vi.fn(),
}))

vi.mock('@/lib/player-media', () => ({ attachPlayerMediaBatch: mocks.nflMedia }))
vi.mock('@/lib/draft-room/storedPickHeadshot', () => ({ resolveStoredHeadshotsBatch: mocks.storedHeadshots }))
vi.mock('@/lib/sport-teams/storedTeamLogos', () => ({ getStoredTeamLogoResolver: mocks.teamLogos }))

const db = {
  redraftRosterPlayer: { findMany: mocks.formerPlayers },
  leaguePlayerWeeklyScore: { findMany: mocks.leagueScores },
  playerWeeklyScore: { findMany: mocks.weeklyStats },
} as unknown as Prisma.TransactionClient

const known = { playerId: '4', playerName: 'Guard Four', team: 'Local Club', position: 'G' }
const previous = { playerId: '9', playerName: 'Former Player', team: 'Former Club', position: 'G' }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.teamLogos.mockResolvedValue((team: string) => team === 'Local Club' ? 'https://example.test/local.png' : null)
  mocks.formerPlayers.mockResolvedValue([previous])
  mocks.storedHeadshots.mockResolvedValue(new Map([['4', 'https://example.test/guard.png']]))
  mocks.leagueScores.mockResolvedValue([{ playerId: '4', week: 4, points: 0 }])
  mocks.weeklyStats.mockResolvedValue([{ playerId: '4', week: 4, stats: { points: 28, rebounds: 9 } }])
})

describe('Pirate player presentation', () => {
  it('resolves non-NFL identities by sport, keeps former players, and combines real weekly totals with league points', async () => {
    const presentation = await readPiratePlayerPresentation(db, {
      leagueId: 'league', seasonId: 'active-season', season: 2026, sport: 'NCAAB', week: 5, players: [known],
      claims: [{ week: 3, playerId: previous.playerId, offeredPlayerId: null, counterPlayerId: null, settledReturnPlayerId: null }],
    })

    expect(mocks.nflMedia).not.toHaveBeenCalled()
    expect(mocks.storedHeadshots).toHaveBeenCalledWith('NCAAB', [known, previous])
    expect(mocks.weeklyStats).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ sport: 'NCAAB', season: 2026, isFinalized: true, week: { in: [4, 3] } }),
    }))
    expect(presentation['4']).toMatchObject({
      headshotUrl: 'https://example.test/guard.png', teamLogoUrl: 'https://example.test/local.png',
      weeks: { 4: { points: 0, stats: ['PTS 28', 'REB 9'] } },
    })
    expect(presentation['9']).toMatchObject({ playerName: 'Former Player', headshotUrl: null, weeks: {} })
  })
})
