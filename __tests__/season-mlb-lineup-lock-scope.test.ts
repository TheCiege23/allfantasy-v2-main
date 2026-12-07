import type { Prisma, PrismaClient } from '@prisma/client'
import { describe, expect, it, vi } from 'vitest'
import { captureTournamentGameLineups, readTournamentGameLineupLocks } from '@/lib/tournament/seasonGameLineupEvidence'

vi.mock('@/lib/redraft/dailyTeamIdentity', () => ({
  dailyTeamCode: (_sport: string, team: string) => team,
  readDailyTeamNames: async () => new Map(),
}))

describe('MLB tournament game-day lineup locks', () => {
  it('ignores earlier same-day games outside the tournament period and locks at the scheduled cutoff', async () => {
    const earlier = { startTime: new Date('2026-08-10T18:00:00Z'), seasonType: 'regular', status: 'final', homeTeam: 'BOS', awayTeam: 'NYY' }
    const eligible = { ...earlier, startTime: new Date('2026-08-10T21:30:00Z'), status: 'scheduled' }
    const findGames = vi.fn(async ({ where }) => [earlier, eligible].filter(game =>
      game.startTime >= where.startTime.gte && game.startTime < where.startTime.lt,
    ))
    const db = {
      sportsGame: { findMany: findGames },
      redraftRosterPlayer: { findMany: async () => [{ playerId: 'boston-player', team: 'BOS' }] },
    } as unknown as Prisma.TransactionClient
    const scope = { sport: 'MLB' as const,
      tournamentId: 'mlb-test', leagueId: 'room', seasonId: 'season', season: 2026,
      period: 1, manifestHash: 'manifest', startsAt: new Date('2026-08-10T21:00:00Z'), endsAt: new Date('2026-08-11T01:00:00Z'),
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-08-10T21:24:00Z'))
      expect(await readTournamentGameLineupLocks(db, scope, 'roster', new Date())).toEqual([])
      vi.setSystemTime(new Date('2026-08-10T21:25:00Z'))
      expect(await readTournamentGameLineupLocks(db, scope, 'roster', new Date())).toEqual(['boston-player'])
    } finally {
      vi.useRealTimers()
    }
  })
  it('takes the tournament lock before the season lock during pregame capture', async () => {
    const queries: string[] = []
    const tx = {
      $queryRaw: async (sql: TemplateStringsArray) => { queries.push(sql.join('?')) },
      tournamentAuditLog: { findMany: async () => [] },
      redraftSeason: { findUnique: async () => null },
    }
    const db = { $transaction: async (run: (db: typeof tx) => Promise<void>) => run(tx) } as unknown as PrismaClient
    await captureTournamentGameLineups(db, {
      sport: 'MLB', tournamentId: 'mlb-test', leagueId: 'room', seasonId: 'season', season: 2026,
      period: 1, manifestHash: 'manifest', startsAt: new Date('2026-08-10T21:00:00Z'), endsAt: new Date('2026-08-11T01:00:00Z'),
    }, new Date('2026-08-10T21:25:00Z'))
    expect(queries).toEqual([
      expect.stringContaining('tournament_shells'),
      expect.stringContaining('redraft_seasons'),
    ])
  })
})
