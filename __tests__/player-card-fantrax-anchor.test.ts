import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 A FANTRAX LEAGUE'S PLAYER CARD (2026-11-06).
 *
 * My team in a Fantrax league sends the roster's own id (`04yla`) in the `sleeperId` slot. No
 * `SportsPlayer` row carries it, so every card in the league opened as "This player's card could
 * not be loaded" — five of five on a live NHL league. The card now crosswalks the id through
 * `PlayerIdentityMap.fantraxId` first and reads `SportsPlayer` by the id the linked row speaks.
 *
 * Prisma is a default-empty stand-in; each test sets the few reads it needs. The Sleeper and
 * no-league cases are the CONTROL that every other caller reads exactly as before.
 */

type Fn = (...a: any[]) => any
const overrides = vi.hoisted(() => ({}) as Record<string, Record<string, Fn>>)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_t, method: string) =>
          overrides[name]?.[method] ??
          (async () => (method === 'findMany' || method === 'groupBy' ? [] : method === 'count' ? 0 : null)),
      },
    )
  return {
    prisma: new Proxy(
      {},
      { get: (_t, name: string) => (name.startsWith('$') ? async () => [] : model(name)) },
    ),
  }
})
vi.mock('@/lib/league-access', () => ({ memberLeaguePlatformIdsFor: vi.fn(async () => []) }))
vi.mock('@/lib/waiver-wire/watchlist-service', () => ({ isWatched: vi.fn(async () => false) }))
vi.mock('@/lib/follows/playerFollows', () => ({ followKeyFor: () => null, isFollowingPlayer: vi.fn(async () => null) }))
vi.mock('@/lib/injuries/injurySyncState', () => ({ readInjurySyncFreshness: vi.fn(async () => null) }))
vi.mock('@/lib/core-app/rosteredMarket', () => ({
  getRosteredMarket: vi.fn(async () => ({ byPlayerId: new Map(), leaguesCounted: 0 })),
}))
vi.mock('@/lib/core-app/playerProjections', () => ({
  latestProjectionWeek: vi.fn(async () => null),
  lookupProjections: vi.fn(async () => new Map()),
  lookupAfEngineProjections: vi.fn(async () => new Map()),
}))
vi.mock('@/lib/core-app/archivedTradeGrade', () => ({ gradeArchivedTradeRows: vi.fn(async () => new Map()) }))
vi.mock('@/lib/core-app/playerTradeVisual', () => ({ marketContextFor: () => ({ teams: 12 }) }))
vi.mock('@/lib/trade-intel/marketValueService', () => ({ getMarketValues: vi.fn(async () => null), playerValue: () => null }))

import { anchorLookupFor, getPlayerCard, isWeeklyScheduleSport, NON_WEEKLY_SCHEDULE, slotOfRosterId } from '@/lib/core-app/playerCard'

const SORO = {
  source: 'rolling_insights',
  fetchedAt: new Date('2026-11-01T00:00:00Z'),
  externalId: '1114',
  sleeperId: null,
  sport: 'NHL',
  name: 'Ilya Sorokin',
  position: 'G',
  team: 'NYI',
  number: 30,
  imageUrl: null,
  age: 31,
  height: null,
  weight: null,
  yearsExp: null,
  college: null,
}

function leagueOn(platform: string, sport = 'NHL') {
  overrides.league = { findUnique: async () => ({ id: 'L1', name: 'Top Shelf', platform, sport, settings: {}, leagueType: 'redraft' }) }
}

function identities(rows: Array<{ fantraxId: string; rollingInsightsId?: string | null; sleeperId?: string | null; cfbdId?: string | null }>) {
  overrides.playerIdentityMap = {
    findMany: async (args: { where: { fantraxId: { in: string[] }; sport?: string } }) =>
      rows
        .filter((r) => args.where.fantraxId.in.includes(r.fantraxId))
        .map((r) => ({ canonicalName: 'Someone', position: 'G', currentTeam: 'NYI', rollingInsightsId: null, cfbdId: null, sleeperId: null, ...r })),
  }
}

let anchorWheres: unknown[] = []
beforeEach(() => {
  for (const k of Object.keys(overrides)) delete overrides[k]
  anchorWheres = []
  overrides.sportsPlayer = {
    findFirst: async (args: { where: Record<string, unknown> }) => {
      anchorWheres.push(args.where)
      return args.where.externalId === '1114' && args.where.source === 'rolling_insights' ? SORO : null
    },
    findMany: async () => [],
  }
})

