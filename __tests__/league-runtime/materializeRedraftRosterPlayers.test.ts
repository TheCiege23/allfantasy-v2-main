/**
 * Projecting `Roster.playerData` into `RedraftRosterPlayer`.
 *
 * 🛑 THE GAP THIS CLOSES. `canonicalSeasonMaterialization` created a `RedraftRoster` per team and
 * stopped. Every writer of `RedraftRosterPlayer` is a transaction path — draft finalisation,
 * waivers, keeper carryover, the devy merge, the IDP bridge — and none of those runs on an imported
 * league. So an imported roster was materialised empty and stayed empty. Measured on production
 * 2026-09-04:
 *
 *     redraft rosters with NO players    3,039 of 3,130  (97%)
 *     guillotine / zombie / survivor     100% of them
 *
 * `captureSnapshot` builds its team profile from `roster.players` and reads their positions to
 * judge depth, so an empty roster produced no profile and the trade verdict fell back to "we could
 * not price enough of this deal". The valuation was fine. There was nothing to value.
 *
 * 🛑 AND THE FIRST FIX FOR THAT WAS WORSE THAN THE GAP, WHICH IS WHAT MOST OF THIS FILE NOW PINS.
 * It enriched through `getNormalizedPlayerData(...)` inside a bare `try {} catch {}`. Measured
 * against a real league that call returned ZERO rows, the catch said nothing, and the fallback
 * `playerName: dto?.name ?? playerId` wrote the Sleeper id as the player's NAME — 58,596 rows,
 * 96.2% of the table, each counted as "created" and reported as a successful backfill. Downstream
 * values are looked up BY NAME, so nothing on those rosters could be priced: the verdict went on
 * saying it had too little to judge, from a table that now looked full.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rosterFindMany: vi.fn(),
  leagueFindUnique: vi.fn(),
  sportsPlayerFindMany: vi.fn(),
  identityMapFindMany: vi.fn(),
  rrpFindMany: vi.fn(),
  rrpCreate: vi.fn(),
  rrpUpdateMany: vi.fn(),
  liveRows: vi.fn(),
  bulkInsert: vi.fn(),
  executeRaw: vi.fn(),
  reconcile: vi.fn(),
  leagueTeamFindMany: vi.fn(),
  tellCommissioner: vi.fn(),
  unified: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    roster: { findMany: h.rosterFindMany },
    league: { findUnique: h.leagueFindUnique },
    leagueTeam: { findMany: h.leagueTeamFindMany },
    sportsPlayer: { findMany: h.sportsPlayerFindMany },
    playerIdentityMap: { findMany: h.identityMapFindMany },
    redraftRosterPlayer: {
      findMany: h.rrpFindMany,
      create: h.rrpCreate,
      updateMany: h.rrpUpdateMany,
    },
    /*
     * Transactions run one at a time, which is what the advisory lock inside one guarantees for the
     * same (roster, player). The transaction client shares the row doubles with the top-level client.
     */
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => {
      const run = txQueue.then(() =>
        fn({ $executeRaw: h.executeRaw, redraftRosterPlayer: { findMany: h.liveRows, createMany: h.bulkInsert } }),
      )
      txQueue = run.catch(() => undefined)
      return run
    },
  },
}))
let txQueue: Promise<unknown> = Promise.resolve()
vi.mock('@/lib/league/switching/doubleClaimNotice', () => ({
  tellCommissionerOfDoubleClaims: h.tellCommissioner,
}))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({
  reconcileRosterRedraftLinks: h.reconcile,
}))
/*
 * `externalIdNamespace` is deliberately NOT mocked. It is pure, and it is the thing whose contract
 * this module got wrong — mocking it would let the impostor lookup back in under a green test.
 */
vi.mock('@/lib/player-data/getNormalizedPlayerData', () => ({
  getNormalizedPlayerData: h.unified,
}))
/* Identity: what is under test is the projection, not the serializer's product-view contract. */
vi.mock('@/lib/player-data/serializeUnifiedPlayerForApi', () => ({
  serializeUnifiedPlayerForApi: (row: Record<string, unknown>) => row,
}))

import { materializeRedraftRosterPlayersForLeague } from '@/lib/league-runtime/materializeRedraftRosterPlayers'

