import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  storedLeagues: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: { fantraxLeague: { findUnique: h.findUnique, findMany: h.findMany }, league: { findMany: h.storedLeagues } },
}))

import { equivalentPlatformLeagueIds, platformLeagueIdWhere } from '@/lib/league-import/samePlatformLeague'

beforeEach(() => {
  h.findUnique.mockReset()
  h.findMany.mockReset()
  h.storedLeagues.mockReset()
})

describe('the same provider league under every id it is stored by', () => {
  it('any provider but Fantrax: the id itself, and the database is not asked', async () => {
    expect(await equivalentPlatformLeagueIds('sleeper', '1359284500814647296')).toEqual(['1359284500814647296'])
    expect(await platformLeagueIdWhere('espn', '123')).toBe('123')
    expect(h.findUnique).not.toHaveBeenCalled()
  })

  it('🛑 Fantrax: snapshots sharing the real Fantrax league id, in the same season, are one league', async () => {
    // Production 2026-11-22: one 180-team league, six copies, three accounts, six different ids.
    h.findUnique.mockResolvedValue({ sourceLeagueId: '7qkhjoyomt7op56k', season: 2026 })
    h.findMany.mockResolvedValue([{ id: 'snap-tommy' }, { id: 'snap-warpirate' }, { id: 'snap-mine' }])
    expect(await equivalentPlatformLeagueIds('fantrax', 'snap-mine')).toEqual(['snap-mine', 'snap-tommy', 'snap-warpirate'])
    expect(h.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { sourceLeagueId: '7qkhjoyomt7op56k', season: 2026 } }))
    expect(await platformLeagueIdWhere('fantrax', 'snap-mine')).toEqual({ in: ['snap-mine', 'snap-tommy', 'snap-warpirate'] })
  })

  it('a Fantrax league imported once keeps the plain id', async () => {
    h.findUnique.mockResolvedValue({ sourceLeagueId: 'abc', season: 2026 })
    h.findMany.mockResolvedValue([{ id: 'only' }])
    expect(await platformLeagueIdWhere('fantrax', 'only')).toBe('only')
  })

  it('a CSV-era snapshot with no Fantrax id matches nothing but itself', async () => {
    h.findUnique.mockResolvedValue({ sourceLeagueId: null, season: 2026 })
    expect(await equivalentPlatformLeagueIds('fantrax', 'csv-row')).toEqual(['csv-row'])
    expect(h.findMany).not.toHaveBeenCalled()
  })

  it('a failed read costs a duplicate, never a wrong join', async () => {
    h.findUnique.mockRejectedValue(new Error('db down'))
    expect(await equivalentPlatformLeagueIds('fantrax', 'x')).toEqual(['x'])
  })
})

describe('one Yahoo league, pasted (`nfl.l.<n>`) and connected (`470.l.<n>`)', () => {
  const NFL_2026 = { season: 2026, sport: 'NFL' }
  const stored = (...ids: string[]) => h.storedLeagues.mockResolvedValue(ids.map((platformLeagueId) => ({ platformLeagueId })))

  it("a connected league also answers to its pasted id, Yahoo's own id first, and nothing is read", async () => {
    expect(await equivalentPlatformLeagueIds('yahoo', '470.l.424242', NFL_2026)).toEqual(['470.l.424242', 'nfl.l.424242'])
    expect(await platformLeagueIdWhere('yahoo', '470.l.424242', NFL_2026)).toEqual({ in: ['470.l.424242', 'nfl.l.424242'] })
    expect(await equivalentPlatformLeagueIds('yahoo', '465.l.7', { season: 2026, sport: 'nhl' })).toEqual(['465.l.7', 'nhl.l.7'])
    expect(h.storedLeagues).not.toHaveBeenCalled()
  })

  it("a pasted league finds Yahoo's id for it on a copy already stored, in the same sport and season", async () => {
    stored('nfl.l.424242', '470.l.424242')
    expect(await equivalentPlatformLeagueIds('yahoo', 'nfl.l.424242', NFL_2026)).toEqual(['nfl.l.424242', '470.l.424242'])
    expect(h.storedLeagues).toHaveBeenCalledWith(
      expect.objectContaining({ where: { platform: 'yahoo', season: 2026, sport: 'NFL', platformLeagueId: { endsWith: '.l.424242' } } }),
    )
  })

  it('a pasted league nobody has connected is only itself', async () => {
    stored('nfl.l.424242')
    expect(await platformLeagueIdWhere('yahoo', 'nfl.l.424242', NFL_2026)).toBe('nfl.l.424242')
  })

  it("🛑 two of Yahoo's games for one sport and season cannot both be right, so neither is joined", async () => {
    stored('470.l.424242', '461.l.424242')
    expect(await equivalentPlatformLeagueIds('yahoo', 'nfl.l.424242', NFL_2026)).toEqual(['nfl.l.424242'])
  })

  it('🛑 a caller that cannot say which season and sport gets the id alone: Yahoo reuses the number', async () => {
    for (const scope of [undefined, {}, { season: 2026 }, { sport: 'NFL' }, { season: null, sport: 'NFL' }, { season: 2026, sport: ' ' }]) {
      expect(await equivalentPlatformLeagueIds('yahoo', '470.l.424242', scope), JSON.stringify(scope)).toEqual(['470.l.424242'])
      expect(await equivalentPlatformLeagueIds('yahoo', 'nfl.l.424242', scope)).toEqual(['nfl.l.424242'])
    }
    expect(h.storedLeagues).not.toHaveBeenCalled()
  })

  it("a key naming another sport than the import, or no league at all, is nobody else's", async () => {
    stored('470.l.5')
    expect(await equivalentPlatformLeagueIds('yahoo', 'nba.l.5', NFL_2026)).toEqual(['nba.l.5'])
    expect(await equivalentPlatformLeagueIds('yahoo', 'something', NFL_2026)).toEqual(['something'])
    expect(h.storedLeagues).not.toHaveBeenCalled()
  })

  it('a failed read costs a duplicate, never a wrong join', async () => {
    h.storedLeagues.mockRejectedValue(new Error('db down'))
    expect(await equivalentPlatformLeagueIds('yahoo', 'nfl.l.424242', NFL_2026)).toEqual(['nfl.l.424242'])
  })
})