describe('player card anchor in a Fantrax league', () => {
  it('crosswalks the Fantrax id to the Rolling Insights row and opens the card', async () => {
    leagueOn('fantrax')
    identities([{ fantraxId: '04yla', rollingInsightsId: '1114' }])
    const card = await getPlayerCard({ sport: 'NHL', sleeperId: '04yla', leagueId: 'L1' })
    expect(card).not.toBeNull()
    expect(card?.player.name).toBe('Ilya Sorokin')
    expect(anchorWheres[0]).toMatchObject({ externalId: '1114', source: 'rolling_insights' })
  })

  it('prefers the linked Sleeper id for an NFL Fantrax row', async () => {
    leagueOn('fantrax', 'NFL')
    identities([{ fantraxId: '06k5m', sleeperId: '4984', rollingInsightsId: '77' }])
    await expect(anchorLookupFor({ sport: 'NFL', sleeperId: '06k5m', leagueId: 'L1' })).resolves.toEqual({ sleeperId: '4984', rosterId: '06k5m' })
  })

  it('an id the registry cannot link is a miss, never retried as a Sleeper id', async () => {
    leagueOn('fantrax')
    identities([])
    const card = await getPlayerCard({ sport: 'NHL', sleeperId: '04yla', leagueId: 'L1' })
    expect(card).toBeNull()
    expect(anchorWheres).toEqual([])
  })

  it('an id two identity rows share is refused rather than guessed', async () => {
    leagueOn('fantrax')
    identities([
      { fantraxId: '04yla', rollingInsightsId: '1114' },
      { fantraxId: '04yla', rollingInsightsId: '2222' },
    ])
    await expect(anchorLookupFor({ sport: 'NHL', sleeperId: '04yla', leagueId: 'L1' })).resolves.toBeNull()
  })
})

describe('the card a Fantrax hockey player opens to (live, 2026-11-06)', () => {
  it('says the weekly strip is football-only instead of calling every week a bye', async () => {
    leagueOn('fantrax')
    identities([{ fantraxId: '04yla', rollingInsightsId: '1114' }])
    // A plausible NFL slate on file: before the fix the card searched it for NYI and found a bye.
    overrides.sportsGame = {
      findMany: async () =>
        Array.from({ length: 14 }, (_, i) => ({ homeTeam: `H${i}`, awayTeam: `A${i}`, startTime: new Date(), seasonType: 'regular', venue: null, week: 9 })),
    }
    const card = await getPlayerCard({ sport: 'NHL', sleeperId: '04yla', leagueId: 'L1' })
    expect(card?.byeWeek).toBeNull()
    expect(card?.schedule).toEqual({ available: false, reason: NON_WEEKLY_SCHEDULE })
  })

  it("finds who rosters him by the league's own id, not UNREADABLE", async () => {
    leagueOn('fantrax')
    identities([{ fantraxId: '04yla', rollingInsightsId: '1114' }])
    overrides.roster = {
      findMany: async () => [
        { id: 'r1', platformUserId: 'u1', playerData: { players: ['zz999'], starters: ['zz999'] } },
        { id: 'r2', platformUserId: 'u2', playerData: { players: [{ id: '04yla' }, { id: '05abc' }], starters: [{ id: '04yla' }] } },
      ],
    }
    const card = await getPlayerCard({ sport: 'NHL', sleeperId: '04yla', leagueId: 'L1' })
    expect(card?.league?.slot).toBe('STARTER')
  })

  it('the league playoff strip uses the league sport too: no NFL byes for a hockey league', async () => {
    overrides.league = {
      findUnique: async () => ({ id: 'L1', name: 'Top Shelf', platform: 'fantrax', sport: 'NHL', settings: { playoff_week_start: 21 }, leagueType: 'redraft' }),
    }
    identities([{ fantraxId: '04yla', rollingInsightsId: '1114' }])
    // A full NFL-looking slate without his club: before the fix every playoff week read BYE.
    overrides.sportsGame = {
      findMany: async () =>
        Array.from({ length: 14 }, (_, i) => ({ homeTeam: `H${i}`, awayTeam: `A${i}`, startTime: new Date(), seasonType: 'regular', venue: null, week: 21 })),
    }
    const card = await getPlayerCard({ sport: 'NHL', sleeperId: '04yla', leagueId: 'L1' })
    const playoff = card?.league?.playoffSchedule
    expect(playoff?.available).toBe(false)
    expect(playoff && !playoff.available ? playoff.reason : null).toBe(NON_WEEKLY_SCHEDULE)
  })

  it('weekly sports keep the strip; daily ones do not', () => {
    expect(['NFL', 'ncaaf', null].map(isWeeklyScheduleSport)).toEqual([true, true, true])
    expect(['NBA', 'NHL', 'MLB'].map(isWeeklyScheduleSport)).toEqual([false, false, false])
  })

  it('slotOfRosterId matches bare ids and platform-id objects, exactly', () => {
    expect(slotOfRosterId({ players: ['04yla'], reserve: [] }, '04yla')).toBe('BENCH')
    expect(slotOfRosterId({ players: [{ fantraxId: '04yla' }], ir: [{ fantraxId: '04yla' }] }, '04yla')).toBe('IR SLOT')
    expect(slotOfRosterId({ players: ['04ylaX'] }, '04yla')).toBeNull()
  })
})

