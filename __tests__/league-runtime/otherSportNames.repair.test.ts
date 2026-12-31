/**
 * A season roster row named after another sport's player with the same Sleeper id.
 *
 * 🛑 Sleeper numbers each sport from one, and NBA imports before 2026-12-14 were named from the football
 * list. Measured on production 2026-12-30: 4,420 of 4,496 live NBA rows held the football player with that
 * number ("Chris Boswell, K" for Trae Young), and 511 of 2,382 starters were shown on the bench. The rows
 * were "already present", so no sync ever went back to them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rosterFindMany: vi.fn(),
  leagueFindUnique: vi.fn(),
  sportsPlayerFindMany: vi.fn(),
  rrpFindMany: vi.fn(),
  rrpUpdateMany: vi.fn(),
  createMany: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    roster: { findMany: h.rosterFindMany },
    league: { findUnique: h.leagueFindUnique },
    leagueTeam: { findMany: async () => [] },
    sportsPlayer: { findMany: h.sportsPlayerFindMany },
    playerIdentityMap: { findMany: async () => [] },
    redraftRosterPlayer: { findMany: h.rrpFindMany, updateMany: h.rrpUpdateMany },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $executeRaw: async () => 1, redraftRosterPlayer: { findMany: async () => [], createMany: h.createMany } }),
  },
}))
vi.mock('@/lib/league/switching/doubleClaimNotice', () => ({ tellCommissionerOfDoubleClaims: async () => 0 }))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({
  reconcileRosterRedraftLinks: async () => ({ linked: 0, unlinked: 0, alreadyLinked: 0 }),
}))
vi.mock('@/lib/player-data/getNormalizedPlayerData', () => ({ getNormalizedPlayerData: async () => [] }))
vi.mock('@/lib/player-data/serializeUnifiedPlayerForApi', () => ({ serializeUnifiedPlayerForApi: (row: unknown) => row }))
// One club with a bye and the rest without, so the bye written is seen to follow the corrected club.
vi.mock('@/lib/schedule/teamByeWeeks', () => ({
  resolveTeamByeWeeks: async () => new Map([['ATL', 5]]),
  byeForTeam: (byes: Map<string, number>, team: string | null | undefined) => (team ? byes.get(team) ?? null : null),
}))

import { materializeRedraftRosterPlayersForLeague } from '@/lib/league-runtime/materializeRedraftRosterPlayers'
import { isOtherSportsPlayer } from '@/lib/player-identity/otherSportSleeperNames'

type Catalog = { sleeperId: string; name: string; position: string; team: string | null; sport: string; source: string }
const person = (sport: string, sleeperId: string, name: string, position: string, team: string | null): Catalog =>
  ({ sport, sleeperId, name, position, team, source: 'sleeper' })

/** Two sports, the same numbers, different people. */
let catalog: Catalog[]
const YOUNG = { name: 'Trae Young', position: 'PG', team: 'ATL' }
const KESSLER = { name: 'Walker Kessler', position: 'C', team: 'UTA' }

/** As a current sync leaves it: the roster and its own name list are right. */
const playerData = (over: Record<string, unknown> = {}) => ({
  source_provider: 'sleeper', source_team_id: '1',
  players: ['1945', '8000'], starters: ['1945'], reserve: [], taxi: [],
  player_metadata: { 1945: YOUNG, 8000: KESSLER },
  ...over,
})
const roster = (over: Record<string, unknown> = {}) => ({ id: 'r1', platformUserId: 'u1', redraftRosterId: 'rr1', playerData: playerData(over) })
const held = (playerId: string, playerName: string, acquisitionType = 'imported') => ({ playerId, playerName, acquisitionType })

const run = () => materializeRedraftRosterPlayersForLeague('L1')
/** Every write to a row except the id-as-name repair, which carries `playerName: playerId`. */
const corrections = () => h.rrpUpdateMany.mock.calls.map(([c]) => c).filter((c) => c.where.playerName !== c.where.playerId)
const otherSportQueries = () => h.sportsPlayerFindMany.mock.calls.map(([q]) => q.where).filter((w) => typeof w.sport === 'object')

