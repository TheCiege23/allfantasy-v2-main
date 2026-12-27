/**
 * The two sides of a Devy or C2C startup auction (lib/live-draft-engine/auction/auctionSeatSides*.ts), without a
 * database. The engine, the clock job and the finish-now runner against a real one:
 * __tests__/draft-defaults/startup-auction-seats-db.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  devyPlayer: { findMany: vi.fn() },
  sportsPlayer: { findMany: vi.fn() },
  devyRights: { count: vi.fn(), findMany: vi.fn() },
  league: { findUnique: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/draft/computedDraftRounds', () => ({ loadStartupDraftSeats: vi.fn(async () => ({ pro: 22, college: 6 })) }))

import {
  auctionMarketOrder,
  auctionNominationRefusal,
  auctionPlayersToOffer,
  auctionSeatSidesView,
  auctionSideLimits,
  auctionSideRefusal,
  auctionSideRoom,
  auctionSidesToNominate,
  auctionSlotsBySide,
  type AuctionBoard,
  type AuctionSeatSides,
} from '@/lib/live-draft-engine/auction/auctionSeatSides'
import { loadAuctionSeatSides, withAuctionSides } from '@/lib/live-draft-engine/auction/auctionSeatSidesData'

const sides = (pro: number, college: number, sport = 'NFL'): AuctionSeatSides => ({ sport, limits: { pro, college }, collegeAsset: 'devy_pick' })
const wins = (rosterId: string, pro: number, college: number) => [
  ...Array.from({ length: pro }, (_, i) => ({ rosterId, playerName: `Pro ${i}`, assetType: 'player' })),
  ...Array.from({ length: college }, (_, i) => ({ rosterId, playerName: `College ${i}`, assetType: 'devy_pick' })),
]
const board = (rounds: number, picks: AuctionBoard['picks'], keeperSpots = {}): AuctionBoard => ({ rounds, picks, keeperSpots })

describe('how many of each side a team may win', () => {
  it('a merged auction takes the two counts of the saved roster', () => {
    expect(auctionSideLimits(28, 6, { pro: 22, college: 6 })).toEqual({ pro: 22, college: 6 })
  })
  it('a pro auction has no college seats, and a college one no pro spots', () => {
    expect(auctionSideLimits(22, 0, null)).toEqual({ pro: 22, college: 0 })
    expect(auctionSideLimits(6, 6, null)).toEqual({ pro: 0, college: 6 })
  })
  it('always leaves a team enough room to fill every round, so the auction can end', () => {
    // A shorter draft than the roster, then a longer one (taxi spots drafted at the start hold pros).
    expect(auctionSideLimits(20, 6, { pro: 22, college: 6 })).toEqual({ pro: 20, college: 6 })
    expect(auctionSideLimits(33, 6, { pro: 22, college: 6 })).toEqual({ pro: 27, college: 6 })
    for (const rounds of [5, 12, 28, 40]) {
      const { pro, college } = auctionSideLimits(rounds, 3, { pro: 22, college: 6 })
      expect(pro + college).toBeGreaterThanOrEqual(rounds)
    }
  })
  it('counts wins on each side, keepers as pros, and never more than the spots left in all', () => {
    expect(auctionSideRoom(sides(22, 6), board(28, wins('A', 22, 0)), 'A')).toEqual({ pro: 0, college: 6, total: 6 })
    expect(auctionSideRoom(sides(22, 6), board(28, wins('A', 20, 1), { A: 2 }), 'A')).toEqual({ pro: 0, college: 5, total: 5 })
    expect(auctionSideRoom(sides(20, 6), board(20, wins('A', 18, 0)), 'A')).toEqual({ pro: 2, college: 2, total: 2 })
  })
})

describe('who may be put up', () => {
  const s = sides(2, 1)
  const ids = ['A', 'B']
  it('🛑 a team is refused the side it has filled and told which one to name', () => {
    const proFull = board(3, wins('A', 2, 0))
    expect(auctionSideRefusal(s, 'pro', auctionSideRoom(s, proFull, 'A').pro)).toBe('Your pro spots are full.')
    expect(auctionNominationRefusal(s, proFull, ids, 'A', 'pro')).toBe('Your pro spots are full. Nominate a college player.')
    expect(auctionNominationRefusal(s, proFull, ids, 'A', 'college')).toBeNull()
    expect(auctionNominationRefusal(s, board(3, wins('A', 0, 1)), ids, 'A', 'college')).toBe('Your college seats are full. Nominate a pro player.')
    expect(auctionSidesToNominate(s, proFull, ids, 'A')).toEqual(['college'])
  })
  it('a team that is done may only name a player somebody else still has a seat for', () => {
    const done = board(3, [...wins('A', 2, 1), ...wins('B', 2, 0)])
    expect(auctionNominationRefusal(s, done, ids, 'A', 'college')).toBeNull()
    expect(auctionNominationRefusal(s, done, ids, 'A', 'pro')).toBe('Every pro spot is full. Nominate a college player.')
    expect(auctionSidesToNominate(s, done, ids, 'A')).toEqual(['college'])
  })
  it('a side the auction does not sell is refused whoever asks', () => {
    expect(auctionNominationRefusal(sides(3, 0), board(3, []), ids, 'A', 'college')).toBe('This auction is for pro players only.')
    expect(auctionNominationRefusal(sides(0, 3), board(3, []), ids, 'A', 'pro')).toBe('This auction is for college players only.')
  })
  it('an absent manager fills pro spots first, and offers the other side when that one has nobody left', () => {
    const order = auctionSidesToNominate(s, board(3, []), ids, 'A')
    expect(order).toEqual(['pro', 'college'])
    const college = [{ assetType: 'devy_pick', n: 1 }]
    expect(auctionPlayersToOffer(order, [...college, { assetType: 'player', n: 2 }])).toEqual([{ assetType: 'player', n: 2 }])
    expect(auctionPlayersToOffer(order, college)).toEqual(college)
  })
  it('the price order is the pros the room still needs, then the college players, then the rest', () => {
    const pool = [1, 2, 3, 4].map((n) => ({ assetType: 'player', n })).concat([{ assetType: 'devy_pick', n: 9 }])
    expect(auctionMarketOrder(s, board(3, wins('A', 1, 0)), ids, pool).map((p) => p.n)).toEqual([1, 2, 3, 9, 4])
  })
  it('splits the roster seats: a devy seat takes any position, a campus seat its own', () => {
    const slots = auctionSlotsBySide([
      { slotName: 'QB', starterCount: 1, allowedPositions: ['QB'] },
      { slotName: 'DEVY', devyCount: 2, allowedPositions: [] },
      { slotName: 'C2C_QB', starterCount: 1, allowedPositions: ['QB'] },
    ] as never)
    expect(slots.pro.map((x) => x.allowedPositions)).toEqual([['QB']])
    expect(slots.college.map((x) => [x.allowedPositions, x.count])).toEqual([[['*'], 2], [['QB'], 1]])
  })
})

describe('what the draft room is told', () => {
  const s = sides(2, 1)
  const ids = ['A', 'B']
  it('🛑 both counts for every team, and the side each fills next', () => {
    const view = auctionSeatSidesView(s, board(3, [...wins('A', 2, 0), ...wins('B', 2, 1)]), ids, 'A', null)!
    expect(view.teams).toEqual({ A: { pro: 0, college: 1, next: 'college' }, B: { pro: 0, college: 0, next: null } })
    expect(view.lot).toBeNull()
  })
  it('🛑 blocks a nomination exactly when the engine refuses it, on every board', () => {
    let blocked = 0
    for (const aPro of [0, 1, 2]) for (const aCollege of [0, 1]) for (const bPro of [0, 1, 2]) for (const bCollege of [0, 1]) {
      const b = board(3, [...wins('A', aPro, aCollege), ...wins('B', bPro, bCollege)])
      const view = auctionSeatSidesView(s, b, ids, 'A', null)!
      for (const side of ['pro', 'college'] as const) {
        const refused = auctionNominationRefusal(s, b, ids, 'A', side)
        expect([aPro, aCollege, bPro, bCollege, side, view.nominate[side] !== null]).toEqual([aPro, aCollege, bPro, bCollege, side, refused !== null])
        expect(view.teams.A[side]).toBe(auctionSideRoom(s, b, 'A')[side])
        if (refused) blocked += 1
      }
    }
    expect(blocked).toBeGreaterThan(0)
  })
  it('names the side on the block, and does not guess one for a lot saved without it', () => {
    const b = board(3, [])
    expect(auctionSeatSidesView(s, b, ids, 'A', { assetType: 'c2c_college' })!.lot).toBe('college')
    expect(auctionSeatSidesView(s, b, ids, 'A', { assetType: 'player' })!.lot).toBe('pro')
    expect(auctionSeatSidesView(s, b, ids, 'A', {})!.lot).toBeNull()
  })
  it('control: an auction with one side, or none, is told nothing', () => {
    for (const one of [null, sides(3, 0), sides(0, 3)]) expect(auctionSeatSidesView(one, board(3, []), ids, 'A', null)).toBeNull()
  })
})

describe('which side a player is on', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.devyPlayer.findMany.mockResolvedValue([])
    db.sportsPlayer.findMany.mockResolvedValue([])
  })
  const player = (playerName: string, playerId: string | null, position = 'QB') => ({ playerName, playerId, position, team: null, byeWeek: null })
  const row = (id: string, name: string, position = 'QB') => ({ id, name, normalizedName: name.toLowerCase(), position })

  it('🛑 football: his college id or his name alone files him as a college player, under his college id', async () => {
    db.devyPlayer.findMany.mockResolvedValue([row('devy-1', 'Cam Prospect'), row('devy-2', 'Dan Prospect')])
    const out = await withAuctionSides(sides(22, 6), [player('Cam Prospect', 'devy-1'), player('dan prospect', null), player('Al Veteran', '4034')])
    expect(out.map((p) => [p.playerId, p.assetType])).toEqual([['devy-1', 'devy_pick'], ['devy-2', 'devy_pick'], ['4034', 'player']])
  })
  it("football: a pro who shares a college player's name stays a pro", async () => {
    db.devyPlayer.findMany.mockResolvedValue([row('devy-1', 'Josh Allen')])
    db.sportsPlayer.findMany.mockResolvedValue([{ id: 'p1', externalId: 'x', sleeperId: '4984', name: 'Josh Allen' }])
    const out = await withAuctionSides(sides(22, 6), [player('Josh Allen', '4984'), player('Josh Allen', null)])
    expect(out.map((p) => p.assetType)).toEqual(['player', 'player'])
  })
  it("🛑 football: a stranger's number never makes a college player a pro", async () => {
    db.devyPlayer.findMany.mockResolvedValue([row('devy-1', 'Cam Prospect')])
    // Two providers number their players, so 9228 is one man to Sleeper and another to Rolling Insights.
    for (const stranger of [
      { id: 'p1', source: 'rolling_insights', externalId: '9228', sleeperId: null, name: 'Mike Tackle' },
      { id: 'p2', source: 'sleeper', externalId: 'sleeper:9228', sleeperId: '9228', name: 'Bryce Quarterback' },
    ]) {
      db.sportsPlayer.findMany.mockResolvedValue([stranger])
      const [out] = await withAuctionSides(sides(22, 6), [player('Cam Prospect', '9228')])
      expect([stranger.source, out!.playerId, out!.assetType]).toEqual([stranger.source, 'devy-1', 'devy_pick'])
    }
    // Nor is a provider's bare number asked for: only our own row id and Sleeper's.
    expect(JSON.stringify(db.sportsPlayer.findMany.mock.calls)).not.toContain('"externalId":{"in":["9228"]}')
  })
  it('football: his Sleeper id finds a pro our table spells with a Jr.', async () => {
    db.devyPlayer.findMany.mockResolvedValue([row('devy-1', 'Marvin Harrison', 'WR')])
    db.sportsPlayer.findMany.mockResolvedValue([{ id: 'p1', source: 'sleeper', externalId: 'sleeper:11628', sleeperId: '11628', name: 'Marvin Harrison Jr.' }])
    const [out] = await withAuctionSides(sides(22, 6), [player('Marvin Harrison', '11628', 'WR')])
    expect([out!.playerId, out!.assetType]).toEqual(['11628', 'player'])
  })
  it('basketball: his id decides, even when the college table no longer lists him', async () => {
    db.devyPlayer.findMany.mockResolvedValue([row('espn:ncaab:1', 'Guard One', 'G')])
    const out = await withAuctionSides(sides(13, 9, 'NBA'), [player('Guard One', 'espn:ncaab:1', 'G'), player('Gone Guard', 'espn:ncaab:2', 'G'), player('Guard One', '1234', 'PG')])
    expect(out.map((p) => p.assetType)).toEqual(['devy_pick', 'devy_pick', 'player'])
  })
})

describe('which auctions have two sides', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.league.findUnique.mockResolvedValue({ sport: 'NFL' })
  })
  const devyRounds = [23, 24, 25, 26, 27, 28]
  it('🛑 a merged football Devy auction: 22 pro spots and 6 devy seats', async () => {
    expect(await loadAuctionSeatSides('L', { rounds: 28, draftModeLabel: null, devyConfig: { enabled: true, devyRounds } })).toEqual(sides(22, 6))
  })
  it('a merged C2C auction files its college players as campus players', async () => {
    expect((await loadAuctionSeatSides('L', { rounds: 28, draftModeLabel: null, c2cConfig: { enabled: true, collegeRounds: devyRounds } }))?.collegeAsset).toBe('c2c_college')
  })
  it('a redraft, dynasty or rookie auction has none, and reads nothing', async () => {
    for (const session of [
      { rounds: 15, draftModeLabel: null },
      { rounds: 15, draftModeLabel: 'startup_veteran' },
      { rounds: 4, draftModeLabel: 'rookie', devyConfig: { enabled: true, devyRounds: [4] } },
    ]) expect(await loadAuctionSeatSides('L', session)).toBeNull()
    expect(db.league.findUnique).not.toHaveBeenCalled()
  })
})
