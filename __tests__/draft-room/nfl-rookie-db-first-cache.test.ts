import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  flags: { useDbCacheOnly: false, disableLiveApiOnPageLoad: false },
  cached: vi.fn(),
  stored: vi.fn(),
  save: vi.fn(),
  players: vi.fn(),
  state: vi.fn(),
}))
vi.mock('@/lib/db-first-mode', () => ({ dbFirstMode: h.flags }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsPlayer: { findMany: h.stored }, sportsDataCache: { findUnique: h.cached, upsert: h.save } } }))
vi.mock('@/lib/sleeper-client', () => ({ getAllPlayers: h.players, getNflState: h.state }))

import { loadNflRookieLookup } from '@/lib/draft-room/nflRookieLookup'

beforeEach(() => {
  vi.clearAllMocks()
  h.flags.useDbCacheOnly = false
  h.flags.disableLiveApiOnPageLoad = false
  h.cached.mockResolvedValue({
    expiresAt: new Date(Date.now() + 60_000),
    data: { v: 1, bySleeperId: { '123': 0 }, byNamePos: { 'test rookie|QB': 0 }, byName: { 'test rookie': 0 } },
  })
  h.players.mockResolvedValue({})
  h.save.mockResolvedValue({})
  h.state.mockResolvedValue({season:'2026'})
})

describe('NFL rookie lookup respects DB-first draft loading', () => {
  it.each(['useDbCacheOnly', 'disableLiveApiOnPageLoad'] as const)(
    'uses stored rookie metadata when %s is enabled',
    async flag => {
      h.flags[flag] = true
      const result = await loadNflRookieLookup()
      expect(result.fetchSource).toBe('sportsdatacache_compact')
      expect(result.lookup.bySleeperId.get('123')?.yearsExp).toBe(0)
      expect(h.players).not.toHaveBeenCalled()
      expect(h.state).not.toHaveBeenCalled()
      expect(h.save).not.toHaveBeenCalled()
    },
  )

  it('never calls a provider for an interactive pool, even when global flags allow live APIs', async () => {
    h.players.mockImplementation(() => new Promise(() => {}))
    const result = await loadNflRookieLookup({ allowLive: false })
    expect(result.lookup.bySleeperId.get('123')?.yearsExp).toBe(0)
    expect(h.players).not.toHaveBeenCalled()
    expect(h.state).not.toHaveBeenCalled()
  })

  it('uses fresh stored Sleeper IDs when the compact map expires, never a name guess', async () => {
    h.cached.mockResolvedValueOnce({ expiresAt: new Date(0) })
    h.stored.mockResolvedValueOnce([
      { sleeperId: '11', yearsExp: 0 }, { sleeperId: '12', yearsExp: 4 },
      { sleeperId: '13', yearsExp: null }, { sleeperId: '12', yearsExp: 0 },
    ])
    const { lookup } = await loadNflRookieLookup({ allowLive: false })
    expect(h.stored).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ sport: 'NFL', source: 'sleeper', expiresAt: { gt: expect.any(Date) } }),
    }))
    expect(lookup.bySleeperId.get('11')?.yearsExp).toBe(0)
    expect(lookup.bySleeperId.get('12')?.yearsExp).toBe(4)
    expect(lookup.bySleeperId.has('13')).toBe(false)
    expect(lookup.byName.size).toBe(0)
    expect(h.players).not.toHaveBeenCalled()
  })

  it('returns unknown without calling a provider when the interactive pool has no stored metadata', async () => {
    h.cached.mockResolvedValue(null)
    const result = await loadNflRookieLookup({ allowLive: false })
    expect(result.lookup.hasData).toBe(false)
    expect(h.players).not.toHaveBeenCalled()
  })

  it('keeps expired metadata unknown without a live fetch', async () => {
    h.flags.useDbCacheOnly = true
    h.cached.mockResolvedValue({ expiresAt: new Date(0), data: { v: 1, bySleeperId: { '123': 0 } } })
    const result = await loadNflRookieLookup()
    expect(result.lookup.hasData).toBe(false)
    expect(result.lookup.bySleeperId.size).toBe(0)
    expect(h.players).not.toHaveBeenCalled()
    expect(h.save).not.toHaveBeenCalled()
  })

  it('retains the permitted live lookup and compact-cache refresh when flags are off', async () => {
    h.players.mockResolvedValue({
      '123': { player_id: '123', full_name: 'Test Rookie', position: 'QB', years_exp: 0 },
    })
    const result = await loadNflRookieLookup()
    expect(result.fetchSource).toBe('sleeper_live')
    expect(result.lookup.bySleeperId.get('123')?.yearsExp).toBe(0)
    expect(h.players).toHaveBeenCalledOnce()
    await vi.waitFor(()=>expect(h.save).toHaveBeenCalledOnce())
    expect(h.save.mock.calls[0][0].create.data).toMatchObject({season:2026,observedAt:expect.any(String)})
  })
})