beforeEach(() => {
  vi.resetAllMocks()
  catalog = [
    person('NBA', '1945', 'Trae Young', 'PG', 'ATL'),
    person('NFL', '1945', 'Chris Boswell', 'K', 'PIT'),
    person('NBA', '8000', 'Walker Kessler', 'C', 'UTA'),
    person('NFL', '8000', 'Bailey Zappe', 'QB', 'NE'),
  ]
  h.leagueFindUnique.mockResolvedValue({ sport: 'NBA', platform: 'sleeper', season: 2026, settings: {} })
  h.rosterFindMany.mockResolvedValue([roster()])
  h.rrpFindMany.mockResolvedValue([held('1945', 'Chris Boswell'), held('8000', 'Bailey Zappe')])
  h.rrpUpdateMany.mockImplementation(async ({ where }) => ({ count: where.playerName === where.playerId ? 0 : 1 }))
  h.createMany.mockImplementation(async ({ data }) => ({ count: data.length }))
  h.sportsPlayerFindMany.mockImplementation(async ({ where }) => {
    const ids: string[] = where.sleeperId?.in ?? where.OR[0].sleeperId.in
    return catalog.filter((p) =>
      ids.includes(p.sleeperId) &&
      (where.source === undefined || p.source === where.source) &&
      (typeof where.sport === 'object' ? p.sport !== where.sport.not : p.sport === where.sport))
  })
})

describe("🛑 a row holding another sport's player is corrected", () => {
  it('name, position, club, bye and slot, and only while it still holds that name', async () => {
    const out = await run()

    expect(out).toMatchObject({ playersRepaired: 2, playersAlreadyPresent: 0, playersCreated: 0, playersDropped: 0 })
    expect(corrections()).toEqual([
      {
        where: { rosterId: 'rr1', playerId: '1945', droppedAt: null, acquisitionType: 'imported', playerName: 'Chris Boswell' },
        // Starting on Sleeper: his slot is his own position, not the kicker's.
        data: { playerName: 'Trae Young', position: 'PG', team: 'ATL', byeWeek: 5, slotType: 'PG' },
      },
      {
        where: { rosterId: 'rr1', playerId: '8000', droppedAt: null, acquisitionType: 'imported', playerName: 'Bailey Zappe' },
        data: { playerName: 'Walker Kessler', position: 'C', team: 'UTA', byeWeek: null, slotType: 'bench' },
      },
    ])
  })

  it('takes injured reserve and taxi from the platform too', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ starters: [], reserve: ['1945'], taxi: ['8000'] })])
    await run()
    expect(corrections().map((c) => c.data.slotType)).toEqual(['ir', 'taxi'])
  })

  it('a player with no club loses the football one', async () => {
    catalog = catalog.map((p) => (p.name === 'Trae Young' ? { ...p, team: null } : p))
    h.rosterFindMany.mockResolvedValue([roster({ player_metadata: {} })])
    await run()
    expect(corrections()[0].data).toMatchObject({ playerName: 'Trae Young', team: null, byeWeek: null })
  })

  it('a row corrected by somebody else in between is counted as already right', async () => {
    h.rrpUpdateMany.mockResolvedValue({ count: 0 })
    expect(await run()).toMatchObject({ playersRepaired: 0, playersAlreadyPresent: 2 })
  })
})

describe('🛑 what is left alone', () => {
  it('a row that already names the right player, however his name is spelled', async () => {
    h.rrpFindMany.mockResolvedValue([held('1945', 'Trae Young'), held('8000', 'Walker Kessler Jr.')])
    expect(await run()).toMatchObject({ playersRepaired: 0, playersAlreadyPresent: 2 })
    expect(corrections()).toEqual([])
  })

  it('a right name, even if another sport has a player called the same with the same number', async () => {
    catalog = catalog.map((p) => (p.name === 'Chris Boswell' ? { ...p, name: 'Trae Young' } : p))
    h.rrpFindMany.mockResolvedValue([held('1945', 'Trae Young'), held('8000', 'Bailey Zappe')])
    await run()
    expect(corrections().map((c) => c.where.playerId)).toEqual(['8000'])
  })

  it("a different name that is nobody's: somebody may have written it on purpose", async () => {
    h.rrpFindMany.mockResolvedValue([held('1945', 'Ice Trae'), held('8000', 'Walker Kessler')])
    await run()
    expect(corrections()).toEqual([])
  })

  it('a row an AllFantasy move wrote, whatever it is called', async () => {
    h.rrpFindMany.mockResolvedValue([held('1945', 'Chris Boswell', 'waiver'), held('8000', 'Bailey Zappe', 'drafted')])
    await run()
    expect(corrections()).toEqual([])
  })

  it.each(['allfantasy', 'manual', null])('a league hosted on AllFantasy (platform %s)', async (platform) => {
    h.leagueFindUnique.mockResolvedValue({ sport: 'NBA', platform, season: 2026, settings: {} })
    await run()
    expect(corrections()).toEqual([])
  })

  it('a league made official on AllFantasy, even when nobody has switched yet', async () => {
    const official = { at: '2026-12-01T00:00:00.000Z', byUserId: 'commish' }
    h.leagueFindUnique.mockResolvedValue({ sport: 'NBA', platform: 'sleeper', season: 2026, settings: { switching: { official, teams: {} } } })
    await run()
    expect(corrections()).toEqual([])
  })

  it("a league on another platform, whose ids are not Sleeper's", async () => {
    h.leagueFindUnique.mockResolvedValue({ sport: 'NBA', platform: 'espn', season: 2026, settings: {} })
    h.rosterFindMany.mockResolvedValue([roster({ source_provider: 'espn' })])
    await run()
    expect(corrections()).toEqual([])
    expect(h.sportsPlayerFindMany).not.toHaveBeenCalled()
  })

  it('everything, when the other sports cannot be read', async () => {
    const answer = h.sportsPlayerFindMany.getMockImplementation()!
    h.sportsPlayerFindMany.mockImplementation(async (q) => {
      if (typeof q.where.sport === 'object') throw new Error('db down')
      return answer(q)
    })
    expect(await run()).toMatchObject({ playersRepaired: 0, playersAlreadyPresent: 2 })
    expect(corrections()).toEqual([])
  })

  it('a match that only another source claims: its Sleeper ids are filled in by matching', async () => {
    catalog = catalog.map((p) => (p.sport === 'NFL' ? { ...p, source: 'rolling_insights' } : p))
    await run()
    expect(corrections()).toEqual([])
  })

  it('a football league, where those are the right names for the same numbers', async () => {
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'sleeper', season: 2026, settings: {} })
    h.rosterFindMany.mockResolvedValue([roster({ player_metadata: {} })])
    await run()
    expect(corrections()).toEqual([])
  })
})

