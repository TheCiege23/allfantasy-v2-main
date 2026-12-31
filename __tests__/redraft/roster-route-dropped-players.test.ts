/**
 * 🛑 `/api/redraft/roster` loaded every row a roster ever had. A dropped player keeps his row (`droppedAt`), so the
 * Season Hub, the Trade Center and the trade block listed players the team no longer has. In the lineup save, the
 * old row of a player who was dropped and picked up again could stand in for his current one.
 *
 * The roster query here honours the filter it is given, so each of the route's three loads is tested by what
 * comes back, not by how it asks.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '../helpers/createMockNextRequest'

type Row = { playerId: string; slotType: string; droppedAt: Date | null; [key: string]: unknown }
const h = vi.hoisted(() => ({
  rows: [] as Row[],
  bestBallMode: false,
  taxi: vi.fn(async () => ({ issues: [], promotions: [], seasonId: 's1', season: 2026 })),
  history: vi.fn(async () => {}),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => {
  const none = { findMany: vi.fn(async () => []) }
  const tx = {
    redraftRosterPlayer: {
      updateMany: vi.fn(async ({ where, data }: { where: { playerId: string; droppedAt: null }; data: { slotType: string } }) => {
        for (const row of h.rows) if (row.playerId === where.playerId && row.droppedAt === where.droppedAt) row.slotType = data.slotType
        return { count: 1 }
      }),
    },
  }
  return {
    prisma: {
      redraftRoster: {
        findFirst: vi.fn(async ({ include }: { include: { players: true | { where: { droppedAt: null } } } }) => {
          const where = include.players === true ? {} : include.players.where
          return {
            id: 'rr-1', leagueId: 'L', ownerId: 'user-1',
            players: h.rows.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value)).map((row) => ({ ...row })),
            season: { season: 2026, sport: 'NBA', currentWeek: 6, totalWeeks: 20 },
          }
        }),
      },
      league: {
        findUnique: vi.fn(async () => ({
          settings: {}, platform: 'manual', survivorMode: false, lockAllMoves: false,
          guillotineMode: false, leagueType: 'redraft', leagueVariant: null, bestBallMode: h.bestBallMode,
        })),
      },
      roster: { findFirst: vi.fn(async () => null) },
      playerIdentityMap: none, playerWeeklyScore: none, fantasyProjection: none, aFProjectionSnapshot: none,
      playerSeasonStats: none, allFantasyAdpSnapshot: none, sportsInjury: none, sportsGame: none, sportsPlayer: none,
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    },
  }
})
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: vi.fn().mockResolvedValue({ ok: true, status: 200 }) }))
vi.mock('@/lib/redraft/lineupLock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/lineupLock')>()),
  hydrateRedraftLineupLocks: vi.fn(async (_db: unknown, args: { players: unknown[] }) => ({ players: args.players, warnings: [] })),
}))
vi.mock('@/lib/redraft/lineupValidation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/lineupValidation')>()),
  validateRedraftLineup: vi.fn(() => ({ ok: true, issues: [] })),
}))
vi.mock('@/lib/player-data/getNormalizedPlayerData', () => ({ getNormalizedPlayerData: vi.fn(async () => []) }))
vi.mock('@/lib/redraft/redraftRosterIdentity', () => ({
  resolveRedraftRosterLookup: vi.fn(async () => ({ season: { id: 's1', leagueId: 'L' }, roster: { id: 'rr-1', ownerId: 'user-1' } })),
}))
vi.mock('@/lib/redraft/rosterMoveHistory', () => ({ recordRedraftRosterMoveHistory: h.history }))
vi.mock('@/lib/taxi/taxiRulesService', () => ({ checkTaxiSave: h.taxi, logTaxiPromotions: vi.fn() }))

import { GET, PATCH } from '@/app/api/redraft/roster/route'
import { BEST_BALL_LINEUP_CODE } from '@/lib/guillotine/guillotineBestBall'

const row = (playerId: string, slotType: string, droppedAt: Date | null = null): Row => ({
  playerId, slotType, droppedAt, playerName: playerId.toUpperCase(), position: 'PG', team: 'BOS', sport: 'NBA',
  isLocked: false, injuryStatus: null, byeWeek: null,
})
const save = (...moves: Array<{ playerId: string; toSlot: string }>) =>
  PATCH(createMockNextRequest('http://localhost/api/redraft/roster', { method: 'PATCH', body: { rosterId: 'rr-1', week: 6, moves } }))
const listed = async (res: Response) =>
  ((await res.json()) as { roster: { players: Row[] } }).roster.players.map((p) => `${p.playerId}:${p.slotType}`)

beforeEach(() => {
  vi.clearAllMocks()
  h.bestBallMode = false
  // `back` was on injured reserve, was dropped, and was picked up again. `gone` was on the taxi squad and was dropped.
  h.rows = [row('p1', 'PG'), row('back', 'BN'), row('back', 'IR', new Date('2026-11-01')), row('gone', 'TAXI', new Date('2026-11-01'))]
})

describe('/api/redraft/roster and players the team dropped', () => {
  it('🛑 reading a roster lists only the players on it now', async () => {
    const res = await GET(createMockNextRequest('http://localhost/api/redraft/roster?rosterId=rr-1&week=6'))
    expect(res.status).toBe(200)
    expect(await listed(res)).toEqual(['p1:PG', 'back:BN'])
  })

  it('🛑 saving a lineup answers with only the players on it now', async () => {
    const res = await save({ playerId: 'p1', toSlot: 'BN' })
    expect(res.status).toBe(200)
    expect(await listed(res)).toEqual(['p1:BN', 'back:BN'])
  })

  it('🛑 the taxi rules and the lineup history are given the current row, never a dropped one', async () => {
    expect((await save({ playerId: 'p1', toSlot: 'BN' })).status).toBe(200)
    expect(h.taxi).toHaveBeenCalledWith(expect.objectContaining({ beforeTaxi: [], afterTaxi: [], afterRoster: ['p1', 'back'] }))
    expect(h.history).toHaveBeenCalledWith(expect.objectContaining({
      beforeSlotAssignments: { p1: 'PG', back: 'BN' }, afterSlotAssignments: { p1: 'BN', back: 'BN' },
    }))
  })

  it("🛑 a re-added player's old injured reserve row does not open the best ball lineup lock", async () => {
    h.bestBallMode = true
    const res = await save({ playerId: 'back', toSlot: 'PG' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: BEST_BALL_LINEUP_CODE })
  })
})
