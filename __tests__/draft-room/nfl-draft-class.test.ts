import { beforeEach, describe, expect, it, vi } from 'vitest'
import { classRow, isClassMember } from '@/lib/draft-room/nflDraftClass'
import { availableNflRookies } from '@/lib/draft-room/availableNflRookies'

const db = vi.hoisted(() => {
  const many = () => ({ findMany: vi.fn().mockResolvedValue([]) })
  return {
    sportsDataCache: { findUnique: vi.fn() }, redraftSeason: { findFirst: vi.fn().mockResolvedValue({ id: 'current' }) },
    roster: many(), devyRights: many(), devyDevySlot: many(), devyTaxiSlot: many(), devyPlayerState: many(),
    c2CPlayerState: many(), redraftRosterPlayer: many(), devyPlayer: many(), playerIdentityMap: many(), sportsPlayer: many(),
  }
})
vi.mock('@/lib/prisma', () => ({ prisma: db }))
const row = classRow('123', 'New Player Jr.', { years_exp: 0, team: 'SEA', metadata: { rookie_year: '2026' } })
const read = () => availableNflRookies('league', 2026)
beforeEach(() => {
  db.sportsDataCache.findUnique.mockResolvedValue({ data: [row], expiresAt: new Date(Date.now() + 60000) })
})
describe('NFL rookie draft', () => {
  it('requires both verified year and zero experience and a team', () => {
    expect(row).toMatchObject({ year: 2026 })
    for (const change of [{ years_exp: 1 }, { years_exp: null }, { metadata: {} }, { team: null }]) {
      expect(classRow('123', 'New Player', { years_exp: 0, team: 'SEA', metadata: { rookie_year: '2026' }, ...change })).toBeNull()
    }
  })
  it('rejects another class and an unrelated player borrowing the ID', async () => {
    expect((await availableNflRookies('league', 2028)).size).toBe(0)
    expect(isClassMember(await read(), '123', 'New Player')).toBe(true)
    expect(isClassMember(await read(), '123', 'Old Player')).toBe(false)
    expect(isClassMember(await read(), '999', 'New Player')).toBe(false)
  })
  it('rechecks rights when the room is already open', async () => {
    expect((await read()).size).toBe(1)
    db.devyRights.findMany.mockResolvedValueOnce([{ devyPlayerId: 'college', promotedProPlayerId: 'sleeper:123' }])
    expect((await read()).size).toBe(0)
    db.devyRights.findMany.mockResolvedValueOnce([{ devyPlayerId: 'college' }])
    db.devyPlayer.findMany.mockResolvedValueOnce([{ sleeperId: '123' }])
    expect((await read()).size).toBe(0)
  })
  it.each(['devyTaxiSlot','devyDevySlot','devyPlayerState','c2CPlayerState','redraftRosterPlayer'] as const)('excludes %s by name across providers', async key => {
    db[key].findMany.mockResolvedValueOnce([{ playerId: 'other', playerName: 'New Player', slotType: 'devy' }])
    expect((await read()).size).toBe(0)
  })
  it('distinguishes two pros sharing a name', async () => {
    db.redraftRosterPlayer.findMany.mockResolvedValueOnce([{ playerId: '456', playerName: 'New Player', slotType: 'bench' }])
    expect((await read()).size).toBe(1)
  })
  it('limits fictional players to their test league and filters them by class, experience and Devy rights', async () => {
    const base = { team: 'SEA', position: 'WR', year: 2028, yearsExp: 0 }
    const make = (suffix: string, name: string) => ({ ...base, name, id: `test-league-rookie-${suffix}` })
    const eligible = make('a', 'Sim Free')
    const rostered = make('b', 'Sim Held')
    const settings = { isTestLeague: true, simulatedNflRookieClass: [
      eligible, rostered, { ...make('c', 'Sim Veteran'), yearsExp: 1 },
      { ...make('d', 'Sim Earlier'), year: 2027 },
    ] }
    expect((await availableNflRookies('other', 2028, settings)).size).toBe(0)
    expect((await availableNflRookies('league', 2028, { ...settings, isTestLeague: false })).size).toBe(0)
    db.devyRights.findMany.mockResolvedValueOnce([{ devyPlayerId: 'college', promotedProPlayerId: rostered.id }])
    expect([...(await availableNflRookies('league', 2028, settings)).keys()]).toEqual([eligible.id])
  })
  it('checks embedded Devy rosters and fails closed on errors or stale evidence', async () => {
    db.roster.findMany.mockResolvedValueOnce([{ playerData: { devy: ['123'] } }])
    expect((await read()).size).toBe(0)
    db.devyRights.findMany.mockRejectedValueOnce(new Error('offline'))
    await expect(read()).rejects.toThrow('offline')
    db.sportsDataCache.findUnique.mockResolvedValueOnce({ data: [row], expiresAt: new Date(0) })
    expect((await read()).size).toBe(0)
  })
})
