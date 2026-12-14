import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveImportPlayers } from '@/lib/core/data/importIdentity'

const db = vi.hoisted(() => ({ registry: vi.fn(), catalog: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  playerIdentityMap: { findMany: db.registry }, sportsPlayer: { findMany: db.catalog },
} }))

const bills = { id: 'buffalo', sport: 'NFL', canonicalName: 'Buffalo Bills', normalizedName: 'buffalo bills',
  position: 'DEF', currentTeam: 'BUF', sleeperId: 'BUF' }
const athlete = { id: 'wr', sport: 'NFL', canonicalName: 'Alex Jones', normalizedName: 'alex jones',
  position: 'WR', currentTeam: 'BUF', sleeperId: '42' }
const espn = { provider: 'espn', sourceId: '-16002', sport: 'NFL' } as const
const flea = { provider: 'fleaflicker', sourceId: '2331', sport: 'NFL', positionHint: 'D/ST',
  nameHint: 'Buffalo Bills', teamHint: 'BUF' } as const
const yahoo = { provider: 'yahoo', sourceId: 'sleeper:42', sport: 'NFL', positionHint: 'WR',
  nameHint: 'Alex Jones', teamHint: 'BUF' } as const

describe('import archive identity evidence', () => {
  beforeEach(() => {
    db.registry.mockReset().mockImplementation(({ where }) => {
      if (where.sleeperId) return [bills, athlete].filter(r => where.sleeperId.in.includes(r.sleeperId))
      if (where.normalizedName) return [athlete]
      return []
    })
    db.catalog.mockReset().mockResolvedValue([])
  })
  it.each([espn, flea, { ...yahoo, sourceId: 'sleeper:BUF', positionHint: 'DEF', nameHint: 'Bills' }])(
    'retains the $provider source ID and verifies the NFL unit', async input => {
      const [result] = await resolveImportPlayers([input])
      expect(result).toMatchObject({ input, source: 'nfl_team_defense', confidence: 'direct',
        player: { canonicalPlayerId: 'buffalo', providerIds: { sleeper: 'BUF' } } })
    })
  it('rejects mismatched labels, athletes, other sports and foreign codes', async () => {
    const results = await resolveImportPlayers([{ ...espn, sport: 'NBA' }, { ...espn, teamHint: 'KC' },
      { ...espn, sourceId: '-16002.0' }, { ...flea, teamHint: 'SEA' }, { ...flea, nameHint: 'Alex Jones' },
      { ...yahoo, sourceId: '42' }, { ...yahoo, teamHint: 'SEA' }])
    expect(results.every(r => r.confidence !== 'direct')).toBe(true)
  })
  it('requires a real registry row even when a catalog hit is available', async () => {
    db.registry.mockResolvedValue([])
    db.catalog.mockResolvedValue([{ ...bills, name: bills.canonicalName }])
    expect((await resolveImportPlayers([espn]))[0].player).toBeNull()
  })
  it('rejects conflicting direct and team IDs', async () => {
    db.registry.mockResolvedValueOnce([{ ...athlete, espnId: espn.sourceId }])
    expect((await resolveImportPlayers([espn]))[0].player).toBeNull()
  })
  it('refuses both claims on the same club', async () => {
    const results = await resolveImportPlayers([flea, { ...flea, sourceId: '2332' }])
    expect(results.map(r => r.player)).toEqual([null, null])
  })
  it('rechecks declared Yahoo imports and leaves pasted athlete names provisional', async () => {
    const [verified, raw] = await resolveImportPlayers([yahoo, { ...yahoo, sourceId: 'yahoo-paste:alex jones|WR|BUF' }])
    expect(verified).toMatchObject({ input: yahoo, source: 'yahoo_declared_sleeper', confidence: 'direct',
      player: { canonicalPlayerId: 'wr' } })
    expect(raw.confidence).not.toBe('direct')
  })
})