beforeEach(() => {
  vi.resetAllMocks()
  h.reconcile.mockResolvedValue({ linked: 0, unlinked: 0, alreadyLinked: 0 })
  h.leagueTeamFindMany.mockResolvedValue([])
  h.tellCommissioner.mockResolvedValue(0)
  h.rrpFindMany.mockResolvedValue([])
  h.rrpCreate.mockResolvedValue({})
  h.rrpUpdateMany.mockResolvedValue({ count: 0 })
  h.liveRows.mockResolvedValue([])
  h.bulkInsert.mockImplementation(async ({ data }) => {
    for (const row of data) await h.rrpCreate({ data: row })
    return { count: data.length }
  })
  h.executeRaw.mockResolvedValue(1)
  h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'sleeper' })
  h.sportsPlayerFindMany.mockResolvedValue([])
  h.identityMapFindMany.mockResolvedValue([])
  // Dormant by default, which is what it measures as in production.
  h.unified.mockResolvedValue([])
})

const roster = (over: Record<string, unknown> = {}) => ({
  id: 'roster-a',
  platformUserId: 'user-a',
  redraftRosterId: 'rr-a',
  playerData: { players: ['p1', 'p2'], starters: ['p1'], lineup_sections: { starters: ['p1'], bench: ['p2'] } },
  ...over,
})

const sp = (over: Record<string, unknown> = {}) => ({
  sleeperId: 'p1',
  name: 'Perry Vance',
  position: 'WR',
  team: 'GB',
  sport: 'NFL',
  source: 'sleeper',
  injuryStatus: null,
  ...over,
})

describe('the projection', () => {
  it('creates a row per player the redraft roster is missing', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])
    h.sportsPlayerFindMany.mockResolvedValue([
      sp(),
      sp({ sleeperId: 'p2', name: 'Dana Okoye', position: 'LB', team: 'CHI', injuryStatus: 'Q' }),
    ])

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersCreated).toBe(2)
    expect(out.rostersLinked).toBe(1)
    expect(h.rrpCreate).toHaveBeenCalledTimes(2)
    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({
      rosterId: 'rr-a', playerId: 'p1', playerName: 'Perry Vance', team: 'GB',
      acquisitionType: 'imported',
    })
  })

  it("🛑 a starter's slot is their POSITION, matching what is already in the column", async () => {
    /*
     * Confirmed against production, where WR/RB/QB/TE/DEF/K all appear as slotType values beside
     * bench/taxi/ir. `normalizeSlotType` in the draft path does the same. Writing the literal
     * "starter" here would split one column between two vocabularies.
     */
    h.rosterFindMany.mockResolvedValue([roster()])
    h.sportsPlayerFindMany.mockResolvedValue([
      sp(),
      sp({ sleeperId: 'p2', name: 'Dana Okoye', position: 'LB', team: 'CHI' }),
    ])

    await materializeRedraftRosterPlayersForLeague('L1')
    expect(h.rrpCreate.mock.calls.map((c) => c[0].data.slotType)).toEqual(['WR', 'bench'])
  })

  it('maps ir and taxi from the top-level arrays when no section names them', async () => {
    h.rosterFindMany.mockResolvedValue([
      roster({ playerData: { players: ['p1', 'p2'], reserve: ['p1'], taxi: ['p2'] } }),
    ])
    await materializeRedraftRosterPlayersForLeague('L1')
    expect(h.rrpCreate.mock.calls.map((c) => c[0].data.slotType)).toEqual(['ir', 'taxi'])
  })

  it('🛑 writes the player even when enrichment finds nothing', async () => {
    /*
     * A provider gap must not keep a roster empty. An unknown position is a worse profile than a
     * known one and a far better one than a missing player.
     *
     * ⚠ THE ROW STILL CARRIES THE ID AS ITS NAME HERE, AND THAT IS THE HONEST RESIDUE, NOT THE BUG.
     * The bug was that this was the case for 96.2% of the table because the lookup itself was
     * broken. With the lookup fixed it is the rare genuinely-unknown player — and `position: 'UNK'`
     * is what marks him as such.
     */
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.sportsPlayerFindMany.mockResolvedValue([])

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersCreated).toBe(1)
    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({
      playerId: 'p1', playerName: 'p1', position: 'UNK', slotType: 'bench',
    })
  })

  it('survives the enrichment query throwing', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.sportsPlayerFindMany.mockRejectedValue(new Error('db down'))

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersCreated).toBe(1)
  })
})

