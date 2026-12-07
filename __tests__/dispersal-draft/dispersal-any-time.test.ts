/**
 * Dispersal draft, owner's decisions 2026-11-30:
 *  - worst record picks first by default;
 *  - a claimed player joins the new team AT THE PICK (in season he stops scoring for the orphaned team);
 *  - a full roster names a player to drop with the claim; the clock never drops one for it;
 *  - one orphaned team is enough (it needed two);
 *  - a claim that can no longer be applied is refused at the pick, never silently lost at completion;
 *  - "force complete" only completes a draft that started; one not started is cancelled, moving nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  transfer: vi.fn(),
  db: {
    league: { findUnique: vi.fn() },
    redraftSeason: { findFirst: vi.fn(), findMany: vi.fn() },
    redraftRoster: { findMany: vi.fn(), updateMany: vi.fn() },
    redraftRosterPlayer: { findMany: vi.fn(), updateMany: vi.fn() },
    roster: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    dispersalDraft: { updateMany: vi.fn(), findUnique: vi.fn() },
  },
}))
vi.mock('@/lib/prisma', () => ({ prisma: m.db }))
vi.mock('@/lib/league-trade-engine/nativeFuturePicks', () => ({ loadNativeFuturePicks: vi.fn(), transferNativeFuturePick: m.transfer }))
vi.mock('@/lib/league/faabMirror', () => ({ copyRedraftFaabToGeneric: vi.fn() }))

import { applyNativeDispersal, settleNativeClaimAtPick, worstFirstDispersalOrder } from '@/lib/dispersal-draft/nativeDispersal'
import { DispersalDraftEngine } from '@/lib/dispersal-draft/DispersalDraftEngine'
import { DispersalPickError, type DispersalAsset } from '@/lib/dispersal-draft/types'

const db = m.db as never
const ROSTERS = [
  { id: 'orphan', platformUserId: 'orphan-1' },
  { id: 'aces', platformUserId: 'u-aces' },
  { id: 'bees', platformUserId: 'u-bees' },
  { id: 'cats', platformUserId: 'u-cats' },
]
const TEAMS = [
  { id: 'rr-orphan', ownerId: 'orphan-1' },
  { id: 'rr-aces', ownerId: 'u-aces' },
  { id: 'rr-bees', ownerId: 'u-bees' },
  { id: 'rr-cats', ownerId: 'u-cats' },
]
const player = (id: string): DispersalAsset => ({ id: `a-${id}`, assetType: 'player', sourceRosterId: 'orphan', playerId: id, playerName: id, isAvailable: true })
/** `count` players on a lineup with no reserve spots: all of them count against the limit. */
const lineup = (count: number) => ({ players: Array.from({ length: count }, (_, i) => `x${i}`) })

beforeEach(() => {
  vi.clearAllMocks()
  m.db.redraftSeason.findFirst.mockResolvedValue({ id: 's27' })
  m.db.redraftRoster.findMany.mockResolvedValue(TEAMS)
  m.db.roster.findMany.mockResolvedValue(ROSTERS)
  m.db.league.findUnique.mockResolvedValue({ sport: 'NFL', settings: {}, rosterSize: 3, platform: 'allfantasy', irSlots: 0 })
  m.db.roster.findUnique.mockResolvedValue({ playerData: lineup(1) })
  m.db.redraftRosterPlayer.updateMany.mockResolvedValue({ count: 1 })
  m.db.redraftRosterPlayer.findMany.mockResolvedValue([{ playerId: 'mine1', playerName: 'Mine One', position: 'WR' }])
})