describe('a connected Yahoo basketball, baseball or hockey league', () => {
  const HIM = 'rolling_insights:1114'
  const open = (id: string) => getPlayerCard({ sport: 'NHL', sleeperId: id, leagueId: 'L1' })
  /** Two rosters written by the import: our own ids, and Yahoo's key where nobody of ours matched. */
  const rosters = (...teams: Array<Record<string, string>>) => {
    overrides.roster = { findMany: async () => teams.map((team, i) => ({ id: `r${i}`, platformUserId: `u${i}`, playerData: { source_provider: 'yahoo',
      players: Object.keys(team), starters: Object.keys(team).slice(0, 1),
      player_metadata: Object.fromEntries(Object.entries(team).map(([id, name]) => [id, { name, position: 'G', team: 'NYI' }])) } })) }
  }
  const others = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`rolling_insights:${n}`, `Other ${n}`]))
  beforeEach(() => leagueOn('yahoo'))

  it('opens the card by the id the roster holds, and finds who has him', async () => {
    rosters({ 'rolling_insights:9': 'Someone' }, { [HIM]: 'Ilya Sorokin' })
    const card = await open(HIM)
    expect(anchorWheres[0]).toMatchObject({ externalId: '1114', source: 'rolling_insights' })
    expect(card?.player.name).toBe('Ilya Sorokin')
    expect(card?.league?.slot).toBe('STARTER')
  })

  it('🛑 opened from search by our own record, he is still found on the roster that has him', async () => {
    rosters({ [HIM]: 'Ilya Sorokin' })
    const search = async (row: Record<string, unknown>) => {
      overrides.sportsPlayer!.findFirst = async (args: { where: Record<string, unknown> }) => (args.where.externalId === '1114' ? { ...SORO, ...row } : null)
      return (await getPlayerCard({ sport: 'NHL', externalId: '1114', leagueId: 'L1' }))?.league?.slot
    }
    expect(await search({})).toBe('STARTER')
    // The same number in another feed is somebody else, so it is not turned into ours.
    expect(await search({ source: 'thesportsdb', name: 'Another Man' })).toBe('UNREADABLE')
  })

  it('calls him a free agent only when the rosters can be read, and nobody under an id we do not know has his name', async () => {
    rosters(others)
    expect((await open(HIM))?.league?.slot).toBe('NOT ROSTERED')
    rosters(others, { '465.p.77': 'Ilya Sorokin' })
    expect((await open(HIM))?.league?.slot).toBe('UNREADABLE')
    // Two of three matched is too few to trust a miss.
    rosters({ 'rolling_insights:1': 'Other 1', 'rolling_insights:2': 'Other 2', '465.p.78': 'Nobody Filed' })
    expect((await open(HIM))?.league?.slot).toBe('UNREADABLE')
  })

  it('never reads the bare number as his', async () => {
    rosters({ '1114': 'A Sleeper Number' }, others)
    expect((await open(HIM))?.league?.slot).not.toBe('STARTER')
  })
})

describe('control: every other caller reads exactly as before', () => {
  it('a Sleeper league reads the id as a Sleeper id', async () => {
    leagueOn('sleeper', 'NFL')
    await expect(anchorLookupFor({ sport: 'NFL', sleeperId: '4984', leagueId: 'L1' })).resolves.toEqual({ sleeperId: '4984' })
  })

  it('no league reads the id as a Sleeper id without touching the league table', async () => {
    let leagueReads = 0
    overrides.league = { findUnique: async () => { leagueReads += 1; return null } }
    await expect(anchorLookupFor({ sport: 'NFL', sleeperId: '4984' })).resolves.toEqual({ sleeperId: '4984' })
    expect(leagueReads).toBe(0)
  })

  it('an explicit externalId wins unchanged', async () => {
    leagueOn('fantrax')
    await expect(anchorLookupFor({ sport: 'NHL', externalId: '1114', sleeperId: '04yla', leagueId: 'L1' })).resolves.toEqual({ externalId: '1114' })
  })
})