describe('🛑 the lookup is by sleeperId, and that is the whole point', () => {
  it('never puts a bare roster id against externalId', async () => {
    /*
     * `lib/player-identity/externalIdNamespace.ts` measured 42,032 numeric ids that exist in BOTH
     * the Sleeper space and a provider space, of which 42,031 are a DIFFERENT PERSON. Probed on a
     * real league's own 241 ids: `sleeperIdWhere` matched 241/241; a bare `externalId` lookup
     * matched 121 and NONE of them was the same human — Justin Herbert came back as "Damone Clark",
     * Geno Smith as an NBA player. This repo has already shipped that mistake twice, once serving
     * 211 players another player's photograph.
     */
    h.rosterFindMany.mockResolvedValue([roster()])

    await materializeRedraftRosterPlayersForLeague('L1')

    const where = h.sportsPlayerFindMany.mock.calls[0][0].where
    const json = JSON.stringify(where)
    expect(json).toContain('sleeperId')
    // Any externalId branch must carry the namespaced spelling, never the bare id.
    const bare = /"externalId":\{"in":\[([^\]]*)\]/.exec(json)
    if (bare) {
      expect(bare[1]).not.toMatch(/"p1"/)
      expect(bare[1]).toContain('sleeper:')
    }
  })

  it('scopes the lookup to the sport', async () => {
    // externalId is unique only within a sport, and Geno Smith's id collided with an NBA player's.
    h.rosterFindMany.mockResolvedValue([roster()])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'sleeper' })

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(JSON.stringify(h.sportsPlayerFindMany.mock.calls[0][0].where)).toContain('NFL')
  })

  it('🛑 does not run the Sleeper lookup for a non-Sleeper league', async () => {
    /*
     * An ESPN or Fantrax roster holds that platform's ids. Feeding them to a Sleeper-keyed lookup
     * is the same class of error as the externalId collision — a match would be a coincidence, and
     * a coincidence here writes the wrong player's name onto someone's roster.
     */
    h.rosterFindMany.mockResolvedValue([roster()])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'espn' })

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.sportsPlayerFindMany).not.toHaveBeenCalled()
    expect(out.playersCreated).toBe(2) // still materialised, just unenriched
  })

  it('prefers the sleeper-sourced row when several sources hold the same player', async () => {
    /*
     * 241 ids returned 570 rows on the measured league — one per source, the same person, but
     * disagreeing about SHAPE. Only `sleeper` writes a team ABBREVIATION (232/241), and the team
     * logo is looked up by abbreviation; rolling_insights wrote "Washington Commanders" in 0/174
     * abbreviated form, thesportsdb wrote "Running Back" for a position.
     */
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.sportsPlayerFindMany.mockResolvedValue([
      sp({ source: 'thesportsdb', position: 'Wide Receiver', team: 'Green Bay Packers' }),
      sp({ source: 'rolling_insights', position: 'WR', team: 'Green Bay Packers' }),
      sp({ source: 'sleeper', position: 'WR', team: 'GB' }),
    ])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({ position: 'WR', team: 'GB' })
  })

  it('does one lookup for the whole league, not one per roster', async () => {
    h.rosterFindMany.mockResolvedValue([roster(), roster({ id: 'roster-b', redraftRosterId: 'rr-b' })])
    await materializeRedraftRosterPlayersForLeague('L1')
    expect(h.sportsPlayerFindMany).toHaveBeenCalledTimes(1)
  })
})

describe('🛑 the supplement, which is the only source for bye week', () => {
  it('reads byeWeek from product, not the top level', async () => {
    /*
     * de3ade5bf. `dto.byeWeek` is undefined and `?? null` turns that into a null written to a real
     * `Int?` column — a permanent absence indistinguishable from "the provider has none". Both
     * spellings are supplied here, so a regression to the flat read produces 99 and fails rather
     * than producing null and passing by accident.
     */
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.sportsPlayerFindMany.mockResolvedValue([sp()])
    h.unified.mockResolvedValue([{ id: 'p1', byeWeek: 99, product: { byeWeek: 10 }, injuryStatus: 'Q' }])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({ byeWeek: 10, injuryStatus: 'Q' })
  })

  it('🛑 name, position and team still come from the PRIMARY when both sources answer', async () => {
    /*
     * The supplement returning nothing is what left 58,596 rows named by id. It must never become
     * the source of the fields the primary is there to provide.
     */
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.sportsPlayerFindMany.mockResolvedValue([sp({ name: 'Perry Vance', position: 'WR', team: 'GB' })])
    h.unified.mockResolvedValue([{ id: 'p1', name: 'WRONG', position: 'XX', team: 'ZZZ', product: { byeWeek: 10 } }])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({
      playerName: 'Perry Vance', position: 'WR', team: 'GB', byeWeek: 10,
    })
  })

  it('a dormant supplement does not stop the row being written', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.sportsPlayerFindMany.mockResolvedValue([sp()])
    h.unified.mockRejectedValue(new Error('surface unavailable'))

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersCreated).toBe(1)
    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({ playerName: 'Perry Vance', byeWeek: null })
  })
})

