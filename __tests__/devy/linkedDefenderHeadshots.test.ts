/**
 * College defenders' ESPN photos (`refreshLinkedCollegeDefenderHeadshots`). The face must come from the
 * CFBD id on the identity that holds the row's own Rolling Insights id, and the pass must move on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  sportsDataCache: { findUnique: vi.fn(), upsert: vi.fn() },
  playerIdentityMap: { findMany: vi.fn() },
  sportsPlayer: { findMany: vi.fn(), update: vi.fn() },
  playerProviderIdentity: { findFirst: vi.fn() },
}))
const isServedImage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/player-assets/servedImage', () => ({ isServedImage }))
vi.mock('@/lib/player-assets/canonicalHeadshotWrite', () => ({ writeCanonicalHeadshot: vi.fn() }))
vi.mock('@/lib/player-assets/apiSportsPlaceholder', () => ({ isPlaceholderHeadshot: vi.fn() }))

import { refreshLinkedCollegeDefenderHeadshots } from '@/lib/devy/devyHeadshotRefresh'

const ESPN = (id: string) => `https://a.espncdn.com/i/headshots/college-football/players/full/${id}.png`
const link = (n: number) => ({ id: `id-${n}`, cfbdId: `500000${n}`, rollingInsightsId: `${n}00` })
const row = (n: number) => ({ id: `row-${n}`, externalId: `${n}00`, imageUrl: null })
const soon = () => ({ deadlineAt: Date.now() + 60_000 })
const savedCursor = () => db.sportsDataCache.upsert.mock.calls.at(-1)![0].update.data.after

beforeEach(() => {
  vi.clearAllMocks()
  db.sportsDataCache.findUnique.mockResolvedValue(null)
  db.sportsPlayer.update.mockResolvedValue({})
  db.playerProviderIdentity.findFirst.mockResolvedValue(null)
  isServedImage.mockResolvedValue(true)
})

describe('refreshLinkedCollegeDefenderHeadshots', () => {
  it("writes each row the photo of ITS identity's athlete, never one built from the Rolling Insights id", async () => {
    db.playerIdentityMap.findMany.mockResolvedValue([link(1), link(2)])
    db.sportsPlayer.findMany.mockResolvedValue([row(2), row(1)]) // the database promises no order
    const result = await refreshLinkedCollegeDefenderHeadshots(soon())

    const written = new Map(db.sportsPlayer.update.mock.calls.map(([a]) => [a.where.id, a.data.imageUrl]))
    expect(written).toEqual(new Map([['row-1', ESPN('5000001')], ['row-2', ESPN('5000002')]]))
    expect(result).toMatchObject({ checked: 2, written: 2, missing: 0 })
    expect(db.sportsPlayer.findMany.mock.calls[0][0].where).toMatchObject({ sport: 'NCAAF', source: 'rolling_insights' })
  })

  it('stores nothing when ESPN has no photo', async () => {
    db.playerIdentityMap.findMany.mockResolvedValue([link(1)])
    db.sportsPlayer.findMany.mockResolvedValue([row(1)])
    isServedImage.mockResolvedValue(false)
    expect(await refreshLinkedCollegeDefenderHeadshots(soon())).toMatchObject({ written: 0, missing: 1 })
    expect(db.sportsPlayer.update).not.toHaveBeenCalled()
  })

  it('does not ask ESPN about a player who already has a photo', async () => {
    db.playerIdentityMap.findMany.mockResolvedValue([link(1)])
    db.sportsPlayer.findMany.mockResolvedValue([])
    await refreshLinkedCollegeDefenderHeadshots(soon())
    expect(isServedImage).not.toHaveBeenCalled()
  })

  it('resumes after the last player of a full page, and starts over at the end of the list', async () => {
    db.playerIdentityMap.findMany.mockResolvedValue([link(1), link(2)])
    db.sportsPlayer.findMany.mockResolvedValue([])
    await refreshLinkedCollegeDefenderHeadshots({ ...soon(), limit: 2 })
    expect(savedCursor()).toBe('id-2')

    db.sportsDataCache.findUnique.mockResolvedValue({ data: { after: 'id-2' } })
    db.playerIdentityMap.findMany.mockResolvedValue([link(3)])
    await refreshLinkedCollegeDefenderHeadshots({ ...soon(), limit: 2 })
    expect(db.playerIdentityMap.findMany.mock.calls.at(-1)![0].where.id).toEqual({ gt: 'id-2' })
    expect(savedCursor()).toBeNull()
  })

  it('out of time, it keeps its place instead of skipping the players it never reached', async () => {
    db.sportsDataCache.findUnique.mockResolvedValue({ data: { after: 'id-0' } })
    db.playerIdentityMap.findMany.mockResolvedValue([link(1), link(2)])
    db.sportsPlayer.findMany.mockResolvedValue([row(1), row(2)])
    const result = await refreshLinkedCollegeDefenderHeadshots({ deadlineAt: Date.now() - 1 })
    expect(result).toMatchObject({ checked: 0, deferred: true })
    expect(savedCursor()).toBe('id-0')
  })
})