describe('a claim joins the new team at the pick', () => {
  it('moves the player row to the claiming team now, on the bench', async () => {
    const out = await settleNativeClaimAtPick(db, { leagueId: 'L', asset: player('p1'), claimerRosterId: 'aces' })
    expect(out).toEqual({ settled: true, droppedPlayerId: null })
    expect(m.db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { rosterId: 'rr-orphan', playerId: 'p1', droppedAt: null },
      data: expect.objectContaining({ rosterId: 'rr-aces', slotType: 'BENCH', acquisitionType: 'dispersal_draft' }),
    }))
  })

  it('a player who left the orphaned team meanwhile is REFUSED at the pick, not lost at completion', async () => {
    m.db.redraftRosterPlayer.updateMany.mockResolvedValue({ count: 0 })
    await expect(settleNativeClaimAtPick(db, { leagueId: 'L', asset: player('p1'), claimerRosterId: 'aces' })).rejects.toMatchObject({ code: 'PLAYER_GONE' })
  })

  it('a pick that cannot move is refused too', async () => {
    m.transfer.mockRejectedValue(new Error('Pick is no longer tradeable'))
    const pick: DispersalAsset = { id: 'a-pk', assetType: 'draft_pick', sourceRosterId: 'orphan', pickId: 'fdp:2027:1:orphan', isAvailable: true }
    await expect(settleNativeClaimAtPick(db, { leagueId: 'L', asset: pick, claimerRosterId: 'aces' })).rejects.toMatchObject({ code: 'PICK_GONE' })
  })

  it('completion does not move a settled claim again (it would read as missing)', async () => {
    const settled = { ...player('p1'), claimedByRosterId: 'aces', settled: true, isAvailable: false }
    const result = await applyNativeDispersal(db, { leagueId: 'L', assets: [settled] })
    expect(result).toEqual({ playersMoved: 0, playersDropped: 0, picksMoved: 0, missing: [] })
    expect(m.db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })

  it('CONTROL: an unclaimed player still goes to free agency at completion', async () => {
    await applyNativeDispersal(db, { leagueId: 'L', assets: [player('p2')] })
    expect(m.db.redraftRosterPlayer.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ playerId: 'p2' }), data: expect.objectContaining({ droppedAt: expect.any(Date) }) }))
  })
})

describe('a full roster names its drop', () => {
  it('without a drop: refused, with the players it may release', async () => {
    m.db.roster.findUnique.mockResolvedValue({ playerData: lineup(3) })
    const err = await settleNativeClaimAtPick(db, { leagueId: 'L', asset: player('p1'), claimerRosterId: 'aces' }).catch((e) => e)
    expect(err).toBeInstanceOf(DispersalPickError)
    expect(err).toMatchObject({ code: 'DROP_REQUIRED', dropOptions: [{ playerId: 'mine1', name: 'Mine One', position: 'WR' }] })
    expect(m.db.redraftRosterPlayer.updateMany).not.toHaveBeenCalled()
  })

  it('with a drop: releases that player, then takes the claim', async () => {
    m.db.roster.findUnique.mockResolvedValue({ playerData: lineup(3) })
    const out = await settleNativeClaimAtPick(db, { leagueId: 'L', asset: player('p1'), claimerRosterId: 'aces', dropPlayerId: 'mine1' })
    expect(out.droppedPlayerId).toBe('mine1')
    const calls = m.db.redraftRosterPlayer.updateMany.mock.calls.map((c) => c[0])
    expect(calls[0]).toMatchObject({ where: { rosterId: 'rr-aces', playerId: 'mine1', droppedAt: null, isLocked: false }, data: { droppedAt: expect.any(Date) } })
    expect(calls[1]).toMatchObject({ where: { playerId: 'p1' }, data: { rosterId: 'rr-aces' } })
  })

  it('a drop that is not theirs (or is locked) is refused', async () => {
    m.db.roster.findUnique.mockResolvedValue({ playerData: lineup(3) })
    m.db.redraftRosterPlayer.updateMany.mockResolvedValueOnce({ count: 0 })
    await expect(settleNativeClaimAtPick(db, { leagueId: 'L', asset: player('p1'), claimerRosterId: 'aces', dropPlayerId: 'nope' })).rejects.toMatchObject({ code: 'INVALID_DROP' })
  })
})