describe('🛑 repairing the rows the broken version wrote', () => {
  it('updates an existing row whose name is still the id', async () => {
    /*
     * The create-only version skipped every one of the 58,596 rows it had itself written wrong, so
     * re-running the backfill reported "already present" and changed nothing. Without this the bug
     * was permanent.
     */
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.rrpFindMany.mockResolvedValue([{ playerId: 'p1' }])
    h.sportsPlayerFindMany.mockResolvedValue([sp()])
    h.rrpUpdateMany.mockResolvedValue({ count: 1 })

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersRepaired).toBe(1)
    expect(out.playersCreated).toBe(0)
    const call = h.rrpUpdateMany.mock.calls[0][0]
    expect(call.where).toMatchObject({ rosterId: 'rr-a', playerId: 'p1', playerName: 'p1' })
    expect(call.data).toMatchObject({ playerName: 'Perry Vance', position: 'WR', team: 'GB' })
  })

  it('🛑 the update is scoped to rows still carrying the id-as-name signature', async () => {
    /*
     * A row a redraft engine enriched properly must not be overwritten from `Roster.playerData`,
     * which can be stale. `playerName: playerId` in the WHERE is what keeps this a repair of this
     * module's own damage rather than a second writer competing for the column.
     */
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.rrpFindMany.mockResolvedValue([{ playerId: 'p1' }])
    h.sportsPlayerFindMany.mockResolvedValue([sp()])
    h.rrpUpdateMany.mockResolvedValue({ count: 0 }) // nothing matched the signature

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.rrpUpdateMany.mock.calls[0][0].where.playerName).toBe('p1')
    expect(out.playersRepaired).toBe(0)
    expect(out.playersAlreadyPresent).toBe(1)
  })

  it('does not attempt a repair when it has nothing better to write', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.rrpFindMany.mockResolvedValue([{ playerId: 'p1' }])
    h.sportsPlayerFindMany.mockResolvedValue([])

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.rrpUpdateMany).not.toHaveBeenCalled()
    expect(out.playersAlreadyPresent).toBe(1)
  })
})

describe('🛑 what it refuses to do', () => {
  it('skips and REPORTS a roster with no link rather than writing nowhere', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ redraftRosterId: null })])
    const out = await materializeRedraftRosterPlayersForLeague('L1')
    expect(out).toMatchObject({ rostersSkippedNoLink: 1, rostersLinked: 0, playersCreated: 0 })
    expect(h.rrpCreate).not.toHaveBeenCalled()
  })

  it('skips and reports a genuinely empty roster', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: [] } })])
    const out = await materializeRedraftRosterPlayersForLeague('L1')
    expect(out).toMatchObject({ rostersSkippedNoPlayers: 1, playersCreated: 0 })
  })

  it('🛑 never re-creates a player the redraft engines already own', async () => {
    /*
     * Create-only for NEW rows, deliberately. `Roster.playerData` can be stale — a player traded or
     * waived through a redraft engine may still sit in it — and resurrecting him would make the
     * generic roster silently override the engine that owns the roster now.
     */
    h.rosterFindMany.mockResolvedValue([roster()])
    h.rrpFindMany.mockResolvedValue([{ playerId: 'p1' }])

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersAlreadyPresent).toBe(1)
    expect(out.playersCreated).toBe(1)
    expect(h.rrpCreate.mock.calls.map((c) => c[0].data.playerId)).toEqual(['p2'])
  })

  it('reconciles links first, since there is nowhere to write without them', async () => {
    h.rosterFindMany.mockResolvedValue([])
    await materializeRedraftRosterPlayersForLeague('L1')
    expect(h.reconcile).toHaveBeenCalledWith('L1')
  })

  it('does nothing on a league with no rosters', async () => {
    h.rosterFindMany.mockResolvedValue([])
    const out = await materializeRedraftRosterPlayersForLeague('L1')
    expect(out.rostersConsidered).toBe(0)
    expect(h.rrpCreate).not.toHaveBeenCalled()
  })
})

// ── A NON-SLEEPER ROSTER IS NAMED THROUGH ITS PLATFORM'S IDENTITY COLUMN ───────────────────────

