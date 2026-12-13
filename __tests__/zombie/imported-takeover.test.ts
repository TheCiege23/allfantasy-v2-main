import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/zombie/zombieWeekGameStart', () => ({ trustedZombieWeekStart: vi.fn(async () => new Date('2026-12-10T20:00:00Z')) }))
import { activateImportedZombieTakeover } from '@/lib/zombie/importedTakeover'
import type { TakeoverInput } from '@/lib/zombie/importedTakeoverInput'

const now = new Date('2026-12-09T20:00:00Z')
function makeInput(): TakeoverInput {
  const items = { serum: 0, weapon_knife: 0, weapon_axe: 0, weapon_bow: 0, weapon_gun: 0, weapon_bomb: 0 }
  return { action: 'takeover', season: 2026, lastSettledWeek: 13, confirmed: true, confirmSchedule: true,
    reason: 'Verified the external Week 13 report.', teams: [
      { rosterId: 'r1', role: 'Whisperer', ambushes: 2, revealed: false, items: { ...items, weapon_gun: 1 } },
      { rosterId: 'r2', role: 'Survivor', ambushes: 0, revealed: true, items: { ...items, serum: 2 } },
      { rosterId: 'r3', role: 'Zombie', ambushes: 0, revealed: false, items },
    ],
  }
}
function database(sport = 'NFL', status = 'external', redraft = { playoffStartWeek: 16, totalWeeks: 17 }) {
  const team = vi.fn(async ({ data }) => ({ id: data.rosterId }))
  const record = { season: 2026, sport, platform: 'manual', settings: {}, userId: 'u1', lockAllMoves: false,
    zombieLeague: { id: 'z1', status, season: 2026, hordeTakeoverWeek: null },
    nativeConversion: { id: 'conversion', fromSeason: 2026, status: 'applied' } }
  const rosters = [1, 2, 3].map(i => ({ id: 's' + i, ownerId: 'u' + i, teamName: 'Team ' + i }))
  return {
    league: { findUnique: vi.fn(async () => record), update: vi.fn() },
    redraftSeason: { findUnique: vi.fn(async () => ({ id: 'season', status: 'in_season', ...redraft, rosters })), update: vi.fn() },
    roster: { findMany: vi.fn(async () => rosters.map((row, i) => ({ id: 'r' + (i + 1), redraftRosterId: row.id, platformUserId: row.ownerId }))) },
    appUser: { findMany: vi.fn(async () => rosters.map(row => ({ id: row.ownerId }))) },
    redraftMatchup: { findMany: vi.fn(async () => []), createMany: vi.fn() },
    zombieLeagueTeam: { count: vi.fn(async () => 0), create: team },
    zombieWeeklyResolution: { count: vi.fn(async () => 0) },
    whispererRecord: { count: vi.fn(async () => 0), create: vi.fn() },
    zombieTeamItem: { createMany: vi.fn() },
    zombieResourceLedger: { createMany: vi.fn() },
    zombieCoWhisperer: { create: vi.fn() },
    zombieLeague: { update: vi.fn() },
    leagueNativeConversion: { update: vi.fn() },
    zombieAuditLog: { create: vi.fn() },
  }
}
describe('imported Zombie takeover', () => {
  it('carries roles, unused NFL items and the existing hidden Whisperer balance together', async () => {
    const tx = database()
    expect(await activateImportedZombieTakeover(tx as never, 'l1', 'u1', makeInput(), now)).toEqual({ firstWeek: 14 })
    expect(tx.zombieLeagueTeam.create.mock.calls.map(([call]) => call.data.status)).toEqual(['Whisperer', 'Survivor', 'Zombie'])
    expect(tx.whispererRecord.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', ambushesRemaining: 2, isPubliclyRevealed: false }) })
    expect(tx.zombieTeamItem.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ userId: 'u1', itemType: 'weapon_gun' })] })
    expect(tx.zombieTeamItem.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ itemType: 'serum' }), expect.objectContaining({ itemType: 'serum' })] })
    expect(tx.zombieLeague.update).toHaveBeenCalledWith({ where: { id: 'z1' }, data: expect.objectContaining({ seasonStartWeek: 14, totalWeeks: 15, status: 'active', whispererIsPublic: false }) })
    const future = tx.redraftMatchup.createMany.mock.calls[0]?.[0].data as { week: number }[]
    expect(new Set(future.map(row => row.week))).toEqual(new Set([14, 15]))
    expect(tx.leagueNativeConversion.update).toHaveBeenCalledWith({ where: { leagueId: 'l1' }, data: { undoClosedAt: now } })
  })

  it('runs an imported NFL league with no playoffs through Week 18, the native Zombie season', async () => {
    // A no-playoff import's regular season is all 18 weeks. The old hand-kept cap stopped the outbreak at 17.
    const tx = database('NFL', 'external', { playoffStartWeek: 19, totalWeeks: 18 })
    expect(await activateImportedZombieTakeover(tx as never, 'l1', 'u1', makeInput(), now)).toEqual({ firstWeek: 14 })
    expect(tx.zombieLeague.update).toHaveBeenCalledWith({ where: { id: 'z1' }, data: expect.objectContaining({ seasonStartWeek: 14, totalWeeks: 18 }) })
    const future = tx.redraftMatchup.createMany.mock.calls[0]?.[0].data as { week: number }[]
    expect(new Set(future.map(row => row.week))).toEqual(new Set([14, 15, 16, 17, 18]))
  })

  it('carries non-NFL inventory into the balance ledger used by settlement', async () => {
    const tx = database('NBA')
    expect(await activateImportedZombieTakeover(tx as never, 'l1', 'u1', makeInput(), now)).toEqual({ firstWeek: 14 })
    expect(tx.zombieResourceLedger.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ rosterId: 'r2', resourceType: 'serum', balance: 2 })] })
  })

  it('refuses duplicate seats, unapproved schedule changes, and a retried takeover before making writes', async () => {
    const tx = database()
    const duplicate = makeInput()
    duplicate.teams[2]!.rosterId = 'r2'
    expect(await activateImportedZombieTakeover(tx as never, 'l1', 'u1', duplicate, now)).toMatchObject({ error: expect.stringContaining('roster changed') })
    expect(await activateImportedZombieTakeover(tx as never, 'l1', 'u1', { ...makeInput(), confirmSchedule: false }, now)).toMatchObject({ error: expect.stringContaining('round-robin') })
    const active = database('NFL', 'active')
    expect(await activateImportedZombieTakeover(active as never, 'l1', 'u1', makeInput(), now)).toHaveProperty('error')
    expect(tx.zombieLeagueTeam.create).not.toHaveBeenCalled()
    expect(tx.redraftMatchup.createMany).not.toHaveBeenCalled()
    expect(active.zombieLeagueTeam.create).not.toHaveBeenCalled()
  })
})
