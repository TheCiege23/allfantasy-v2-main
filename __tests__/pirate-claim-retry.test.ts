import { expect, it, vi } from 'vitest'
import { commissionerRetryPirateClaim } from '@/lib/pirate/service'

const now = new Date('2026-12-12T18:00:00Z')

it.each([
  ['pending', false, 'offer'],
  ['pending', true, null],
  ['countered', false, null],
] as const)('retries a %s claim with exchange consent set to %s', async (status, consent, expected) => {
  const claim = {
    id: 'claim', status, leagueId: 'league', seasonId: 'season', week: 3, matchupId: 'game',
    winnerRosterId: 'w', loserRosterId: 'l', playerId: 'star', offeredPlayerId: 'offer',
    counterPlayerId: 'counter', deadlineAt: new Date(now.getTime() - 1),
  }
  const db = {
    $transaction: async (callback: (tx: unknown) => Promise<unknown>): Promise<unknown> => callback(db),
    gameSchedule: { findFirst: async () => ({ startTime: now }) },
    fantasyScheduleGame: { findFirst: async () => null },
    league: { findUnique: async () => ({ sport: 'NFL' }), findUniqueOrThrow: async () => ({ rosterSize: 15, sport: 'NFL', settings: { pirate: { exchangeRequiresConsent: consent } } }) },
    redraftSeason: { findUnique: async () => ({ season: 2026 }), findUniqueOrThrow: async () => ({ id: 'season', season: 2026, status: 'complete', totalWeeks: 3 }) },
    pirateClaim: {
      findFirst: async () => claim, findUnique: async () => claim,
      updateMany: async () => ({ count: 1 }), update: vi.fn(({ data }) => data),
    },
    redraftMatchup: { findUnique: async () => ({
      status: 'final', homeRosterId: 'w', awayRosterId: 'l', homeScore: 99, awayScore: 90,
    }) },
    pirateProtectionSet: { findUnique: async () => ({ status: 'active', playerIds: [], lockAt: now }) },
    redraftRosterPlayer: {
      findFirst: vi.fn(({ where }) => ({ id: where.playerId, playerId: where.playerId, addedAt: new Date(0) })),
      update: vi.fn(), create: vi.fn(), count: async () => 10,
    },
    roster: { findMany: async () => [] },
    redraftLeagueTransaction: { findUnique: async () => ({ metadata: { playerIds: ['star'] } }), createMany: vi.fn() },
  }
  const result = await commissionerRetryPirateClaim({
    leagueId: 'league', claimId: 'claim', actorUserId: 'commissioner', now,
  }, db as never)
  expect(result.settledReturnPlayerId).toBe(expected)
  expect(db.redraftRosterPlayer.create).toHaveBeenCalledTimes(expected ? 2 : 1)
})