const identity = (over: Record<string, unknown> = {}) => ({
  canonicalName: 'Chuba Hubbard',
  position: 'RB',
  currentTeam: 'CAR',
  sport: 'NFL',
  espnId: 'p1',
  fantraxId: null,
  fleaflickerId: null,
  mflId: null,
  ...over,
})

describe('🛑 a non-Sleeper roster is named through PlayerIdentityMap, by its own id column', () => {
  /*
   * THE REGRESSION. The lookup ran for Sleeper leagues only, so every ESPN, Fantrax and Fleaflicker
   * roster was written with the platform id as the NAME and `position: 'UNK'` — 1,873 rows measured
   * on production 2026-09-13, unpriceable because values are looked up by name. ESPN NFL resolves
   * 878 of 1,176 of them by `espnId`.
   */
  it('names an ESPN roster by espnId, scoped to the sport', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'espn' })
    h.identityMapFindMany.mockResolvedValue([identity()])

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    const where = h.identityMapFindMany.mock.calls[0][0].where
    expect(where.espnId.in).toEqual(['p1', 'p2'])
    expect(where.sport).toBe('NFL')
    expect(JSON.stringify(where)).not.toContain('externalId')
    expect(out.playersCreated).toBe(2)
    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({
      playerId: 'p1', playerName: 'Chuba Hubbard', position: 'RB', team: 'CAR',
    })
    // The unresolved player keeps the honest residue: his id, and an unknown position.
    expect(h.rrpCreate.mock.calls[1][0].data).toMatchObject({ playerId: 'p2', playerName: 'p2', position: 'UNK' })
    expect(h.sportsPlayerFindMany).not.toHaveBeenCalled()
  })

  it('repairs an ESPN row still named by its id', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'espn' })
    h.rrpFindMany.mockResolvedValue([{ playerId: 'p1' }])
    h.identityMapFindMany.mockResolvedValue([identity()])
    h.rrpUpdateMany.mockResolvedValue({ count: 1 })

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersRepaired).toBe(1)
    const call = h.rrpUpdateMany.mock.calls[0][0]
    expect(call.where).toMatchObject({ playerId: 'p1', playerName: 'p1' })
    expect(call.data).toMatchObject({ playerName: 'Chuba Hubbard', position: 'RB', team: 'CAR' })
  })

  it('uses the column the provider capability names: a Fantrax league reads fantraxId', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['06k5m'] } })])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NCAAF', platform: 'fantrax' })
    h.identityMapFindMany.mockResolvedValue([
      identity({ canonicalName: 'Arch Manning', position: 'QB', currentTeam: 'TEX', sport: 'NCAAF', espnId: null, fantraxId: '06k5m' }),
    ])

    await materializeRedraftRosterPlayersForLeague('L1')

    const where = h.identityMapFindMany.mock.calls[0][0].where
    expect(where.fantraxId.in).toEqual(['06k5m'])
    expect(where.espnId).toBeUndefined()
    expect(where.sport).toBe('NCAAF')
    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({ playerName: 'Arch Manning', position: 'QB' })
  })

  it('🛑 leaves an id that matches two identities unresolved rather than picking one', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'espn' })
    h.identityMapFindMany.mockResolvedValue([identity(), identity({ canonicalName: 'Somebody Else', position: 'WR' })])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({ playerName: 'p1', position: 'UNK' })
  })

  it('a platform with no identity column does no identity lookup', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'manual' })

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.identityMapFindMany).not.toHaveBeenCalled()
    expect(out.playersCreated).toBe(2)
  })

  it('survives the identity lookup throwing', async () => {
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: ['p1'] } })])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'espn' })
    h.identityMapFindMany.mockRejectedValue(new Error('db down'))

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(out.playersCreated).toBe(1)
    expect(h.rrpCreate.mock.calls[0][0].data).toMatchObject({ playerName: 'p1', position: 'UNK' })
  })
})

// ── A PLAYER WHO LEFT AN IMPORTED ROSTER IS RETIRED ────────────────────────────────────────────

const imported = (playerId: string) => ({ playerId, acquisitionType: 'imported' })
const dropCalls = () => h.rrpUpdateMany.mock.calls.filter(([a]) => a.data?.droppedAt instanceof Date)

