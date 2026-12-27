/**
 * One taxi squad size (lib/taxi/taxiSlotsSync.ts). Lineups are checked against the roster layout; the league column, the
 * dynasty config and the Devy and C2C configs hold copies. Every screen writes the layout first, then all four copies.
 * Against a real database: __tests__/draft-defaults/startup-draft-length-db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  slots: { QB: 1, BN: 6, TAXI: 4 } as Record<string, number>,
  league: {} as Record<string, unknown>,
  refuse: null as string | null,
  written: [] as unknown[],
}))
const db = vi.hoisted(() => ({
  league: { update: vi.fn(async (_a: unknown) => ({})), findUnique: vi.fn(async () => h.league) },
  dynastyLeagueConfig: { updateMany: vi.fn(async (_a: unknown) => ({ count: 1 })) },
  devyLeagueConfig: { updateMany: vi.fn(async (_a: unknown) => ({ count: 1 })) },
  c2CLeagueConfig: { updateMany: vi.fn(async (_a: unknown) => ({ count: 0 })) },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', () => ({
  getRosterEngineRegistry: () => ({ isSupported: () => true, getService: () => ({ getConfig: async () => ({ slots: h.slots }) }) }),
}))
vi.mock('@/lib/roster-engine/UnifiedRosterConfigService', () => ({
  writeLeagueRosterConfig: vi.fn(async (_id: string, config: unknown) => {
    if (h.refuse) throw new Error(h.refuse)
    h.written.push(config)
  }),
}))

import { applyTaxiSizeToRosterLayout, slotsWithTaxiCount, syncTaxiSize, taxiSeatCount } from '@/lib/taxi/taxiSlotsSync'

beforeEach(() => {
  vi.clearAllMocks()
  h.league = { sport: 'NFL', platform: 'manual', leagueType: 'devy', leagueVariant: 'devy_dynasty', isDynasty: true }
  h.refuse = null
  h.written.length = 0
})

describe('a taxi size saved in one place reaches the others', () => {
  it('writes the league column and each config that holds a copy', async () => {
    await syncTaxiSize('L1', '6')
    expect(db.league.update).toHaveBeenCalledWith({ where: { id: 'L1' }, data: { taxiSlots: 6 } })
    expect(db.dynastyLeagueConfig.updateMany).toHaveBeenCalledWith({ where: { leagueId: 'L1' }, data: { taxiSlots: 6 } })
    expect(db.devyLeagueConfig.updateMany).toHaveBeenCalledWith({ where: { leagueId: 'L1' }, data: { taxiSize: 6 } })
    expect(db.c2CLeagueConfig.updateMany).toHaveBeenCalledWith({ where: { leagueId: 'L1' }, data: { taxiSize: 6 } })
  })
  it('an unreadable size writes nothing; one failed write stops neither the save nor the others', async () => {
    await syncTaxiSize('L1', 'many')
    await syncTaxiSize('L1', -2)
    expect(db.league.update).not.toHaveBeenCalled()
    expect(db.dynastyLeagueConfig.updateMany).not.toHaveBeenCalled()
    db.league.update.mockRejectedValueOnce(new Error('db down'))
    await expect(syncTaxiSize('L1', 2)).resolves.toBeUndefined()
    expect(db.devyLeagueConfig.updateMany).toHaveBeenCalledTimes(1)
  })
})

describe('the size lineups are checked against', () => {
  it('counts and sets the taxi spots, and nothing else', () => {
    expect(taxiSeatCount({ QB: 1, TAXI: 3 })).toBe(3)
    expect(taxiSeatCount({ QB: 1 })).toBe(0)
    expect(slotsWithTaxiCount({ QB: 1, BN: 6 }, 2)).toEqual({ QB: 1, BN: 6, TAXI: 2 })
    expect(slotsWithTaxiCount({ QB: 1, TAXI: 2 }, 2)).toBeNull()
  })
  it('is saved through the roster editor’s writer, only when it changes', async () => {
    expect(await applyTaxiSizeToRosterLayout('L1', 6, 'u1')).toBeNull()
    expect(h.written).toEqual([{ templateKey: 'custom', slots: { QB: 1, BN: 6, TAXI: 6 } }])
    await applyTaxiSizeToRosterLayout('L1', 4, 'u1')
    expect(h.written).toHaveLength(1)
  })
  it('comes back with the reason when the sport does not allow that many', async () => {
    h.refuse = 'Taxi exceeds maximum (10).'
    expect(await applyTaxiSizeToRosterLayout('L1', 19, 'u1')).toBe('Taxi exceeds maximum (10).')
    expect(await applyTaxiSizeToRosterLayout('L1', 'many', 'u1')).toMatch(/0 or more/)
  })
  it.each([
    ['an imported league keeps its provider’s roster', { platform: 'sleeper' }],
    ['a redraft league has no taxi squad', { leagueType: 'redraft', leagueVariant: null, isDynasty: false }],
  ])('%s', async (_name, change) => {
    Object.assign(h.league, change)
    expect(await applyTaxiSizeToRosterLayout('L1', 6, 'u1')).toBeNull()
    expect(h.written).toEqual([])
  })
})
