/**
 * The SUPPLEMENTAL draft, owner's decisions 2026-11-30: an extra draft a commissioner can open at any time,
 * from players nobody holds — rookies and prospects by default — run in the dispersal draft's engine and
 * room (worst record first, a pick clock, each pick added to the roster at once, a full roster naming a drop).
 * Before: "supplemental draft" existed only as a registry name, and the tile with that label opened the
 * dispersal draft.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  pool: vi.fn(),
  db: {
    league: { findUnique: vi.fn() },
    redraftSeason: { findFirst: vi.fn() },
    redraftRoster: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    redraftRosterPlayer: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    roster: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: m.db }))
vi.mock('@/lib/draft-room/getResolvedDraftPoolForLeague', () => ({ getResolvedDraftPoolForLeague: m.pool }))
vi.mock('@/lib/league-trade-engine/nativeFuturePicks', () => ({ loadNativeFuturePicks: vi.fn(), transferNativeFuturePick: vi.fn() }))
vi.mock('@/lib/league/faabMirror', () => ({ copyRedraftFaabToGeneric: vi.fn() }))

import { buildSupplementalPool } from '@/lib/dispersal-draft/supplementalPool'
import { applyNativeDispersal, settleNativeClaimAtPick } from '@/lib/dispersal-draft/nativeDispersal'
import type { DispersalAsset } from '@/lib/dispersal-draft/types'

const db = m.db as never
const fa = (id: string): DispersalAsset => ({ id: `a-${id}`, assetType: 'player', sourceRosterId: '', freeAgent: true, playerId: id, playerName: `Rook ${id}`, playerPosition: 'WR', playerTeam: 'DAL', isAvailable: true })

beforeEach(() => {
  vi.clearAllMocks()
  m.db.redraftSeason.findFirst.mockResolvedValue({ id: 's27' })
  m.db.redraftRoster.findMany.mockResolvedValue([{ id: 'rr-aces', ownerId: 'u-aces' }])
  m.db.roster.findMany.mockResolvedValue([{ id: 'aces', platformUserId: 'u-aces' }])
  m.db.redraftRoster.findUnique.mockResolvedValue({ seasonId: 's27' })
  m.db.league.findUnique.mockResolvedValue({ sport: 'NFL', settings: {}, rosterSize: 20, platform: 'allfantasy', irSlots: 0 })
  m.db.roster.findUnique.mockResolvedValue({ playerData: { players: ['x1'] } })
  m.db.redraftRosterPlayer.findFirst.mockResolvedValue(null)
  m.db.redraftRosterPlayer.updateMany.mockResolvedValue({ count: 1 })
})

describe('the pool', () => {
  it('asks the league board for rookies only, nobody rostered, and keeps the board order', async () => {
    m.pool.mockResolvedValue({ entries: [
      { playerId: 'r1', name: 'One', position: 'WR', team: 'DAL' },
      { playerId: 'r2', name: 'Two', position: 'RB', team: null },
      { playerId: 'r1', name: 'One again', position: 'WR', team: 'DAL' },
      { playerId: null, name: 'No id', position: 'TE', team: null },
    ] })
    const assets = await buildSupplementalPool('L')
    expect(m.pool).toHaveBeenCalledWith('L', expect.objectContaining({ modeOverride: { draftModeLabel: 'supplemental', playerPool: 'rookies_only' } }))
    expect(assets.map((a) => [a.playerId, a.freeAgent, a.sourceRosterId])).toEqual([['r1', true, ''], ['r2', true, '']])
  })

  it('the commissioner can narrow it by position', async () => {
    m.pool.mockResolvedValue({ entries: [{ playerId: 'r1', name: 'One', position: 'WR', team: null }, { playerId: 'r2', name: 'Two', position: 'RB', team: null }] })
    expect((await buildSupplementalPool('L', { positions: ['rb'] })).map((a) => a.playerId)).toEqual(['r2'])
  })
})

describe('a pick adds the free agent to the team at once', () => {
  it('creates the roster row on the bench, marked as a supplemental pick', async () => {
    const out = await settleNativeClaimAtPick(db, { leagueId: 'L', asset: fa('r1'), claimerRosterId: 'aces' })
    expect(out).toEqual({ settled: true, droppedPlayerId: null })
    expect(m.db.redraftRosterPlayer.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      rosterId: 'rr-aces', playerId: 'r1', playerName: 'Rook r1', position: 'WR', sport: 'NFL', slotType: 'BENCH', acquisitionType: 'supplemental_draft',
    }) })
    expect(m.db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })

  it('a player added off waivers since the board was built is refused, and nobody is dropped for him', async () => {
    m.db.redraftRosterPlayer.findFirst.mockResolvedValue({ id: 'held' })
    m.db.roster.findUnique.mockResolvedValue({ playerData: { players: Array.from({ length: 20 }, (_, i) => `x${i}`) } })
    await expect(settleNativeClaimAtPick(db, { leagueId: 'L', asset: fa('r1'), claimerRosterId: 'aces', dropPlayerId: 'x1' })).rejects.toMatchObject({ code: 'PLAYER_GONE' })
    expect(m.db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
    expect(m.db.redraftRosterPlayer.create).not.toHaveBeenCalled()
  })

  it('a full roster names its drop, as in a dispersal draft', async () => {
    m.db.roster.findUnique.mockResolvedValue({ playerData: { players: Array.from({ length: 20 }, (_, i) => `x${i}`) } })
    m.db.redraftRosterPlayer.findMany.mockResolvedValue([])
    await expect(settleNativeClaimAtPick(db, { leagueId: 'L', asset: fa('r1'), claimerRosterId: 'aces' })).rejects.toMatchObject({ code: 'DROP_REQUIRED' })
  })
})

describe('completion', () => {
  it('unpicked free agents stay free agents: nothing is dropped or moved', async () => {
    const result = await applyNativeDispersal(db, { leagueId: 'L', assets: [fa('r1'), fa('r2')] })
    expect(result).toEqual({ playersMoved: 0, playersDropped: 0, picksMoved: 0, missing: [] })
    expect(m.db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })
})

describe('POST /api/leagues/[leagueId]/supplemental-draft', () => {
  async function loadRoute(opts: { native?: boolean } = {}) {
    vi.resetModules()
    const create = vi.fn(async () => ({ id: 'D' }))
    vi.doMock('@/lib/subscription/requireEntitlement', () => ({ requireEntitlement: vi.fn(async () => 'commish') }))
    vi.doMock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: vi.fn(async () => true) }))
    vi.doMock('@/lib/dispersal-draft/dynastyEligibility', () => ({ isDispersalDraftDynastyEligible: () => true }))
    vi.doMock('@/lib/dispersal-draft/nativeDispersal', () => ({ isNativeDispersalLeague: vi.fn(async () => opts.native !== false) }))
    vi.doMock('@/lib/dispersal-draft/supplementalPool', () => ({ buildSupplementalPool: vi.fn(async () => [fa('r1'), fa('r2')]) }))
    vi.doMock('@/lib/dispersal-draft/DispersalDraftEngine', () => ({
      DispersalDraftEngine: { getActiveDraftForLeague: vi.fn(async () => null), createDraft: create },
    }))
    vi.doMock('@/lib/prisma', () => ({
      prisma: {
        league: { findUnique: vi.fn(async () => ({ id: 'L', isDynasty: true, leagueVariant: null, leagueType: 'dynasty', settings: {} })) },
        roster: { findMany: vi.fn(async () => [{ id: 'a', platformUserId: 'u-a' }, { id: 'b', platformUserId: 'u-b' }, { id: 'o', platformUserId: 'orphan-o' }]) },
      },
    }))
    const { POST } = await import('@/app/api/leagues/[leagueId]/supplemental-draft/route')
    const post = (body: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId: 'L' }) })
    return { post, create }
  }

  it('creates a supplemental draft: worst record first, the chosen rounds, every managed team, the free-agent pool', async () => {
    const { post, create } = await loadRoute()
    expect((await post({ rounds: 3 })).status).toBe(200)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      scenario: 'supplemental', orderMode: 'worst_first', rounds: 3, participantRosterIds: ['a', 'b'], sourceRosterIds: [],
      assets: [expect.objectContaining({ playerId: 'r1' }), expect.objectContaining({ playerId: 'r2' })],
    }), 'commish')
  })

  it('refuses rounds outside 1-10, and an imported league', async () => {
    expect((await (await loadRoute()).post({ rounds: 11 })).status).toBe(400)
    const imported = await loadRoute({ native: false })
    expect((await imported.post({ rounds: 2 })).status).toBe(400)
    expect(imported.create).not.toHaveBeenCalled()
  })
})
