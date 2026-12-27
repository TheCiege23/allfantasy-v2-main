/**
 * NFL draft rankings come from the live Sleeper board saved in our database, not from the committed
 * export that held no 2026 rookie and quoted last March's injuries.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  createMany: vi.fn(),
  getSeasonBoard: vi.fn(),
  ffc: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsDataCache: { findUnique: h.findUnique },
    adpDataRecord: { findMany: h.findMany, createMany: h.createMany },
    aiAdpSnapshot: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/sports-data/sleeperMarketService', () => ({ getSeasonBoard: h.getSeasonBoard }))
vi.mock('@/lib/adp-data', () => ({ fetchAllFFCFormats: h.ffc }))
vi.mock('@/lib/ai-adp-engine/aiAdpConsumerFlag', () => ({ isAiAdpConsumerEnabled: () => false }))

import { loadNflMarketBoard, toNflMarketBoard } from '@/lib/adp/nflMarketBoard'
import { clearMultiADPCache, findMultiADP, getConsensusADP, primeMultiPlatformADP } from '@/lib/multi-platform-adp'
import { runAdpImporter, sourceWeight } from '@/lib/workers/adp-importer'

type P = { playerId: string; name: string; position: string; team: string | null; yearsExp: number; adp: Record<string, number | null> }
const player = (playerId: string, name: string, position: string, team: string | null, adp: P['adp']): P => ({
  playerId, name, position, team, yearsExp: 1, adp,
})
const LOVE = player('1', 'Jeremiyah Love', 'RB', 'ARI', { adp_ppr: 27.7, adp_std: 21.4, adp_dynasty_ppr: 12, adp_dynasty_2qb: 15 })
const TRADED = player('2', 'Traded Man', 'WR', 'NYJ', { adp_ppr: 40, adp_std: null })
const RETIRED = player('3', 'Colton Dowell', 'WR', null, { adp_ppr: 57 })
const DEFENDER = player('4', 'Rookie Edge', 'DL', 'CLE', { adp_ppr: 90, adp_idp: 60 })
const UNPRICED = player('5', 'Nobody Home', 'WR', 'CLE', { adp_ppr: null })
const filler = Array.from({ length: 150 }, (_, i) => player(`f${i}`, `Depth ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`, 'TE', 'DAL', { adp_ppr: 200 + i }))
const board = (season: string, players: P[]) => ({ version: 1, season, players: Object.fromEntries(players.map((p) => [p.playerId, p])) })
const FULL = [LOVE, TRADED, RETIRED, DEFENDER, UNPRICED, ...filler]
const saved = (rows: Record<string, unknown>) =>
  h.findUnique.mockImplementation(async ({ where }: { where: { cacheKey: string } }) => {
    const data = rows[where.cacheKey]
    return data ? { data } : null
  })
const YEAR = new Date().getFullYear()
const key = (year: number) => `projections:season:v1:${year}`

beforeEach(() => {
  vi.clearAllMocks()
  clearMultiADPCache()
  h.findMany.mockResolvedValue([])
  h.createMany.mockImplementation(async ({ data }: { data: unknown[] }) => ({ count: data.length }))
  h.ffc.mockResolvedValue({})
  h.getSeasonBoard.mockResolvedValue(null)
  saved({ [key(YEAR)]: board(String(YEAR), FULL) })
})

describe('the board', () => {
  it('ranks players on a team, and leaves out the retired, defenders and the unpriced', () => {
    const out = toNflMarketBoard(board('2026', FULL))!
    const names = out.players.map((p) => p.name)
    expect(names).toContain('Jeremiyah Love')
    expect(names).not.toContain('Colton Dowell')
    expect(names).not.toContain('Rookie Edge')
    expect(names).not.toContain('Nobody Home')
    // A priced defender still proves which draft class the board knows.
    expect(out.listedNames).toContain('Rookie Edge')
    expect(out.listedNames).not.toContain('Nobody Home')
  })

  it('refuses a board with almost nobody priced', () => {
    expect(toNflMarketBoard(board('2027', [LOVE, TRADED]))).toBeNull()
    expect(toNflMarketBoard(null)).toBeNull()
  })

  it('reads the saved row and never the provider unless asked to refresh', async () => {
    expect((await loadNflMarketBoard())!.season).toBe(YEAR)
    expect(h.getSeasonBoard).not.toHaveBeenCalled()
  })

  it('uses last season until the new one has a market', async () => {
    saved({ [key(2027)]: board('2027', [LOVE]), [key(2026)]: board('2026', FULL) })
    expect((await loadNflMarketBoard({ now: new Date('2027-01-05T12:00:00Z') }))!.season).toBe(2026)
  })

  it('on refresh asks the provider first, and falls back to the saved row when it does not answer', async () => {
    h.getSeasonBoard.mockResolvedValueOnce(board(String(YEAR), FULL))
    expect(await loadNflMarketBoard({ refresh: true })).not.toBeNull()
    expect(h.findUnique).not.toHaveBeenCalled()
    expect((await loadNflMarketBoard({ refresh: true }))!.season).toBe(YEAR)
    expect(h.findUnique).toHaveBeenCalled()
  })
})

describe('the importer', () => {
  type Row = { source: string; format: string; scoring: string; playerName: string; playerId: string; adp: number }
  const rowsOf = (call: number) => (h.createMany.mock.calls[call]![0] as { data: Row[] }).data

  it('writes the 2026 rookie from the live board, and no row claims a platform that did not answer', async () => {
    const out = await runAdpImporter({ sports: ['NFL'] })
    const rows = rowsOf(0)
    expect(new Set(rows.map((r) => r.source))).toEqual(new Set(['sleeper']))
    expect(rows.filter((r) => r.playerName === 'Jeremiyah Love').map((r) => [r.format, r.scoring, r.adp])).toEqual([
      ['redraft', 'standard', 21.4],
      ['redraft', 'ppr', 27.7],
      ['dynasty', 'standard', 12],
      ['dynasty', 'superflex', 15],
    ])
    expect(rows.some((r) => r.playerName === 'Colton Dowell')).toBe(false)
    expect(out.nflMarketBoard).toMatchObject({ season: YEAR, players: 152 })
    expect(h.getSeasonBoard).not.toHaveBeenCalled()
  })

  it('only the scheduled run may refresh the board', async () => {
    await runAdpImporter({ sports: ['NFL'], allowProviderFetch: true })
    expect(h.getSeasonBoard).toHaveBeenCalledWith(String(YEAR))
  })

  it('keeps a traded player as one person when FFC still has his old team', async () => {
    h.ffc.mockResolvedValue({ ppr: { meta: null, players: [{ name: 'Traded Man', position: 'WR', team: 'MIA', adp: 50 }] } })
    await runAdpImporter({ sports: ['NFL'] })
    const consensus = rowsOf(1).filter((r) => r.playerName === 'Traded Man' && r.scoring === 'ppr')
    expect(consensus).toHaveLength(1)
    expect(consensus[0]).toMatchObject({ providerCount: 2, providerBreakdown: { sleeper: 40, ffc: 50 } })
  })

  it('reports a missing board instead of falling back to a file', async () => {
    saved({})
    const out = await runAdpImporter({ sports: ['NFL'] })
    expect(out.nflMarketBoard).toBeNull()
    expect(h.createMany).not.toHaveBeenCalled()
  })

  it('says nothing about the NFL board when the NFL did not run', async () => {
    expect((await runAdpImporter({ sports: ['NCAAB'] })).nflMarketBoard).toBeUndefined()
  })

  it('still trusts real mock drafts most', () => {
    expect(sourceWeight('ffc')).toBeGreaterThan(sourceWeight('sleeper'))
  })
})

describe('the name lookup every surface shares', () => {
  it('answers from the board once loaded, with no injury and no invented agreement', async () => {
    expect(findMultiADP('Jeremiyah Love')).toBeNull()
    await primeMultiPlatformADP()
    expect(findMultiADP('Jeremiyah Love')).toMatchObject({
      rank: 1, team: 'ARI', consensus: 27.7, platformCount: 1, adpSpread: null,
      dynasty: { sleeper: 12 }, health: { status: null, injury: null },
    })
    expect(getConsensusADP('Jeremiyah Love')).toMatchObject({ consensusADP: 27.7, injury: null, aav: null })
  })

  it('loads once for callers that arrive together, and again only after an hour', async () => {
    await Promise.all([primeMultiPlatformADP(), primeMultiPlatformADP(), primeMultiPlatformADP()])
    await primeMultiPlatformADP()
    expect(h.findUnique).toHaveBeenCalledTimes(1)
  })

  it('a failed read leaves players unranked and does not throw', async () => {
    h.findUnique.mockRejectedValue(new Error('db down'))
    await expect(primeMultiPlatformADP()).resolves.toBeUndefined()
    expect(findMultiADP('Jeremiyah Love')).toBeNull()
  })
})