describe('🛑 a player the platform no longer lists is retired from an imported roster', () => {
  /*
   * THE REGRESSION. Nothing set `droppedAt` for an imported league: the collector rewrites
   * `playerData` every ten minutes and this module only created. Measured 2026-09-13: 1,261 active
   * imported rows for players on no list of their roster, 234 also active on another team in the
   * same league, which the waiver engine denies as "already rostered in this season".
   */
  it('drops an imported row whose player is on no list of an imported roster', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])
    h.rrpFindMany.mockResolvedValue([imported('p1'), imported('p2'), imported('gone')])
    h.rrpUpdateMany.mockResolvedValue({ count: 1 })

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(1)
    const [{ where }] = dropCalls()[0]
    expect(where).toMatchObject({ rosterId: 'rr-a', droppedAt: null, acquisitionType: 'imported' })
    expect(where.playerId.in).toEqual(['gone'])
    expect(out.playersDropped).toBe(1)
    expect(h.rrpCreate).not.toHaveBeenCalled()
  })

  it('🛑 never drops anything in a NATIVE league, where the redraft engines own the roster', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'manual' })
    h.rrpFindMany.mockResolvedValue([imported('p1'), imported('p2'), imported('gone')])

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(0)
    expect(out.playersDropped).toBe(0)
  })

  it('🛑 never drops a row an engine wrote, however stale playerData looks', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])
    h.rrpFindMany.mockResolvedValue([
      imported('p1'), imported('p2'),
      { playerId: 'waived-in', acquisitionType: 'waiver' },
      { playerId: 'traded-in', acquisitionType: 'trade' },
      { playerId: 'drafted', acquisitionType: 'drafted' },
    ])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(0)
  })

  it('keeps a player who is only on starters, IR, taxi or a lineup section', async () => {
    h.rosterFindMany.mockResolvedValue([
      roster({
        playerData: {
          players: ['p1'],
          starters: ['on-starters'],
          reserve: ['on-ir'],
          taxi: [{ id: 'on-taxi' }],
          lineup_sections: { bench: ['on-bench-section'] },
        },
      }),
    ])
    h.rrpFindMany.mockResolvedValue([
      imported('p1'), imported('on-starters'), imported('on-ir'), imported('on-taxi'), imported('on-bench-section'),
      imported('gone'),
    ])
    h.rrpUpdateMany.mockResolvedValue({ count: 1 })

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(1)
    expect(dropCalls()[0][0].where.playerId.in).toEqual(['gone'])
  })

  it('🛑 drops nothing when the roster names no players at all', async () => {
    // An empty list is a provider response that learned nothing, not a roster that cut everyone.
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players: [] } })])
    h.rrpFindMany.mockResolvedValue([imported('p1'), imported('p2')])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(0)
  })

  it('🛑 empties a roster the platform emptied while other rosters in the league still have players (a chopped Guilly team)', async () => {
    /*
     * THE REGRESSION (2026-11-29). In a Sleeper Chopped league a chopped team comes back as
     * `players: []` with all-"0" starters. The empty-roster guard skipped it, so its 14 released
     * players stayed live here on top of the teams that claimed them on waivers.
     */
    const chopped = roster({
      id: 'roster-chopped', redraftRosterId: 'rr-chopped',
      playerData: { players: [], starters: ['0', '0', '0'], reserve: [], taxi: [], lineup_sections: { starters: [], bench: [] } },
    })
    h.rosterFindMany.mockResolvedValue([roster(), chopped])
    h.rrpFindMany.mockImplementation(async ({ where }: { where: { rosterId: string } }) =>
      where.rosterId === 'rr-a' ? [imported('p1'), imported('p2')] : [])
    h.rrpUpdateMany.mockResolvedValue({ count: 14 })

    const out = await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(1)
    const [{ where }] = dropCalls()[0]
    expect(where).toEqual({ rosterId: 'rr-chopped', droppedAt: null, acquisitionType: 'imported' })
    expect(out.playersDropped).toBe(14)
    expect(out.rostersSkippedNoPlayers).toBe(1)
  })

  it('does not empty a roster whose player list is missing rather than empty', async () => {
    h.rosterFindMany.mockResolvedValue([roster(), roster({ id: 'roster-b', redraftRosterId: 'rr-b', playerData: { starters: [] } })])
    h.rrpFindMany.mockResolvedValue([imported('p1'), imported('p2')])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(0)
  })

  it('🛑 does not empty a chopped-looking roster in a NATIVE league', async () => {
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'manual' })
    h.rosterFindMany.mockResolvedValue([roster(), roster({ id: 'roster-b', redraftRosterId: 'rr-b', playerData: { players: [] } })])
    h.rrpFindMany.mockResolvedValue([imported('p1'), imported('p2')])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(0)
  })

  it('drops nothing when the league itself could not be read', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])
    h.leagueFindUnique.mockRejectedValue(new Error('db down'))
    h.rrpFindMany.mockResolvedValue([imported('p1'), imported('p2'), imported('gone')])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(dropCalls()).toHaveLength(0)
  })
})

