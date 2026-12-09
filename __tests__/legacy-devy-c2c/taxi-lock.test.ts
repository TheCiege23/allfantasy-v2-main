// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, ensureOpening } = vi.hoisted(() => ({
  db: {
    league: { findUnique: vi.fn() },
    c2CLeague: { findUnique: vi.fn() },
    sportsGame: { findFirst: vi.fn() },
    devyLeague: { findUnique: vi.fn() },
    devyPlayerState: { findUnique: vi.fn(), count: vi.fn(), update: vi.fn() },
    devyTaxiSlot: { deleteMany: vi.fn() },
    devyDevySlot: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  },
  ensureOpening: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/season-week/deriveDailySportSeasonStart', () => ({ ensureDailySportSeasonStart: ensureOpening }))

import { resolveTaxiLock } from '@/lib/c2c/taxiLockResolver'
import { moveToTaxi, promoteToActive } from '@/lib/devy/rosterEngine'

beforeEach(() => {
  vi.resetAllMocks()
  db.c2CLeague.findUnique.mockResolvedValue({ taxiLockDeadline: null })
})

describe('legacy C2C taxi deadline', () => {
  const openingKickoff = new Date('2026-09-10T20:20:00Z')

  it('uses the same season opener in October as it did in September', async () => {
    db.league.findUnique.mockResolvedValue({ sport: 'NFL', season: 2026, settings: { c2cTaxiLockMode: 'start_of_season' } })
    db.sportsGame.findFirst.mockResolvedValue({ startTime: openingKickoff })
    expect(await resolveTaxiLock('league', new Date('2026-09-09'))).toMatchObject({ lockedAt: openingKickoff, isLocked: false })
    expect(await resolveTaxiLock('league', new Date('2026-10-01'))).toMatchObject({ lockedAt: openingKickoff, isLocked: true })
    expect(db.sportsGame.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { sport: 'NFL', season: 2026, seasonType: 'regular', startTime: { not: null }, week: 1 },
    }))
  })

  it('starts the preseason lock a week before kickoff', async () => {
    db.league.findUnique.mockResolvedValue({ sport: 'NFL', season: 2026, settings: { c2cTaxiLockMode: 'preseason' } })
    db.sportsGame.findFirst.mockResolvedValue({ startTime: openingKickoff })
    expect(await resolveTaxiLock('league', new Date('2026-09-06'))).toMatchObject({
      lockedAt: new Date('2026-09-03T20:20:00Z'), isLocked: true,
    })
  })

  it('honors a custom date before consulting the schedule and leaves no-limit open', async () => {
    db.c2CLeague.findUnique.mockResolvedValue({ taxiLockDeadline: openingKickoff })
    db.league.findUnique.mockResolvedValue({ sport: 'NFL', season: 2026, settings: { c2cTaxiLockMode: 'start_of_season' } })
    expect(await resolveTaxiLock('league', openingKickoff)).toMatchObject({ lockedAt: openingKickoff, isLocked: true })
    db.league.findUnique.mockResolvedValue({ sport: 'NFL', season: 2026, settings: { c2cTaxiLockMode: 'no_limit' } })
    expect(await resolveTaxiLock('league', openingKickoff)).toMatchObject({ lockedAt: null, isLocked: false })
    expect(db.sportsGame.findFirst).not.toHaveBeenCalled()
  })

  it('uses a verified basketball opening day and leaves an estimate pending', async () => {
    db.league.findUnique.mockResolvedValue({ sport: 'NBA', season: 2026, settings: { c2cTaxiLockMode: 'start_of_season' } })
    db.sportsGame.findFirst.mockResolvedValue(null)
    ensureOpening.mockResolvedValueOnce({ opener: '2026-10-20', estimated: true }).mockResolvedValueOnce({ opener: '2026-10-20', estimated: false })
    expect(await resolveTaxiLock('league', new Date('2026-11-01'))).toMatchObject({ lockedAt: null, isLocked: false })
    expect(await resolveTaxiLock('league', new Date('2026-11-01'))).toMatchObject({
      lockedAt: new Date('2026-10-20T04:00:00Z'), isLocked: true,
    })
  })
})

describe('legacy Devy taxi deadline', () => {
  it('blocks a promotion out of taxi after the deadline', async () => {
    db.devyLeague.findUnique.mockResolvedValue({ taxiLockDeadline: new Date(0) })
    db.devyPlayerState.findUnique.mockResolvedValue({ bucketState: 'taxi', playerType: 'taxi' })
    await expect(promoteToActive('league', 'roster', 'player', 'active_bench')).rejects.toThrow('Taxi lock deadline has passed')
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('removes the occupied taxi slot when a player leaves an open taxi', async () => {
    db.devyLeague.findUnique.mockResolvedValue({ taxiLockDeadline: null, activeRosterSize: 10, benchSlots: 5, irSlots: 1 })
    db.devyPlayerState.count.mockResolvedValue(3)
    db.devyPlayerState.findUnique.mockResolvedValue({ bucketState: 'taxi', playerType: 'taxi' })
    db.$transaction.mockImplementation(async (run) => run(db))
    await promoteToActive('league', 'roster', 'player', 'active_bench')
    expect(db.devyTaxiSlot.deleteMany).toHaveBeenCalledWith({ where: { leagueId: 'league', rosterId: 'roster', playerId: 'player' } })
    expect(db.devyPlayerState.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ bucketState: 'active_bench' }),
    }))
  })

  it('checks eligibility on the requesting roster before placing a player in taxi', async () => {
    db.devyLeague.findUnique.mockResolvedValue({ taxiRookieOnly: true, taxiAllowNonRookies: false })
    db.devyPlayerState.findUnique.mockResolvedValue({ bucketState: 'active_bench', playerType: 'veteran' })
    await expect(moveToTaxi('league', 'roster', 'player')).rejects.toThrow('Taxi is rookie-only')
    expect(db.devyPlayerState.findUnique).toHaveBeenCalledWith({
      where: { leagueId_rosterId_playerId: { leagueId: 'league', rosterId: 'roster', playerId: 'player' } },
    })
  })
})