describe('🛑 it cannot be written wrong again', () => {
  const footballList = { 1945: { name: 'Chris Boswell', position: 'K', team: 'PIT' }, 8000: KESSLER }
  beforeEach(() => {
    h.rosterFindMany.mockResolvedValue([roster({ player_metadata: footballList })])
  })

  it("a roster whose own name list came from the wrong sport is named from this sport's catalog", async () => {
    h.rrpFindMany.mockResolvedValue([])
    await run()
    expect(h.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ playerId: '1945', playerName: 'Trae Young', position: 'PG', team: 'ATL', slotType: 'PG' }),
      expect.objectContaining({ playerId: '8000', playerName: 'Walker Kessler', position: 'C', team: 'UTA', slotType: 'bench' }),
    ])
  })

  it('and a row that list already named wrong is corrected, not confirmed', async () => {
    h.rrpFindMany.mockResolvedValue([held('1945', 'Chris Boswell'), held('8000', 'Walker Kessler')])
    expect(await run()).toMatchObject({ playersRepaired: 1, playersAlreadyPresent: 1 })
    expect(corrections().map((c) => c.data.playerName)).toEqual(['Trae Young'])
  })

  it("the platform's own spelling still wins over the catalog when it is not a stranger", async () => {
    h.rrpFindMany.mockResolvedValue([])
    h.rosterFindMany.mockResolvedValue([
      roster({ player_metadata: { 1945: { name: 'Ice Trae', position: 'SG', team: 'WAS' }, 8000: KESSLER } }),
    ])
    await run()
    expect(h.createMany.mock.calls[0][0].data[0]).toMatchObject({ playerName: 'Ice Trae', position: 'SG', team: 'WAS' })
  })
})

describe("whose name it is", () => {
  it('🛑 a right name is right, even when another sport has a player called the same with the same number', () => {
    expect(isOtherSportsPlayer('Justin Jackson', 'Justin Jackson', ['Justin Jackson'])).toBe(false)
    expect(isOtherSportsPlayer('Justin Jackson', 'Justin Jackson Jr.', ['Justin Jackson'])).toBe(false)
  })
  it("only another sport's player is a stranger, and only when it is known who belongs there", () => {
    expect(isOtherSportsPlayer('Chris Boswell', 'Trae Young', ['Chris Boswell'])).toBe(true)
    expect(isOtherSportsPlayer('Ice Trae', 'Trae Young', ['Chris Boswell'])).toBe(false)
    expect(isOtherSportsPlayer('Chris Boswell', null, ['Chris Boswell'])).toBe(false)
    expect(isOtherSportsPlayer('Chris Boswell', 'Trae Young', undefined)).toBe(false)
  })
})

describe('what it costs', () => {
  it('a healthy roster asks about no other sport', async () => {
    h.rrpFindMany.mockResolvedValue([held('1945', 'Trae Young'), held('8000', 'Walker Kessler')])
    await run()
    expect(otherSportQueries()).toEqual([])
  })

  it('a damaged one asks once, about the ids in doubt, in every sport but its own', async () => {
    h.rrpFindMany.mockResolvedValue([held('1945', 'Chris Boswell'), held('8000', 'Walker Kessler')])
    await run()
    expect(otherSportQueries()).toEqual([{ sleeperId: { in: ['1945'] }, source: 'sleeper', sport: { not: 'NBA' } }])
  })
})