describe("switching league rule 1: a player claimed on both sides stays with the team that switched", () => {
  const stamp = { at: '2026-11-27T00:00:00.000Z', byUserId: 'commish' }
  const settings = (official: boolean) => ({ switching: { official: official ? stamp : null, teams: { 'team-1': stamp } } })
  const switchedRoster = roster({ id: 'roster-1', redraftRosterId: 'rr-1', playerData: { source_team_id: '1', players: ['p9'] } })
  const mirroredRoster = roster({ id: 'roster-2', redraftRosterId: 'rr-2', playerData: { source_team_id: '2', players: ['p1', 'p9'] } })

  beforeEach(() => {
    h.rosterFindMany.mockResolvedValue([switchedRoster, mirroredRoster])
    h.leagueTeamFindMany.mockResolvedValue([
      { id: 'team-1', externalId: '1' },
      { id: 'team-2', externalId: '2' },
    ])
    // The switched team already has p9 on AllFantasy; the mirrored team has nothing yet.
    h.rrpFindMany.mockImplementation(async (args: { where: { rosterId: unknown } }) => {
      const r = args.where.rosterId as string | { in: string[] }
      const ids = typeof r === 'string' ? [r] : r.in
      return ids.includes('rr-1') ? [{ playerId: 'p9', rosterId: 'rr-1', acquisitionType: 'waiver' }] : []
    })
  })

  const createdOn = (rosterId: string) =>
    h.rrpCreate.mock.calls.map((c) => c[0].data).filter((d) => d.rosterId === rosterId).map((d) => d.playerId)

  it('official league: the team still on the old platform does not get the player, and the commissioner is told', async () => {
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'sleeper', settings: settings(true) })

    const result = await materializeRedraftRosterPlayersForLeague('L1')

    expect(createdOn('rr-2')).toEqual(['p1'])
    expect(createdOn('rr-1')).toEqual([])
    expect(result.playersKeptOnSwitchedTeam).toBe(1)
    expect(h.tellCommissioner).toHaveBeenCalledTimes(1)
    expect(h.tellCommissioner.mock.calls[0][1]).toEqual([
      expect.objectContaining({ playerId: 'p9', platformRedraftRosterId: 'rr-2', allFantasyRedraftRosterId: 'rr-1' }),
    ])
  })

  it('control, not official: the copy writes both players as before and tells nobody', async () => {
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform: 'sleeper', settings: settings(false) })

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(createdOn('rr-2')).toEqual(['p1', 'p9'])
    expect(h.tellCommissioner).not.toHaveBeenCalled()
  })
})