describe('worst record picks first', () => {
  const standings = (rows: Array<[string, number, number, number]>) =>
    rows.map(([ownerId, wins, losses, pointsFor]) => ({ ownerId, wins, losses, ties: 0, pointsFor }))

  it('fewest wins first, then fewest points', async () => {
    m.db.redraftSeason.findMany.mockResolvedValue([{ id: 's27' }])
    m.db.redraftRoster.findMany.mockResolvedValue(standings([['u-aces', 9, 2, 1300], ['u-bees', 3, 8, 1000], ['u-cats', 3, 8, 900]]))
    const order = await worstFirstDispersalOrder(db, 'L', ['aces', 'bees', 'cats'], (r) => r)
    expect(order).toEqual(['cats', 'bees', 'aces'])
  })

  it('a season with no games yet falls back to the last one that has them', async () => {
    m.db.redraftSeason.findMany.mockResolvedValue([{ id: 's28' }, { id: 's27' }])
    m.db.redraftRoster.findMany.mockImplementation(async ({ where }: { where: { seasonId: string } }) =>
      where.seasonId === 's28' ? standings([['u-aces', 0, 0, 0], ['u-bees', 0, 0, 0]]) : standings([['u-aces', 2, 9, 800], ['u-bees', 10, 1, 1400]]),
    )
    expect(await worstFirstDispersalOrder(db, 'L', ['aces', 'bees'], (r) => r)).toEqual(['aces', 'bees'])
  })

  it('no season at all: null, and the caller shuffles', async () => {
    m.db.redraftSeason.findMany.mockResolvedValue([])
    expect(await worstFirstDispersalOrder(db, 'L', ['aces', 'bees'])).toBeNull()
  })
})

describe('force complete and cancel', () => {
  it('a draft not started cannot be force-completed (it would drop every orphan player)', async () => {
    m.db.dispersalDraft.updateMany.mockResolvedValue({ count: 0 })
    m.db.dispersalDraft.findUnique.mockResolvedValue({ status: 'configuring' })
    const out = await DispersalDraftEngine.forceComplete('D', 'L')
    expect(out).toEqual({ ok: false, error: expect.stringMatching(/^Only a draft that has started/) })
    expect(m.db.dispersalDraft.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'D', leagueId: 'L', status: 'in_progress' } }))
  })

  it('cancel only touches a draft that has not started', async () => {
    m.db.dispersalDraft.updateMany.mockResolvedValue({ count: 1 })
    expect(await DispersalDraftEngine.cancelDraft('D', 'L')).toEqual({ ok: true })
    expect(m.db.dispersalDraft.updateMany).toHaveBeenCalledWith({
      where: { id: 'D', leagueId: 'L', status: { in: ['pending', 'configuring'] } },
      data: { status: 'cancelled' },
    })
  })
})

describe('creating a dispersal draft', () => {
  it('uses only the selected replacement seats and defaults to a snake draft', async () => {
    vi.resetModules()
    const create = vi.fn(async () => ({ id: 'D' }))
    vi.doMock('@/lib/subscription/requireEntitlement', () => ({ requireEntitlement: vi.fn(async () => 'commish') }))
    vi.doMock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: vi.fn(async () => true) }))
    vi.doMock('@/lib/dispersal-draft/dynastyEligibility', () => ({ isDispersalDraftDynastyEligible: () => true }))
    vi.doMock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({
      getOrphanRosterIdsForLeague: vi.fn(async () => ['orphan', 'other-orphan']),
      isOrphanPlatformUserId: (id: string) => id.startsWith('orphan-'),
    }))
    vi.doMock('@/lib/dispersal-draft/DispersalDraftEngine', () => ({
      DispersalDraftEngine: { getActiveDraftForLeague: vi.fn(async () => null), createDraft: create },
    }))
    vi.doMock('@/lib/prisma', () => ({
      prisma: {
        league: { findUnique: vi.fn(async () => ({ id: 'L', isDynasty: true, leagueVariant: null, leagueType: 'dynasty', settings: {} })) },
        roster: { findMany: vi.fn(async () => [...ROSTERS, { id: 'other-orphan', platformUserId: 'orphan-2' }]) },
      },
    }))
    const { POST } = await import('@/app/api/leagues/[leagueId]/dispersal-draft/handler')
    const post = (body: unknown) => POST(new Request('http://x/api/leagues/L/dispersal-draft', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId: 'L' }) })
    expect((await post({ sourceRosterIds: ['orphan'] })).status).toBe(400)
    expect((await post({ participantRosterIds: ['aces', 'bees'] })).status).toBe(400)
    expect((await post({})).status).toBeLessThan(300)
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      sourceRosterIds: ['orphan', 'other-orphan'],
      participantRosterIds: ['orphan', 'other-orphan'],
      orderMode: 'worst_first',
      draftType: 'snake',
    }), 'commish')
  })
})