/*
 * 🛑 A NATIVE NBA/MLB/NHL LEAGUE (2026-11-27). Its lineup opens the card with the roster's own id as
 * `externalId` (useNativePlayerCard), and its rosters hold that same provider id. Before the fix the
 * card never read those rosters (a native non-NFL league is a foreign id space), so a manager's own
 * starter came back UNREADABLE — no owner, no Drop. Live on the owner's native NBA league after #4330.
 */
describe('player card in a native non-NFL league — the lineup entry point', () => {
  const GARLAND = { ...SORO, externalId: '4396907', sport: 'NBA', name: 'Darius Garland', position: 'PG', team: 'LAC', number: 10 }

  function nativeNba() {
    overrides.league = { findUnique: async () => ({ id: 'L9', name: 'The Ciege NBA Redraft', platform: 'allfantasy', sport: 'NBA', settings: {}, leagueType: 'redraft' }) }
    overrides.sportsPlayer = { findFirst: async (args: { where: Record<string, unknown> }) => (args.where.externalId === '4396907' ? GARLAND : null), findMany: async () => [] }
    overrides.roster = {
      findMany: async () => [
        { id: 'r-mine', platformUserId: 'owner-1', playerData: { players: ['4396907', '1966'], starters: ['4396907'] } },
        { id: 'r-them', platformUserId: 'other-2', playerData: { players: ['3112335'], starters: ['3112335'] } },
      ],
    }
    overrides.leagueTeam = {
      findMany: async () => [
        { id: 't1', externalId: 'r-mine', platformUserId: 'owner-1', claimedByUserId: 'owner-1', ownerName: 'TheCiege24', teamName: 'Ciege' },
        { id: 't2', externalId: 'r-them', platformUserId: 'other-2', claimedByUserId: 'other-2', ownerName: 'KBI', teamName: 'Smoke' },
      ],
    }
  }

  it('the anchor carries the league id as the roster id, only for a native non-NFL league', async () => {
    nativeNba()
    await expect(anchorLookupFor({ sport: 'NBA', externalId: '4396907', leagueId: 'L9' })).resolves.toEqual({ externalId: '4396907', rosterId: '4396907' })
    // Native NFL rosters hold Sleeper ids: unchanged.
    leagueOn('allfantasy', 'NFL')
    await expect(anchorLookupFor({ sport: 'NFL', externalId: 'sleeper:4984', leagueId: 'L1' })).resolves.toEqual({ externalId: 'sleeper:4984' })
    // An imported league: unchanged.
    leagueOn('sleeper', 'NBA')
    await expect(anchorLookupFor({ sport: 'NBA', externalId: '4396907', leagueId: 'L1' })).resolves.toEqual({ externalId: '4396907' })
  })

  it("your own starter reads as yours, with the id a Drop must name — and the card offers Drop", async () => {
    nativeNba()
    // What NativeScreenParts.useNativePlayerCard sends for a non-NFL player: externalId = the roster id.
    const card = await getPlayerCard({ sport: 'NBA', externalId: '4396907', leagueId: 'L9', userId: 'owner-1' })
    expect(card?.league?.slot).toBe('STARTER')
    expect(card?.league?.isYours).toBe(true)
    expect(card?.league?.rosterPlayerId).toBe('4396907')
    const { playerCardActions } = await import('@/lib/core-app/playerCardActions')
    const actions = playerCardActions(card!.league, { externalId: '4396907', sleeperId: null, name: 'Darius Garland' })
    expect(actions.drop?.href).toBe('/league/L9?view=waivers&drop=4396907')
  })

  it("another manager's player offers Propose trade; an unrostered one offers Add", async () => {
    nativeNba()
    const theirs = await getPlayerCard({ sport: 'NBA', externalId: '4396907', leagueId: 'L9', userId: 'other-2' })
    expect(theirs?.league?.isYours).toBe(false)
    const { playerCardActions } = await import('@/lib/core-app/playerCardActions')
    expect(playerCardActions(theirs!.league, { externalId: '4396907', name: 'Darius Garland' }).trade?.href).toBe('/league/L9?view=trades')

    overrides.roster = { findMany: async () => [{ id: 'r-mine', platformUserId: 'owner-1', playerData: { players: ['1966'] } }] }
    const fa = await getPlayerCard({ sport: 'NBA', externalId: '4396907', leagueId: 'L9', userId: 'owner-1' })
    expect(fa?.league?.slot).toBe('NOT ROSTERED')
    expect(playerCardActions(fa!.league, { externalId: '4396907', name: 'Darius Garland' }).add?.href).toContain('view=waivers&add=4396907')
  })
})