describe('🛑 two runs at once never give a roster the same player twice', () => {
  /*
   * THE REGRESSION (2026-11-29). Production held 33 imported players with TWO live rows on the same
   * roster across 18 leagues, each pair created 2-951 ms apart: two materializer runs on one league,
   * both reading the roster before either had written, both creating. Nothing in the schema stops it.
   */
  it('creates each missing player once when two runs overlap on a stale read', async () => {
    // A tiny live-row store: what the in-transaction re-check reads and the create writes.
    const live = new Set<string>()
    h.liveRows.mockImplementation(async ({ where }) =>
      where.playerId.in.filter((id: string) => live.has(`${where.rosterId}:${id}`))
        .map((playerId: string) => ({ playerId })))
    h.rrpCreate.mockImplementation(async ({ data }: { data: { rosterId: string; playerId: string } }) => {
      live.add(`${data.rosterId}:${data.playerId}`)
      return {}
    })
    // Both runs read the roster BEFORE either writes: the stale read that produced the duplicates.
    h.rrpFindMany.mockResolvedValue([])
    h.rosterFindMany.mockResolvedValue([roster()])

    const [a, b] = await Promise.all([
      materializeRedraftRosterPlayersForLeague('L1'),
      materializeRedraftRosterPlayersForLeague('L1'),
    ])

    expect(h.rrpCreate).toHaveBeenCalledTimes(2) // p1 and p2, once each
    expect(h.rrpCreate.mock.calls.map(([{ data }]) => data.playerId).sort()).toEqual(['p1', 'p2'])
    expect(a.playersCreated + b.playersCreated).toBe(2)
    expect(a.playersAlreadyPresent + b.playersAlreadyPresent).toBe(2)
  })

  it('takes the lock on the (roster, player) pair before re-checking', async () => {
    h.rosterFindMany.mockResolvedValue([roster()])

    await materializeRedraftRosterPlayersForLeague('L1')

    expect(h.executeRaw).toHaveBeenCalledTimes(1)
    const [strings, rosterId, playerId] = h.executeRaw.mock.calls[0]
    expect((strings as string[]).join('?')).toContain('pg_advisory_xact_lock')
    expect([rosterId, JSON.parse(playerId)]).toEqual(['rr-a', ['p1', 'p2']])
    expect(strings.join('?')).toContain('ORDER BY lock_key')
    expect(h.liveRows.mock.calls[0][0].where.droppedAt).toBeNull()
    expect(h.bulkInsert).toHaveBeenCalledTimes(1)
    expect(h.executeRaw.mock.invocationCallOrder[0]).toBeLessThan(h.liveRows.mock.invocationCallOrder[0])
  })

  it('bounds transaction sizes and skips players added during the stale read', async () => {
    const players = Array.from({ length: 130 }, (_, i) => 'p' + i)
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players } })])
    h.liveRows.mockResolvedValueOnce([{ playerId: 'p3' }])
    const result = await materializeRedraftRosterPlayersForLeague('L1')
    expect(h.bulkInsert.mock.calls.map(([arg]) => arg.data.length)).toEqual([63, 64, 2])
    expect(h.executeRaw).toHaveBeenCalledTimes(3)
    expect(result.playersCreated).toBe(129)
    expect(result.playersAlreadyPresent).toBe(1)
  })

  it('🛑 keeps roster order: increasing addedAt in roster order, across chunks', async () => {
    // The runtimes read `orderBy: { addedAt: 'asc' }`; one shared default per insert would scramble a roster.
    const players = ['p9', 'p1', 'p5', ...Array.from({ length: 70 }, (_, i) => 'q' + i)]
    h.rosterFindMany.mockResolvedValue([roster({ playerData: { players } })])

    await materializeRedraftRosterPlayersForLeague('L1')

    const rows = h.rrpCreate.mock.calls.map(([{ data }]) => data as { playerId: string; addedAt: Date })
    expect(rows).toHaveLength(73)
    expect(rows.slice(0, 3).map((r) => r.playerId)).toEqual(['p9', 'p1', 'p5'])
    const times = rows.map((r) => r.addedAt.getTime())
    for (let i = 1; i < times.length; i += 1) expect(times[i]).toBeGreaterThan(times[i - 1])
  })
})

describe('initial Sleeper projection', () => {
  const teams = Array.from({ length: 7 }, (_, i) =>
    roster({ id: 'team-' + i, redraftRosterId: 'rr-' + i, platformUserId: 'owner-' + i }))

  it.each([
    ['fresh', true, 'sleeper', false, 3],
    ['refresh', false, 'sleeper', false, 1],
    ['other provider', true, 'fantrax', false, 1],
    ['shared link', true, 'sleeper', true, 1],
  ] as const)('bounds concurrent reads for %s', async (_, freshSleeperSeason, platform, shared, expected) => {
    h.leagueFindUnique.mockResolvedValue({ sport: 'NFL', platform })
    h.rosterFindMany.mockResolvedValue(shared ? [...teams, teams[0]] : teams)
    let active = 0
    let peak = 0
    h.rrpFindMany.mockImplementation(async () => {
      peak = Math.max(peak, ++active)
      await Promise.resolve()
      active--
      return []
    })
    const result = await materializeRedraftRosterPlayersForLeague('L1', { freshSleeperSeason })
    expect(peak).toBe(expected)
    expect(result.rostersLinked).toBe(shared ? 8 : 7)
    if (!shared) expect(result.playersCreated).toBe(14)
  })

  it('drains the current group and stops before starting more work on failure', async () => {
    h.rosterFindMany.mockResolvedValue(teams)
    h.rrpFindMany.mockRejectedValueOnce(new Error('read failed'))
    await expect(materializeRedraftRosterPlayersForLeague('L1', { freshSleeperSeason: true }))
      .rejects.toThrow('read failed')
    expect(h.rrpFindMany).toHaveBeenCalledTimes(3)
    expect(h.bulkInsert).toHaveBeenCalledTimes(2)
  })
})
