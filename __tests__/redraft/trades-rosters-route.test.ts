/**
 * Regression lock for the new member-gated roster-listing endpoint that powers the native trade
 * proposal UI. `/api/league/roster?userId=` only lets the league owner view another manager's
 * roster, which would silently block a regular member from building a trade with a teammate who
 * isn't the commissioner. This endpoint is gated by `assertLeagueMember` instead — the same check
 * every other trade action route already uses — since roster composition isn't sensitive within a
 * league (it's already visible on the Matchups tab).
 */
import { FANTASYCALC_CHART_MAX_AGE_MS } from '@/lib/fantasycalc-refresh-rule'
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'

const getServerSession = vi.fn()
const assertLeagueMember = vi.fn()
const findManyRoster = vi.fn()
const findUniqueLeague = vi.fn()
const findManyAppUser = vi.fn()
const findManyLeagueTeam = vi.fn()
const findFirstLeagueTeam = vi.fn()
const findUniqueUserProfile = vi.fn()
const findManySportsPlayer = vi.fn()
const getFantasyCalcValues = vi.fn()
/**
 * The pick rows a real DYNASTY FantasyCalc chart carries (2027–2029, rounds 1–2). A redraft chart —
 * what guillotine, survivor and zombie leagues price on — carries none, and since 2026-09-28 a pick
 * with no chart row is UNPRICED rather than priced on the formula curve.
 */
const DYNASTY_PICK_ROWS = [2027, 2028, 2029].flatMap((season, i) => [
  { player: { name: `${season} Round 1`, position: 'PICK' }, value: 3000 - i * 200 },
  { player: { name: `${season} Round 2`, position: 'PICK' }, value: 1500 - i * 100 },
])
// Where each team's next-draft picks are projected to land. Null unless a test says otherwise.
const pickSlots = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('@/lib/trade-value-console/leagueTradePricing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/trade-value-console/leagueTradePricing')>()),
  loadPickSlotProjection: async () => pickSlots.current,
}))
const metricRows = vi.fn()
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({ loadLeaguePlayerMetrics: (...args: unknown[]) => metricRows(...args) }))
const leagueRows = (values: Record<string, number>, weekly: Record<string, number> = {}) => ({
  sport: 'NFL', season: 2026, week: 4, unit: 'fantasy points',
  rows: [...new Set([...Object.keys(values), ...Object.keys(weekly)])].map(id =>
    ({ rosterPlayerId: id, tradeValue: values[id] ?? null, weekly: weekly[id] ?? null })),
})
beforeEach(() => { metricRows.mockResolvedValue(leagueRows({})) })
const loadLeagueValues = vi.fn()
vi.mock('@/lib/league-values/leagueTradeValues', () => ({
  loadLeagueTradeValues: (...args: unknown[]) => loadLeagueValues(...args),
}))
const resolveTeamByeWeeks = vi.fn()
const resolveProviderPlayers = vi.fn()
const findManyFuturePick = vi.fn()
const groupByDraftFact = vi.fn()
const findFirstRedraftSeason = vi.fn()
const findFirstDraftSession = vi.fn()
const findUniqueDynastyConfig = vi.fn()

/*
 * The projection reads, PASSED THROUGH to the real module unless a test sets an override — so every
 * case above behaves exactly as it did before this mock existed, and only the AF case injects rows.
 */
const projOverride = vi.hoisted(() => ({
  week: null as null | { season: string; week: number },
  provider: null as null | Map<string, unknown>,
  engine: null as null | Map<string, unknown>,
}))
vi.mock('@/lib/core-app/playerProjections', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/core-app/playerProjections')>()
  return {
    ...actual,
    latestProjectionWeek: async () => projOverride.week ?? actual.latestProjectionWeek(),
    lookupProjections: async (...a: Parameters<typeof actual.lookupProjections>) =>
      (projOverride.provider as Awaited<ReturnType<typeof actual.lookupProjections>> | null) ?? actual.lookupProjections(...a),
    lookupAfEngineProjections: async (...a: Parameters<typeof actual.lookupAfEngineProjections>) =>
      (projOverride.engine as Awaited<ReturnType<typeof actual.lookupAfEngineProjections>> | null) ?? actual.lookupAfEngineProjections(...a),
  }
})
vi.mock('next-auth', () => ({ getServerSession: (...args: unknown[]) => getServerSession(...args) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
/*
 * ⚠ THE ROUTE READS `prisma.league` NOW, AND THE MOCK ONLY HAD `roster`. The
 * season lookup that decides rookie-vs-future on a draft pick was added to the
 * handler and this fake was not extended, so every call landed on undefined —
 * "Cannot read properties of undefined (reading 'findUnique')" — before a single
 * assertion ran. Stubbing the model rather than the whole call keeps the route's
 * own `.catch(() => null)` fallback exercised.
 */
vi.mock('@/lib/prisma', () => ({
  prisma: {
    roster: { findMany: (...args: unknown[]) => findManyRoster(...args) },
    league: { findUnique: (...args: unknown[]) => findUniqueLeague(...args) },
    appUser: { findMany: (...args: unknown[]) => findManyAppUser(...args) },
    leagueTeam: {
      findMany: (...args: unknown[]) => findManyLeagueTeam(...args),
      findFirst: (...args: unknown[]) => findFirstLeagueTeam(...args),
    },
    userProfile: { findUnique: (...args: unknown[]) => findUniqueUserProfile(...args) },
    /*
     * 🛑 THE DELEGATE THE SHARED RESOLVER READS. Absent, `prisma.sportsPlayer.findMany`
     * throws a synchronous TypeError that no `.catch` converts, because the property access
     * happens before any promise exists.
     */
    sportsPlayer: { findMany: (...args: unknown[]) => findManySportsPlayer(...args) },
    // The imported-league pick inventory: stored traded picks and the league's draft history.
    futureDraftPick: { findMany: (...args: unknown[]) => findManyFuturePick(...args) },
    draftFact: { groupBy: (...args: unknown[]) => groupByDraftFact(...args) },
    // The native dynasty pick inventory: its newest season, any open draft, its rookie rounds.
    redraftSeason: { findFirst: (...args: unknown[]) => findFirstRedraftSeason(...args) },
    draftSession: { findFirst: (...args: unknown[]) => findFirstDraftSession(...args) },
    dynastyLeagueConfig: { findUnique: (...args: unknown[]) => findUniqueDynastyConfig(...args) },
  },
}))
/*
 * The derivation has its own suite (`__tests__/schedule/teamByeWeeks.test.ts`), which owns the
 * 2099 guard, the regular-season filter and the canonical-abbreviation check. What matters HERE is
 * only that the route asks for it once and puts the answer on the right player.
 *
 * `byeForTeam` is NOT mocked — it is pure, and it is the half that decides a player with no team
 * gets null rather than someone else's week.
 */
vi.mock('@/lib/schedule/teamByeWeeks', async () => {
  const actual = await vi.importActual<typeof import('@/lib/schedule/teamByeWeeks')>('@/lib/schedule/teamByeWeeks')
  return { ...actual, resolveTeamByeWeeks: (...args: unknown[]) => resolveTeamByeWeeks(...args) }
})
vi.mock('@/lib/league/league-access', () => ({
  assertLeagueMember: (...args: unknown[]) => assertLeagueMember(...args),
}))
/*
 * Values come from the DB-first FantasyCalc snapshot. Mocked so these tests assert the ROUTE's
 * plumbing — that a miss stays null and a hit reaches the wire — without depending on a cached
 * valuation table that is empty in test and would make every value null for the wrong reason.
 */
vi.mock('@/lib/fantasycalc-db', () => ({
  getFantasyCalcValuesDbFirst: async (...args: unknown[]) => {
    const result = await getFantasyCalcValues(...args)
    if (Array.isArray(result)) return result
    return [...(result ?? new Map()).entries()].map(([name, entry]) => ({
      player: { name, position: entry.position ?? 'UNKNOWN', sleeperId: entry.sleeperId ?? null,
        maybeTeam: entry.team ?? null }, value: entry.value, overallRank: 100,
    }))
  },
}))
vi.mock('@/lib/player-identity/resolveProviderRosterPlayers', () => ({
  resolveProviderRosterPlayers: (...args: unknown[]) => resolveProviderPlayers(...args),
}))

/*
 * The history read has its own suite (`__tests__/trades/partner-history.test.ts`). Here it is a spy,
 * defaulting to "not on file", so the route's plumbing — what it passes and what it does with a
 * failure — is what these tests pin.
 */
const loadLeagueTradeHistory = vi.fn()
vi.mock('@/lib/trade-intel/partnerHistory', () => ({
  loadLeagueTradeHistory: (...args: unknown[]) => loadLeagueTradeHistory(...args),
}))

/*
 * Trade depth (AF Pro, lib/core-app/coreDepthAccess.ts). Open unless a test locks it, so every other
 * case here asserts what a plan holder — or anyone before launch — receives, whatever today's date.
 */
const tradeDepthLocked = vi.hoisted(() => ({ current: false }))
vi.mock('@/lib/core-app/corePaywall', async () => {
  const { decideCoreDepth } = await vi.importActual<typeof import('@/lib/core-app/coreDepthAccess')>(
    '@/lib/core-app/coreDepthAccess',
  )
  return {
    resolveCoreDepth: vi.fn(async (_u: unknown, depth: 'trade_depth') =>
      decideCoreDepth(depth, {
        live: true,
        startsAt: new Date('2026-10-15T04:00:00.000Z'),
        hasPlan: !tradeDepthLocked.current,
      }),
    ),
  }
})

import { GET } from '@/app/api/leagues/[leagueId]/trades/rosters/route'

function ctx(leagueId: string) {
  return { params: Promise.resolve({ leagueId }) }
}

describe('GET /api/leagues/[leagueId]/trades/rosters', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'user-a' } })
    /* Any real season will do here: these tests assert roster contents and the
       player-id fallback, not pick labelling. */
    findUniqueLeague.mockResolvedValue({ sport: 'NFL', season: 2026 })
    /* Empty is the honest default: these tests are about rosters, and the route
       must degrade to raw ids rather than depending on display-name lookups. */
    findManyAppUser.mockResolvedValue([])
    findManyLeagueTeam.mockResolvedValue([])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    getFantasyCalcValues.mockResolvedValue(new Map())
    loadLeagueValues.mockResolvedValue({ byNameLower: new Map() })
    resolveTeamByeWeeks.mockResolvedValue(new Map())
    resolveProviderPlayers.mockResolvedValue(new Map())
  })

  it('rejects a non-member (403), matching every other trade route\'s access gate', async () => {
    assertLeagueMember.mockResolvedValue({ ok: false, status: 403 })
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    expect(res.status).toBe(403)
  })

  it.each([
    { platform: 'allfantasy', leagueVariant: 'pirate', name: 'The Harbor' },
    { platform: 'sleeper', name: 'Pirate League!' },
    { platform: 'sleeper', name: 'Pirate League!', settings: { leagueTypeConfirmation: { type: 'redraft' } } },
  ])('returns the Pirate mode to the composer for $platform', async league => {
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({ ...league, sport: 'NFL', season: 2026, leagueType: 'redraft' })
    findFirstRedraftSeason.mockResolvedValue(null)
    findManyRoster.mockResolvedValue([
      { id: 'mine', platformUserId: 'user-a', playerData: { players: ['p1'] } },
      { id: 'theirs', platformUserId: 'user-b', playerData: { players: ['p2'] } },
    ])
    findManySportsPlayer.mockResolvedValue([])
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.pirateTrade).toEqual({ keeper: false, protectedOnly: false, disabled: false })
    expect(body.rosters.map((row: { picks: unknown[] }) => row.picks)).toEqual([[], []])
  })

  it('prices a defender from this league even when the offensive market has no match', async () => {
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', platformLeagueId: 'provider-league' })
    findManyRoster.mockResolvedValue([{ id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1'] } }])
    findManySportsPlayer.mockResolvedValue([{ sleeperId: 'p1', name: 'Stud Backer', position: 'LB', sport: 'NFL', source: 'sleeper' }])
    loadLeagueValues.mockResolvedValue({ byNameLower: new Map(), bySleeperId: new Map([
      ['p1', { value: 875, position: 'LB', basis: 'idp-vorp' }],
    ]) })
    metricRows.mockResolvedValue({ ...leagueRows({}), rosterTradeQuotes: { p1: { value: 875 } } })
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = await res.json()
    expect(body.rosters[0].players[0]).toMatchObject({ value: 875, unpricedReason: null })
    expect(metricRows).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'league-1', rosterIds: ['p1'] }))
  })

  it('returns every roster in the league (not just the owner\'s) for a real league member', async () => {
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1', 'p2'] } },
      { id: 'roster-b', platformUserId: 'user-b', playerData: { players: ['p3'] } },
    ])
    findManySportsPlayer.mockResolvedValue([])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<{ rosterId: string; platformUserId: string; players: Array<{ id: string }> }> }

    expect(res.status).toBe(200)
    expect(body.rosters).toHaveLength(2)
    expect(body.rosters.map((r) => r.rosterId)).toEqual(['roster-a', 'roster-b'])
    expect(body.rosters[0].players.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(body.rosters[1].players.map((p) => p.id)).toEqual(['p3'])
  })

  it('resolves ESPN roster ids through the ESPN identity namespace and keeps the headshot', async () => {
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'espn' })
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['4362628'] }, faabRemaining: null },
    ])
    resolveProviderPlayers.mockResolvedValue(new Map([
      ['4362628', { name: 'Example Player', position: 'WR', team: 'WAS', imageUrl: 'https://img/player.png', sport: 'NFL' }],
    ]))

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const player = ((await res.json()) as { rosters: Array<{ players: Array<Record<string, unknown>> }> }).rosters[0]!.players[0]!

    expect(resolveProviderPlayers).toHaveBeenCalledWith('espn', ['4362628'], 'NFL')
    expect(player).toMatchObject({ name: 'Example Player', position: 'WR', team: 'WAS', imageUrl: 'https://img/player.png' })
    expect(player.name).not.toBe('4362628')
  })

  it('🛑 resolves every roster in ONE query, not one query per roster', async () => {
    /*
     * 🛑 THE N+1 BEHIND "the assets load in slow". `resolveSleeperRosterPlayers` sat INSIDE the
     * per-roster map, so a twelve-team league fired TWELVE concurrent `sportsPlayer.findMany`
     * queries — each an IN-list of ~15 ids against a ~42,000-row table — to answer one question.
     *
     * ⚠ COUNTS THE DB CALL, NOT THE RESOLVER. Asserting on a mocked resolver would pass if
     * someone reintroduced a second query by another route; `prisma.sportsPlayer.findMany` is the
     * thing that actually costs a round trip.
     */
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      { id: 'r1', platformUserId: 'u1', playerData: { players: ['p1', 'p2'] } },
      { id: 'r2', platformUserId: 'u2', playerData: { players: ['p3', 'p4'] } },
      { id: 'r3', platformUserId: 'u3', playerData: { players: ['p5'] } },
    ])
    findManySportsPlayer.mockResolvedValue([])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    expect(res.status).toBe(200)

    /* Three rosters, five players, ONE query. */
    expect(findManySportsPlayer).toHaveBeenCalledTimes(1)

    /* And it asked about all five in that one call, rather than quietly dropping four. */
    const arg = findManySportsPlayer.mock.calls[0]?.[0] as { where?: unknown }
    expect(JSON.stringify(arg)).toContain('p5')
    expect(JSON.stringify(arg)).toContain('p1')
  })

  it('falls back to raw player ids as the name when enrichment fails (matches the placeholder convention used elsewhere)', async () => {
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([{ id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['synthetic-id-1'] } }])
    findManySportsPlayer.mockRejectedValue(new Error('provider down'))

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<{ players: Array<{ id: string; name: string }> }> }
    /*
     * ⚠ THE FALLBACK MUST CARRY EVERY FIELD, NOT A NARROWER OBJECT. The picker renders a headshot
     * slot, a team logo, a bye week, an injury chip and a stock mark from this shape; a fallback
     * that omitted them would make the enrichment failure a RENDER failure too, on a row that
     * should simply show a name and blanks. Asserted exactly rather than with toMatchObject for
     * that reason — a missing key here is the bug, and toMatchObject would pass over it.
     *
     * 🛑 AND THE STRICTNESS EARNED ITSELF: adding `stock`/`stockDelta` to the response turned this
     * red, which is exactly the job. Extend the expectation when the shape genuinely grows; do
     * NOT relax it to toMatchObject to make a real shape change stop reporting.
     */
    expect(body.rosters[0].players).toEqual([
      {
        id: 'synthetic-id-1',
        name: 'synthetic-id-1',
        /* No lineup on this roster, so no spot is claimed. */
        slot: null,
        position: null,
        team: null,
        imageUrl: null,
        byeWeek: null,
        injuryStatus: null,
        /* Enrichment failed, so nothing was measured — null, never a 'flat' arrow. */
        stock: null,
        stockDelta: null,
        value: null,
        weeklyProjection: null,
        /* Nothing resolved, so the honest reason is that we could not tell who this is. */
        unpricedReason: expect.objectContaining({ code: 'unidentified' }),
      },
    ])
  })
})

describe('🛑 the payload the picker renders from', () => {
  /*
   * WHY THIS EXISTS. The enrichment (once `getNormalizedPlayerData`, now the shared Sleeper
   * resolver) already returned
   * team, headshot, bye week and injury status, and this route kept only `{ id, name, position }`.
   * That single narrowing is why the asset picker had to be a search box: there was nothing on the
   * wire to render as a browsable roster. These assert the fields survive the trip, because the
   * failure mode is silent — the UI just looks sparse, and no test noticed for as long as the
   * narrowing existed.
   */
  beforeEach(() => {
    getServerSession.mockResolvedValue({ user: { id: 'u1' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({ sport: 'NFL', season: 2026 })
    findManyAppUser.mockResolvedValue([])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    getFantasyCalcValues.mockResolvedValue(new Map())
  })

  it('says which players start, sit, are on injured reserve or on the taxi squad (2026-12-23)', async () => {
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([{ id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['1', '2', '3', '4'], starters: ['1'], reserve: ['3'], taxi: ['4'] } }])
    findManySportsPlayer.mockResolvedValue([])
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<{ players: Array<{ id: string; slot: string | null }> }> }
    expect(Object.fromEntries(body.rosters[0]!.players.map((p) => [p.id, p.slot]))).toEqual({ 1: 'starter', 2: 'bench', 3: 'ir', 4: 'taxi' })
  })

  it('carries team, headshot, bye week and injury status through to the wire', async () => {
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1'] }, faabRemaining: 73 },
    ])
    findManyLeagueTeam.mockResolvedValue([
      { platformUserId: 'user-a', teamName: 'Dynasty Dogs', externalId: '4', avatarUrl: 'https://x/a.png', wins: 6, losses: 2, ties: 0 },
    ])
    /*
     * ⚠ NESTED UNDER `unified`, WHICH IS THE SHAPE THE SERIALIZER ACTUALLY READS. A flat fixture
     * silently yields nulls for every field — the serializer finds nothing and returns its
     * fallbacks, so the assertion fails against a plausible-looking payload rather than an error.
     * `byeWeek` sits on the entry itself, not under `unified`; the serializer reads them from
     * different levels and a fixture that guesses one shape for both proves nothing.
     */
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: 'p1', name: 'Perry Vance', position: 'WR', team: 'GB', imageUrl: 'https://x/p1.png', sport: 'NFL', source: 'sleeper' },
    ])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<Record<string, unknown>> }
    const roster = body.rosters[0]!
    const player = (roster.players as Array<Record<string, unknown>>)[0]!

    expect(player.team).toBe('GB')
    expect(player.imageUrl).toBe('https://x/p1.png')
    /*
     * ⚠ WAS `toBe(10)`. `SportsPlayer` has no `byeWeek` column, so this route cannot supply one
     * and asserting a number here would pin a value nothing can produce. The gap is real and
     * the picker renders the chip blank; see the route comment.
     */
    expect(player.byeWeek).toBeNull()
    /*
     * ⚠ WAS `toBe('Q')`. `SportsPlayer` carries `status` — roster/active state — and no game
     * designation, so this route cannot supply one. It was already null for all 241 players
     * on the measured league, because the previous source returned nothing either, so this
     * is a gap being stated rather than a capability being lost. The picker renders the chip
     * when a value exists; nothing currently writes one.
     */
    expect(player.injuryStatus).toBeNull()
  })

  it('carries the manager avatar, record and FAAB', async () => {
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: [] }, faabRemaining: 73 },
    ])
    findManyLeagueTeam.mockResolvedValue([
      { platformUserId: 'user-a', teamName: 'Dynasty Dogs', externalId: '4', avatarUrl: 'https://x/a.png', wins: 6, losses: 2, ties: 1 },
    ])
    findManySportsPlayer.mockResolvedValue([])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const roster = ((await res.json()) as { rosters: Array<Record<string, unknown>> }).rosters[0]!

    expect(roster.avatarUrl).toBe('https://x/a.png')
    expect(roster).toMatchObject({ wins: 6, losses: 2, ties: 1 })
    expect(roster.faabRemaining).toBe(73)
  })

  it('🛑 a 0-0-0 record is reported, not omitted', async () => {
    // Pre-season every team genuinely IS 0-0-0. Treating that as "unknown" and hiding it would
    // make the picker look broken in exactly the month it gets the most use.
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: [] }, faabRemaining: null },
    ])
    findManyLeagueTeam.mockResolvedValue([
      { platformUserId: 'user-a', teamName: 'T', externalId: '4', avatarUrl: null, wins: 0, losses: 0, ties: 0 },
    ])
    findManySportsPlayer.mockResolvedValue([])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const roster = ((await res.json()) as { rosters: Array<Record<string, unknown>> }).rosters[0]!

    expect(roster).toMatchObject({ wins: 0, losses: 0, ties: 0 })
    // Null FAAB means the league tracks none — distinct from $0 available to offer.
    expect(roster.faabRemaining).toBeNull()
  })
})

describe('🛑 the id must never be served as the name', () => {
  it('resolves through the shared Sleeper resolver, and by sleeperId not externalId', async () => {
    /*
     * This route had the SAME bug as the materializer and was fixed separately from it: both turned
     * `Roster.playerData` ids into metadata through `getNormalizedPlayerData`, which returns ZERO
     * rows, and both fell back to `name: id`. Repairing 58,559 database rows did not fix the
     * picker, because the picker is fed by THIS copy. One rule, two implementations.
     *
     * 42,031 of 42,032 numeric ids that exist in both the Sleeper and a provider space are a
     * DIFFERENT PERSON, so the lookup must never reach `externalId` with a bare id.
     */
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['11619'] }, faabRemaining: null },
    ])
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: '11619', name: 'Perry Vance', position: 'WR', team: 'GB', imageUrl: null, sport: 'NFL', source: 'sleeper' },
    ])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<{ players: Array<{ id: string; name: string; position: string | null }> }> }
    const player = body.rosters[0]!.players[0]!

    expect(player.name).toBe('Perry Vance')
    expect(player.name).not.toBe('11619')
    expect(player.position).toBe('WR')

    const where = JSON.stringify(findManySportsPlayer.mock.calls[0][0].where)
    expect(where).toContain('sleeperId')
    const bare = /"externalId":\{"in":\[([^\]]*)\]/.exec(where)
    if (bare) {
      expect(bare[1]).not.toMatch(/"11619"/)
      expect(bare[1]).toContain('sleeper:')
    }
  })
})

describe('🛑 the bye week, which no column supplies', () => {
  it('puts the derived week on the player whose team has it', async () => {
    /*
     * There is no bye-week column anywhere that holds data — `RedraftRosterPlayer.byeWeek` was null
     * for 60,909 of 60,911 rows and `fantasy_players` has none. It is derived from the schedule
     * instead: a team's bye is the regular-season week it has no game.
     */
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1', 'p2'] }, faabRemaining: null },
    ])
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: 'p1', name: 'Perry Vance', position: 'WR', team: 'GB', imageUrl: null, sport: 'NFL', source: 'sleeper' },
      { sleeperId: 'p2', name: 'Free Agent', position: 'RB', team: null, imageUrl: null, sport: 'NFL', source: 'sleeper' },
    ])
    resolveTeamByeWeeks.mockResolvedValue(new Map([['GB', 11]]))

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const players = ((await res.json()) as { rosters: Array<{ players: Array<Record<string, unknown>> }> }).rosters[0]!.players

    expect(players[0]!.byeWeek).toBe(11)
    /*
     * 🛑 AND A PLAYER WITH NO TEAM GETS NULL, NOT A WEEK. 9 of 214 players on the measured league
     * carry `team = null` — free agents, the same names that carry no dynasty value. Inventing a
     * bye for them would be a fact a manager plans around.
     */
    expect(players[1]!.byeWeek).toBeNull()
  })

  it('derives once for the whole request, not once per player', async () => {
    // The bye is a property of the TEAM; 32 rows answer it for every player on every roster.
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1', 'p2'] }, faabRemaining: null },
      { id: 'roster-b', platformUserId: 'user-b', playerData: { players: ['p3'] }, faabRemaining: null },
    ])
    findManySportsPlayer.mockResolvedValue([])
    resolveTeamByeWeeks.mockResolvedValue(new Map())
    /*
     * ⚠ CLEARED HERE, NOT IN `beforeEach`. Call counts accumulate across this file, and the raw
     * count read 7 — one per preceding test — which is a count answering a different question.
     * `mockClear` drops the calls and keeps the resolved value.
     */
    resolveTeamByeWeeks.mockClear()

    await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))

    expect(resolveTeamByeWeeks).toHaveBeenCalledTimes(1)
  })
})

describe('🛑 draft picks carry a value, in the players\' own units', () => {
  it('prices a pick off the league chart instead of returning nothing', async () => {
    // A 2027 pick is a FUTURE pick: a redraft league no longer offers it (redraftDraftPicks.ts), so
    // these pricing cases run on a dynasty league, where it is still listed.
    findUniqueLeague.mockResolvedValue({ sport: 'NFL', season: 2026, leagueType: 'dynasty' })
    /*
     * Guap's report: "the draft pick has no shown value". The route built picks as
     * `{ ...p, itemType }` with no `value` at all, so the builder rendered an em dash and reported
     * "1 unpriced" on a side holding a first-round pick — a total understated by a whole pick.
     * A dynasty chart carries the pick, so it shows that value (2026-09-28: no longer the curve).
     */
    getFantasyCalcValues.mockResolvedValue(DYNASTY_PICK_ROWS)
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      {
        id: 'roster-a',
        platformUserId: 'user-a',
        faabRemaining: null,
        // ⚠ AN `id` IS REQUIRED: `listProposablePicks` drops a pick with no stored id, because the
        // trade engine matches a pick by that id and an offer would have nothing to point at.
        playerData: { players: [], draftPicks: [{ id: 'p2027r1', season: 2027, round: 1 }] },
      },
    ])
    findManySportsPlayer.mockResolvedValue([])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const picks = ((await res.json()) as { rosters: Array<{ picks: Array<Record<string, unknown>> }> }).rosters[0]!.picks

    expect(picks.length).toBeGreaterThan(0)
    expect(picks[0]!.value).toBe(3000)
  })

  it('🛑 a pick the chart has no market for is null WITH the reason — not the formula curve, not "could not be loaded"', async () => {
    // A 2027 pick is a FUTURE pick: a redraft league no longer offers it (redraftDraftPicks.ts), so
    // these pricing cases run on a dynasty league, where it is still listed.
    findUniqueLeague.mockResolvedValue({ sport: 'NFL', season: 2026, leagueType: 'dynasty' })
    // A redraft chart (guillotine, survivor, zombie) carries no pick rows. The curve priced a 2027 1st
    // at 7,360 against FantasyCalc's ~2,900 (trade price coverage audit, 2026-09-28).
    getFantasyCalcValues.mockResolvedValue([{ player: { name: 'Some Receiver', position: 'WR', sleeperId: 'x' }, value: 3000 }])
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', faabRemaining: null,
        playerData: { players: [], draftPicks: [{ id: 'p2027r1', season: 2027, round: 1 }] } },
    ])
    findManySportsPlayer.mockResolvedValue([])
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const pick = ((await res.json()) as { rosters: Array<{ picks: Array<Record<string, unknown>> }> }).rosters[0]!.picks[0]!
    expect(pick.value).toBeNull()
    expect(pick.unpricedReason).toMatchObject({ code: 'no_pick_market', label: "No market value for a 2027 round 1 pick in this league's format" })
  })

  it('🛑 a pick with no round stays NULL, never 0', async () => {
    /*
     * Same contract as an unpriced player. A 0 reads as a worthless asset; null is why the verdict
     * declines to judge. The curve cannot place a pick with no round, so it must not pretend to.
     */
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyRoster.mockResolvedValue([
      {
        id: 'roster-a',
        platformUserId: 'user-a',
        faabRemaining: null,
        playerData: { players: [], draftPicks: [{ id: 'p-noround', season: 2027, round: null }] },
      },
    ])
    findManySportsPlayer.mockResolvedValue([])

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const picks = ((await res.json()) as { rosters: Array<{ picks: Array<Record<string, unknown>> }> }).rosters[0]!.picks

    for (const pk of picks) expect(pk.value).toBeNull()
  })
})

describe('🛑 market value on the roster rows', () => {
  beforeEach(() => {
    /*
     * FIRST, and the reason is the assertion below. "resolves the whole league in ONE call" counts
     * invocations, and without a clear the count accumulates across every earlier test in this
     * describe — it read 4 for a route that calls it once. A call-count assertion on a shared mock
     * is only meaningful against a known-zero start.
     */
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'u1' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({ sport: 'NFL', season: 2026 })
    findManyAppUser.mockResolvedValue([])
    findManyLeagueTeam.mockResolvedValue([])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1', 'p2'] }, faabRemaining: null },
    ])
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: 'p1', name: 'Perry Vance', position: 'WR', team: null, imageUrl: null, sport: 'NFL', source: 'sleeper' },
      { sleeperId: 'p2', name: 'Nobody Onboard', position: 'RB', team: null, imageUrl: null, sport: 'NFL', source: 'sleeper' },
    ])
  })

  it('attaches the value and leaves a miss NULL, not 0', async () => {
    /*
     * The distinction the whole verdict rests on. A 0 reads as a worthless player; null means the
     * engine has no price, which is exactly what makes it decline to judge a deal. Collapsing them
     * here would hide the reason downstream.
     */
    metricRows.mockResolvedValue(leagueRows({ p1: 6552 }))
    getFantasyCalcValues.mockResolvedValue(new Map([['perry vance', { value: 6552 }]]))

    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const players = ((await res.json()) as { rosters: Array<{ players: Array<Record<string, unknown>> }> }).rosters[0]!.players

    expect(players[0]!.value).toBe(6552)
    expect(players[1]!.value).toBeNull()
  })

  it('🛑 a player AllFantasy has too few recent trades for shows the chart price his grade will use', async () => {
    metricRows.mockResolvedValue(leagueRows({ p1: 1801 }))
    getFantasyCalcValues.mockResolvedValue([
      { player: { name: 'Perry Vance', position: 'WR', sleeperId: 'p1' }, value: 1700 },
      { player: { name: 'Nobody Onboard', position: 'RB', sleeperId: 'p2' }, value: 940 },
    ])
    const load = async () => ((await (await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))).json()) as
      { rosters: Array<{ players: Array<Record<string, unknown>> }> }).rosters[0]!.players
    const players = await load()
    expect(players[0]!.value).toBe(1801) // his AllFantasy price wins
    expect(players[1]).toMatchObject({ value: 940, unpricedReason: null })
    // [control] a chart row for another position is not him.
    getFantasyCalcValues.mockResolvedValue([{ player: { name: 'Nobody Onboard', position: 'WR', sleeperId: 'p2' }, value: 940 }])
    expect((await load())[1]!.value).toBeNull()
  })

  it('🛑 resolves the whole league in ONE call, not one per roster', async () => {
    /*
     * Every roster draws from the same valuation snapshot. A lookup inside the per-roster loop would
     * read it 12-32 times for one answer, on a request that opens the trade UI.
     */
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1'] }, faabRemaining: null },
      { id: 'roster-b', platformUserId: 'user-b', playerData: { players: ['p2'] }, faabRemaining: null },
    ])
    getFantasyCalcValues.mockResolvedValue(new Map())

    await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))

    expect(metricRows).toHaveBeenCalledTimes(1)
  })

  it('🛑 uses the same settings as player-search, so one player cannot show two values', async () => {
    // The picker renders search results beside roster rows. Different settings would give the same
    // player two numbers on one screen with nothing saying which the engine used.
    findUniqueLeague.mockResolvedValue({
      sport: 'NFL', season: 2026,
      isDynasty: true,
      leagueSize: 12,
      leagueType: 'dynasty',
      settings: { scoring_settings: { rec: 1 }, roster_positions: ['QB', 'RB', 'WR', 'FLEX'] },
    })
    getFantasyCalcValues.mockResolvedValue(new Map())
    await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    expect(metricRows).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'league-1', rosterIds: ['p1', 'p2'] }))
  })

  it('prices roster players from AF and draft picks from their season-specific chart', async () => {
    metricRows.mockResolvedValue(leagueRows({ p1: 1801 }))
    findUniqueLeague.mockResolvedValue({ sport: 'NFL', season: 2026, leagueSize: 12, leagueType: 'dynasty',
      settings: { scoring_settings: { rec: 1 }, roster_positions: ['QB', 'SUPER_FLEX'] } })
    findManyRoster.mockResolvedValue([{ id: 'roster-a', platformUserId: 'user-a',
      playerData: { players: ['p1'], draftPicks: [
        { id: 'pk-2027', season: 2027, round: 2 }, { id: 'pk-2028', season: 2028, round: 2 },
      ] } }])
    getFantasyCalcValues.mockResolvedValue([
      { player: { name: 'Perry Vance', position: 'WR', sleeperId: 'p1' }, value: 1801 },
      { player: { name: '2027 Round 2', position: 'PICK' }, value: 1585 },
      { player: { name: '2028 Round 2', position: 'PICK' }, value: 1200 },
    ])
    const response = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = await response.json()
    expect(body.rosters[0].picks.map((pick: { value: number }) => pick.value)).toEqual([1585, 1200])
    expect(body.rosters[0].players[0].value).toBe(1801)
    expect(body.pickPreviewBook).toMatchObject({ leagueId: 'league-1', values: { '2027:2': 1585, '2028:2': 1200 } })
    expect(getFantasyCalcValues).toHaveBeenCalledExactlyOnceWith(
      { isDynasty: true, numQbs: 2, numTeams: 12, ppr: 1 }, { maxStaleMs: FANTASYCALC_CHART_MAX_AGE_MS })
  })

  it('a valuation outage costs values and nothing else', async () => {
    getFantasyCalcValues.mockRejectedValue(new Error('cache miss'))
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    expect(res.status).toBe(200)
    const players = ((await res.json()) as { rosters: Array<{ players: Array<Record<string, unknown>> }> }).rosters[0]!.players
    expect(players[0]!.name).toBe('Perry Vance')
    expect(players[0]!.value).toBeNull()
  })
})

describe('🛑 an unpriced row says WHY (item #5)', () => {
  /*
   * The picker and the builder showed an em dash and "Unpriced" and nothing else. Measured on
   * staging 2026-09-16, 17.6% of rostered players showed that dash, for six different reasons.
   */
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'u1' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper' })
    loadLeagueValues.mockResolvedValue({ byNameLower: new Map() })
    findManyAppUser.mockResolvedValue([])
    findManyLeagueTeam.mockResolvedValue([])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    resolveTeamByeWeeks.mockResolvedValue(new Map())
    findManyRoster.mockResolvedValue([
      {
        id: 'roster-a',
        platformUserId: 'u1',
        faabRemaining: null,
        playerData: {
          players: ['wr', 'rb', 'lb', 'k', 'PHI', 'ghost'],
          draftPicks: [
            { id: 'pk-r1', season: 2027, round: 1 },
            { id: 'pk-none', season: 2027, round: null },
          ],
        },
      },
    ])
    const row = (sleeperId: string, name: string, position: string) => ({
      sleeperId, name, position, team: null, imageUrl: null, sport: 'NFL', source: 'sleeper',
    })
    // 'ghost' is deliberately absent: an id no player table knows.
    findManySportsPlayer.mockResolvedValue([
      row('wr', 'Perry Vance', 'WR'),
      row('rb', 'Deep Bench', 'RB'),
      row('lb', 'Fred Warner', 'LB'),
      row('k', 'Jake Bates', 'K'),
      row('PHI', 'Philadelphia Eagles', 'DEF'),
    ])
    metricRows.mockResolvedValue(leagueRows({ wr: 6552 }))
    getFantasyCalcValues.mockResolvedValue(new Map([['perry vance', { value: 6552 }]]))
  })

  async function load() {
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const r = ((await res.json()) as {
      rosters: Array<{
        players: Array<{ id: string; name: string; value: number | null; unpricedReason?: { code: string; label: string } | null }>
        picks: Array<{ pickId: string; value: number | null; unpricedReason?: { code: string } | null }>
      }>
    }).rosters[0]!
    const code = (id: string) => r.players.find((p) => p.id === id)?.unpricedReason?.code ?? null
    const pickCode = (id: string) => r.picks.find((p) => p.pickId === id)?.unpricedReason?.code ?? null
    return { r, code, pickCode }
  }

  it('[control] the priced player is priced and carries no reason', async () => {
    const { r, code } = await load()
    expect(r.players.find((p) => p.id === 'wr')?.value).toBe(6552)
    expect(code('wr')).toBeNull()
  })

  it('names the reason for each unpriced player', async () => {
    const { code } = await load()
    expect(code('rb')).toBe('not_on_feed')
    expect(code('lb')).toBe('defender')
    expect(code('k')).toBe('kicker')
    expect(code('PHI')).toBe('team_defense')
    expect(code('ghost')).toBe('unidentified')
  })

  it('carries a sentence, not only a code', async () => {
    const { r } = await load()
    const lb = r.players.find((p) => p.id === 'lb')
    expect(lb?.unpricedReason?.label).toBe('No league-derived defensive value available for this player')
  })

  it('preserves a specific defensive refusal even when the league has no priced defenders', async () => {
    const gap = { code: 'idp_insufficient_sample', label: 'Too few recorded games to estimate a reliable defensive value' }
    loadLeagueValues.mockResolvedValue({ byNameLower: new Map(), unpricedReasonBySleeperId: new Map([['lb', gap], ['ghost', gap]]) })
    metricRows.mockResolvedValue({ ...leagueRows({ wr: 6552 }), rosterTradeQuotes: { lb: { value: null, reason: gap }, ghost: { value: null, reason: gap } } })
    const { r, code } = await load()
    expect(r.players.find((p) => p.id === 'lb')?.unpricedReason).toEqual(gap)
    expect(code('ghost')).toBe('unidentified')
  })

  it('a priced player does not inherit a stale refusal from the diagnostics map', async () => {
    const gap = { code: 'idp_no_history', label: 'No defensive game history on file for this player' }
    loadLeagueValues.mockResolvedValue({ byNameLower: new Map(), unpricedReasonBySleeperId: new Map([['wr', gap]]) })
    metricRows.mockResolvedValue({ ...leagueRows({ wr: 6552 }), rosterTradeQuotes: { wr: { value: 6552, reason: gap } } })
    const { r, code } = await load()
    expect(r.players.find((p) => p.id === 'wr')?.value).toBe(6552)
    expect(code('wr')).toBeNull()
  })

  it('keeps same-name offensive and defensive assets on their own prices', async () => {
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: 'wr', name: 'Justin Jefferson', position: 'WR', team: 'MIN', sport: 'NFL', source: 'sleeper' },
      { sleeperId: 'lb', name: 'Justin Jefferson', position: 'LB', team: 'CLE', sport: 'NFL', source: 'sleeper' },
    ])
    getFantasyCalcValues.mockResolvedValue(new Map([['justin jefferson', { value: 9000, sleeperId: 'wr', position: 'WR' }]]))
    loadLeagueValues.mockResolvedValue({ byNameLower: new Map(), bySleeperId: new Map([
      ['lb', { value: 1200, position: 'LB', basis: 'idp-vorp' }],
    ]) })
    metricRows.mockResolvedValue(leagueRows({ wr: 9000, lb: 1200 }))
    const { r } = await load()
    expect(r.players.find(p => p.id === 'wr')?.value).toBe(9000)
    expect(r.players.find(p => p.id === 'lb')?.value).toBe(1200)
  })

  it('does not fill a defender history gap with a same-name receiver market price', async () => {
    const gap = { code: 'idp_no_history', label: 'No defensive game history on file for this player' }
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: 'lb', name: 'Justin Jefferson', position: 'LB', team: 'CLE', sport: 'NFL', source: 'sleeper' },
    ])
    getFantasyCalcValues.mockResolvedValue(new Map([['justin jefferson', { value: 9000, sleeperId: 'wr', position: 'WR' }]]))
    loadLeagueValues.mockResolvedValue({ byNameLower: new Map(), bySleeperId: new Map(), unpricedReasonBySleeperId: new Map([['lb', gap]]) })
    metricRows.mockResolvedValue({ ...leagueRows({ wr: 9000 }), rosterTradeQuotes: { lb: { value: null, reason: gap } } })
    const { r } = await load()
    expect(r.players.find(p => p.id === 'lb')?.value).toBeNull()
    expect(r.players.find(p => p.id === 'lb')?.unpricedReason).toEqual(gap)
  })

  it('🛑 a feed that did not load is reported as that, not as "not on the feed"', async () => {
    /*
     * Both of the lookup's failure paths return an empty map. A skill player then must not be
     * told he has no market; a defender's reason does not change.
     */
    getFantasyCalcValues.mockResolvedValue(new Map())
    metricRows.mockResolvedValue(null)
    const { code } = await load()
    expect(code('wr')).toBe('feed_unavailable')
    expect(code('rb')).toBe('feed_unavailable')
    expect(code('lb')).toBe('defender')
  })

  it('a thrown lookup reads the same as an empty one', async () => {
    getFantasyCalcValues.mockRejectedValue(new Error('cache miss'))
    metricRows.mockRejectedValue(new Error('AF read failed'))
    const { code } = await load()
    expect(code('wr')).toBe('feed_unavailable')
  })

  it('a college league says the feed has no college values', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NCAAF', platform: 'sleeper' })
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: 'rb', name: 'Deep Bench', position: 'RB', team: null, imageUrl: null, sport: 'NCAAF', source: 'sleeper' },
    ])
    getFantasyCalcValues.mockResolvedValue(new Map())
    metricRows.mockResolvedValue(null)
    const { r, code } = await load()
    // [control] he resolved, so this is not the "unidentified" reason under another name.
    expect(r.players.find((p) => p.id === 'rb')?.name).toBe('Deep Bench')
    expect(code('rb')).toBe('no_feed_for_sport')
  })

  it('a pick with no round says so; a priced pick carries no reason', async () => {
    // A 2027 pick is a FUTURE pick: a redraft league no longer offers it (redraftDraftPicks.ts), so
    // these pricing cases run on a dynasty league, where it is still listed.
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', leagueType: 'dynasty' })
    getFantasyCalcValues.mockResolvedValue(DYNASTY_PICK_ROWS)
    const { pickCode } = await load()
    expect(pickCode('pk-none')).toBe('pick_without_round')
    expect(pickCode('pk-r1')).toBeNull()
  })

  it('a pick with a round but no market row says THAT, not "could not be loaded"', async () => {
    // A 2027 pick is a FUTURE pick: a redraft league no longer offers it (redraftDraftPicks.ts), so
    // these pricing cases run on a dynasty league, where it is still listed.
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', leagueType: 'dynasty' })
    // beforeEach's chart holds one player and no picks — the redraft-chart case.
    const { pickCode } = await load()
    expect(pickCode('pk-r1')).toBe('no_pick_market')
  })
})

describe('partnerRanking (item #8)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'user-a' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findManyAppUser.mockResolvedValue([])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    resolveTeamByeWeeks.mockResolvedValue(new Map())
    findManySportsPlayer.mockResolvedValue([])
    getFantasyCalcValues.mockResolvedValue(new Map())
    loadLeagueTradeHistory.mockResolvedValue(null)
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: [] } },
      { id: 'roster-b', platformUserId: 'user-b', playerData: { players: [] } },
    ])
    findManyLeagueTeam.mockResolvedValue([
      { platformUserId: 'user-a', teamName: 'Mine', externalId: '1', avatarUrl: null, wins: 0, losses: 0, ties: 0 },
      { platformUserId: 'user-b', teamName: 'Theirs', externalId: '0002', avatarUrl: null, wins: 0, losses: 0, ties: 0 },
    ])
  })

  const get = async () => {
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    return (await res.json()) as { rosters: unknown[]; partnerRanking: { partners: Array<{ rosterId: string }>; gaps: string[] } | null }
  }

  it('ranks everyone but the viewer, from the league lineup it read', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', starters: ['QB', 'RB', 'BN'] })
    const body = await get()
    expect(body.partnerRanking?.partners.map((p) => p.rosterId)).toEqual(['roster-b'])
    // The lineup was on file, so the lineup gap is absent; history was not, so its gap is present.
    expect(body.partnerRanking?.gaps.some((g) => /lineup is not on file/.test(g))).toBe(false)
    expect(body.partnerRanking?.gaps).toContain('Trade history is not on file for this league, so past dealing did not count.')
  })

  it('asks for history in Roster.id space, with the provider ids it maps from', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', starters: ['QB'] })
    await get()
    expect(loadLeagueTradeHistory).toHaveBeenCalledWith({
      leagueId: 'league-1',
      viewerRosterId: 'roster-a',
      isNative: false,
      teams: [
        { externalId: '1', rosterId: 'roster-a' },
        { externalId: '0002', rosterId: 'roster-b' },
      ],
    })
  })

  it('marks a native league as native, so zero trades there is a real zero', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'native', starters: ['QB'] })
    await get()
    expect(loadLeagueTradeHistory.mock.calls[0]![0]).toMatchObject({ isNative: true })
  })

  it('🛑 a failing history read costs the history, never the rosters or the ranking', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', starters: ['QB'] })
    loadLeagueTradeHistory.mockRejectedValue(new Error('relation does not exist'))
    const body = await get()
    expect(body.rosters).toHaveLength(2)
    expect(body.partnerRanking?.partners).toHaveLength(1)
    expect(body.partnerRanking?.gaps).toContain('Trade history is not on file for this league, so past dealing did not count.')
  })

  it('🛑 locked (AF Pro): no ranking and no suggested packages — the rosters, the builder, stay', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', starters: ['QB', 'RB', 'BN'] })
    tradeDepthLocked.current = true
    try {
      const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
      const body = (await res.json()) as Record<string, unknown> & { rosters: unknown[] }
      expect(body.rosters).toHaveLength(2)
      expect(body.partnerRanking).toBeNull()
      expect(body.suggestions).toEqual([])
      expect(body.multiTeamSuggestions).toEqual([])
      expect(body.depth).toMatchObject({ unlocked: false, planName: 'AF Pro' })
    } finally {
      tradeDepthLocked.current = false
    }
  })

  it('[control] open: the same league DOES get a ranking — so the lock above is withholding something', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', starters: ['QB', 'RB', 'BN'] })
    const body = await get()
    expect(body.partnerRanking?.partners.map((p) => p.rosterId)).toEqual(['roster-b'])
  })

  it('is null when the viewer has no team here — there is nobody to rank partners FOR', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'stranger' } })
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', starters: ['QB'] })
    const body = await get()
    expect(body.partnerRanking).toBeNull()
    expect(loadLeagueTradeHistory).not.toHaveBeenCalled()
  })
})

describe('🛑 an imported league lists its real draft picks', () => {
  /*
   * The picker listed picks only from `Roster.playerData`, which held none in any staging league;
   * an imported league's picks live in `future_draft_picks`, and only the TRADED ones do. The route
   * now rebuilds the upcoming drafts: every team's own picks, moved where a stored trade says so.
   */
  const team = (id: string, externalId: string, platformUserId: string, teamName: string) => ({
    id, externalId, platformUserId, claimedByUserId: null, teamName,
    avatarUrl: null, wins: 0, losses: 0, ties: 0,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'u1' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({
      season: 2026, sport: 'NFL', platform: 'sleeper', isDynasty: true, starters: null,
      settings: { status: 'in_season' },
    })
    findManyAppUser.mockResolvedValue([])
    findManyLeagueTeam.mockResolvedValue([team('t1', '1', 'sleeper-1', 'Alpha'), team('t2', '2', 'sleeper-2', 'Bravo')])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    findManyRoster.mockResolvedValue([
      // Joined by the import's source team id: this manager linked an AllFantasy account.
      { id: 'r1', platformUserId: 'af-user', playerData: { players: [], source_team_id: '1' }, faabRemaining: null },
      // Joined by the provider user id.
      { id: 'r2', platformUserId: 'sleeper-2', playerData: { players: [] }, faabRemaining: null },
    ])
    findManySportsPlayer.mockResolvedValue([])
    getFantasyCalcValues.mockResolvedValue(new Map())
    resolveTeamByeWeeks.mockResolvedValue(new Map())
    // A 20-round startup in 2021, then 2-round rookie drafts.
    groupByDraftFact.mockResolvedValue([
      { season: 2021, _max: { round: 20 }, _count: { _all: 40 } },
      { season: 2026, _max: { round: 2 }, _count: { _all: 4 } },
    ])
    // Only the `active` read returns rows; the `forfeited` read (penalty-lost picks) finds none.
    findManyFuturePick.mockImplementation(async (args: { where: { status?: string } }) => args.where.status !== 'active' ? [] : [
      // Bravo's 2027 1st now belongs to Alpha.
      { pickSeason: 2027, round: 1, originalRosterId: '2', currentOwnerId: '1' },
      // A 2026 pick: that draft is over, so the pick is spent.
      { pickSeason: 2026, round: 1, originalRosterId: '1', currentOwnerId: '2' },
    ])
  })

  type Pick = { pickId: string; season: number; round: number; label: string; itemType: string; value: number | null; proposable?: boolean; fromTeam?: string | null }
  async function load() {
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<{ rosterId: string; picks: Pick[] }>; pickCoverage?: string }
    const picksOf = (id: string) => body.rosters.find((r) => r.rosterId === id)!.picks
    return { res, body, picksOf }
  }

  it('lists every upcoming pick on the roster that holds it, own and acquired', async () => {
    const { picksOf } = await load()
    // Alpha: its own 2 rounds × 3 drafts, plus Bravo's 2027 1st.
    expect(picksOf('r1')).toHaveLength(7)
    // Bravo: its own 6, less the 2027 1st it traded away.
    expect(picksOf('r2')).toHaveLength(5)
    const acquired = picksOf('r1').find((p) => p.pickId === 'fdp:2027:1:2')!
    expect(acquired).toMatchObject({ season: 2027, round: 1, label: '2027 1st (Bravo)', fromTeam: 'Bravo', itemType: 'future_pick' })
    expect(picksOf('r2').some((p) => p.pickId === 'fdp:2027:1:2')).toBe(false)
  })

  it('values them off the league chart, and marks them not proposable', async () => {
    getFantasyCalcValues.mockResolvedValue(DYNASTY_PICK_ROWS)
    const { picksOf } = await load()
    for (const p of [...picksOf('r1'), ...picksOf('r2')]) {
      expect(p.value).toBeGreaterThan(0)
      expect(p.proposable).toBe(false)
    }
    const own1st = picksOf('r1').find((p) => p.pickId === 'fdp:2027:1:1')!
    const own2nd = picksOf('r1').find((p) => p.pickId === 'fdp:2027:2:1')!
    expect(own1st.value!).toBeGreaterThan(own2nd.value!)
    expect(own1st.fromTeam).toBeNull()
  })

  it('🛑 says whose pick each one is, own picks included: without it the grade could not confirm who holds it (2026-12-24)', async () => {
    const { body } = await load()
    const whose = (body.rosters as unknown as Array<{ picks: Array<{ pickId: string; originalRosterId?: string }> }>).flatMap((r) => r.picks)
    expect(whose.length).toBeGreaterThan(0)
    for (const p of whose) expect(p.pickId.endsWith(`:${p.originalRosterId}`)).toBe(true)
  })

  it('🛑 a next-draft pick shows the price of where its team is projected to finish, as the grade prices it', async () => {
    findUniqueLeague.mockResolvedValue({
      season: 2026, sport: 'NFL', platform: 'sleeper', isDynasty: true, leagueType: 'dynasty', starters: null, leagueSize: 12,
      settings: { status: 'in_season' },
    })
    getFantasyCalcValues.mockResolvedValue([
      ...DYNASTY_PICK_ROWS,
      { player: { name: '2027 1st (Early)', position: 'PICK' }, value: 4000 },
      { player: { name: '2027 1st (Mid)', position: 'PICK' }, value: 3000 },
      { player: { name: '2027 1st (Late)', position: 'PICK' }, value: 2200 },
    ])
    // Alpha is headed for the last spot in the league, Bravo for the title.
    pickSlots.current = { draftYear: 2027, weeksLeft: 1, oddsByTeam: new Map([['1', { early: 1, mid: 0, late: 0 }], ['2', { early: 0, mid: 0, late: 1 }]]) }
    try {
      const { picksOf, body } = await load()
      const value = (id: string) => [...picksOf('r1'), ...picksOf('r2')].find((p) => p.pickId === id)!.value!
      expect(value('fdp:2027:1:1')).toBeGreaterThan(value('fdp:2027:1:2'))
      // A draft whose order is not projected yet: every team's pick at the round's price.
      expect(value('fdp:2028:1:1')).toBe(value('fdp:2028:1:2'))
      const book = (body as unknown as { pickPreviewBook: { values: Record<string, number> } }).pickPreviewBook.values
      expect([book['2027:1:1'], book['2027:1:2']]).toEqual([value('fdp:2027:1:1'), value('fdp:2027:1:2')])
      expect(book['2028:1:1']).toBeUndefined()
    } finally { pickSlots.current = null }
  })

  it('🛑 never lists a pick from a draft that has already happened', async () => {
    const { picksOf } = await load()
    expect([...picksOf('r1'), ...picksOf('r2')].some((p) => p.season <= 2026)).toBe(false)
  })

  it('asks only for the upcoming drafts\' active picks', async () => {
    await load()
    const where = findManyFuturePick.mock.calls[0][0].where
    expect(where).toMatchObject({ leagueId: 'league-1', status: 'active', pickSeason: { in: [2027, 2028, 2029] } })
  })

  it('reports complete coverage', async () => {
    const { body } = await load()
    expect(body.pickCoverage).toBe('complete')
  })

  it('⚠ with no readable draft size, lists only the traded picks, and says so', async () => {
    groupByDraftFact.mockResolvedValue([])
    const { body, picksOf } = await load()
    expect(body.pickCoverage).toBe('traded_only')
    expect(picksOf('r1').map((p) => p.pickId)).toEqual(['fdp:2027:1:2'])
    expect(picksOf('r2')).toEqual([])
  })

  it('a keeper or redraft league does not rebuild own picks', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', isDynasty: false, settings: { status: 'in_season' } })
    const { body } = await load()
    expect(groupByDraftFact).not.toHaveBeenCalled()
    expect(body.pickCoverage).toBe('traded_only')
  })

  it('🛑 a native league never reads the table — its proposable picks are the playerData ones', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'allfantasy', isDynasty: true, settings: {} })
    const { body } = await load()
    expect(findManyFuturePick).not.toHaveBeenCalled()
    expect(body.pickCoverage).toBe('none')
  })

  it('an ESPN league is not rebuilt: its pick trades are never synced', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'espn', isDynasty: true, settings: {} })
    const { body, picksOf } = await load()
    expect(findManyFuturePick).not.toHaveBeenCalled()
    expect(body.pickCoverage).toBe('none')
    expect(picksOf('r1')).toEqual([])
  })

  it('a failing pick read costs the picks and nothing else', async () => {
    findManyFuturePick.mockRejectedValue(new Error('db down'))
    const { res, body, picksOf } = await load()
    expect(res.status).toBe(200)
    expect(picksOf('r1')).toEqual([])
    expect(body.pickCoverage).toBe('none')
  })

  it('[control] a league whose draft is still ahead includes this season', async () => {
    findUniqueLeague.mockResolvedValue({
      season: 2026, sport: 'NFL', platform: 'sleeper', isDynasty: true, settings: { status: 'pre_draft' },
    })
    const { picksOf } = await load()
    expect(findManyFuturePick.mock.calls[0][0].where.pickSeason.in).toEqual([2026, 2027, 2028])
    // The 2026 row is live now: Alpha's 2026 1st belongs to Bravo.
    expect(picksOf('r2').some((p) => p.pickId === 'fdp:2026:1:1')).toBe(true)
    expect(picksOf('r1').some((p) => p.pickId === 'fdp:2026:1:1')).toBe(false)
  })
})


describe('🛑 a native dynasty league lists picks it can actually trade', () => {
  /*
   * A native league's `playerData.draftPicks` holds the players each team DRAFTED, so the picker
   * found no pick to offer and a native team could never trade a future pick. It now lists every
   * team's own picks for the next three rookie drafts, moved where a trade moved them — proposable,
   * because the trade engine settles them.
   */
  const team = (id: string, externalId: string, platformUserId: string, teamName: string) => ({
    id, externalId, platformUserId, claimedByUserId: null, teamName,
    avatarUrl: null, wins: 0, losses: 0, ties: 0,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'user-1' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({
      season: 2026, sport: 'NFL', platform: 'manual', leagueType: 'dynasty', isDynasty: true, draftPickTrading: true, starters: null, settings: {},
    })
    findManyAppUser.mockResolvedValue([])
    findManyLeagueTeam.mockResolvedValue([team('t1', 'R-1', 'user-1', 'Alpha'), team('t2', 'R-2', 'user-2', 'Bravo')])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    findManyRoster.mockResolvedValue([
      // What a native roster's draftPicks really holds: drafted players, never pick objects.
      { id: 'R-1', platformUserId: 'user-1', playerData: { players: [], draftPicks: [{ playerName: 'X', position: 'WR', playerId: 'p9' }] }, faabRemaining: 100 },
      { id: 'R-2', platformUserId: 'user-2', playerData: { players: [] }, faabRemaining: 100 },
    ])
    findManySportsPlayer.mockResolvedValue([])
    getFantasyCalcValues.mockResolvedValue(new Map())
    resolveTeamByeWeeks.mockResolvedValue(new Map())
    resolveProviderPlayers.mockResolvedValue(new Map())
    findFirstRedraftSeason.mockResolvedValue({ season: 2026, status: 'active' })
    findFirstDraftSession.mockResolvedValue(null)
    findUniqueDynastyConfig.mockResolvedValue({ rookieDraftRounds: 2 })
    // Bravo's 2027 1st now belongs to Alpha.
    findManyFuturePick.mockImplementation(async (args: { where: { status?: string } }) =>
      args.where.status !== 'active' ? [] : [{ pickSeason: 2027, round: 1, originalRosterId: 'R-2', currentOwnerId: 'R-1' }])
  })

  type Pick = { pickId: string; season: number; round: number; label: string; proposable?: boolean; fromTeam?: string | null }
  async function load() {
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<{ rosterId: string; picks: Pick[] }>; pickCoverage?: string }
    return { body, picksOf: (id: string) => body.rosters.find((r) => r.rosterId === id)!.picks }
  }

  it('lists own and acquired picks, all proposable, and never a drafted player as a pick', async () => {
    const { body, picksOf } = await load()
    // Alpha: its own 2 rounds × 3 drafts, plus Bravo's 2027 1st. Bravo: its own 6, less that pick.
    expect(picksOf('R-1')).toHaveLength(7)
    expect(picksOf('R-2')).toHaveLength(5)
    expect(picksOf('R-1').find((p) => p.pickId === 'fdp:2027:1:R-2')).toMatchObject({ label: '2027 1st (Bravo)', fromTeam: 'Bravo', proposable: true })
    for (const p of [...picksOf('R-1'), ...picksOf('R-2')]) {
      expect(p.pickId.startsWith('fdp:')).toBe(true)
      expect(p.proposable).toBe(true)
    }
    expect(body.pickCoverage).toBe('complete')
  })

  it('🛑 lists none when the league has pick trading switched off — the validator would refuse them', async () => {
    findUniqueLeague.mockResolvedValue({
      season: 2026, sport: 'NFL', platform: 'manual', leagueType: 'dynasty', isDynasty: true, draftPickTrading: false, starters: null, settings: {},
    })
    const { picksOf } = await load()
    expect(picksOf('R-1')).toEqual([])
    expect(findFirstRedraftSeason).not.toHaveBeenCalled()
  })

  it('[control] an imported league never reads the native inventory', async () => {
    findUniqueLeague.mockResolvedValue({ season: 2026, sport: 'NFL', platform: 'sleeper', leagueType: 'dynasty', isDynasty: true, settings: { status: 'in_season' } })
    await load()
    expect(findFirstRedraftSeason).not.toHaveBeenCalled()
  })
})

describe('AllFantasy projection on the roster players (display only)', () => {
  beforeEach(() => {
    getServerSession.mockResolvedValue({ user: { id: 'u1' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({ sport: 'NFL', season: 2026 })
    findManyAppUser.mockResolvedValue([])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    getFantasyCalcValues.mockResolvedValue(new Map())
    findManyRoster.mockResolvedValue([
      { id: 'roster-a', platformUserId: 'user-a', playerData: { players: ['p1', 'p2'] }, faabRemaining: 0 },
    ])
    findManyLeagueTeam.mockResolvedValue([{ platformUserId: 'user-a', teamName: 'Dogs', externalId: '4' }])
    findManySportsPlayer.mockResolvedValue([
      { sleeperId: 'p1', name: 'Perry Vance', position: 'WR', team: 'GB', imageUrl: null, sport: 'NFL', source: 'sleeper' },
      { sleeperId: 'p2', name: 'Otis Nell', position: 'RB', team: 'KC', imageUrl: null, sport: 'NFL', source: 'sleeper' },
    ])
    metricRows.mockResolvedValue(leagueRows({}, { p1: 13.6 }))
    projOverride.week = { season: '2026', week: 4 }
    projOverride.provider = new Map([
      ['p1', { playerId: 'p1', projectedPoints: 12.4, name: null, position: 'WR', team: 'GB', componentStats: null }],
      ['p2', { playerId: 'p2', projectedPoints: 8.1, name: null, position: 'RB', team: 'KC', componentStats: null }],
    ])
    projOverride.engine = new Map([['p1', { playerId: 'p1', projectedPoints: 13.6, basis: null, confidence: null }]])
  })
  afterEach(() => {
    projOverride.week = null
    projOverride.provider = null
    projOverride.engine = null
  })

  it('uses the same AF figure for display and simulation, including a missing projection', async () => {
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as { rosters: Array<{ players: Array<Record<string, unknown>> }> }
    const byId = new Map(body.rosters[0]!.players.map((p) => [p.id, p]))
    // No league scoring is on file here, so AF stands as the engine wrote it.
    expect(byId.get('p1')?.afProjection).toBe(13.6)
    // The simulation and the displayed AF price use the identical projection.
    expect(byId.get('p1')?.weeklyProjection).toBe(13.6)
    // No engine row: the key is absent, never a 0.
    expect(byId.get('p2') && 'afProjection' in byId.get('p2')!).toBe(false)
    expect(byId.get('p2')?.weeklyProjection).toBeNull()
  })
})

describe('a REDRAFT league lists this season’s draft picks only (redraftDraftPicks.ts)', () => {
  const team = (id: string, externalId: string, platformUserId: string, teamName: string) => ({
    id, externalId, platformUserId, claimedByUserId: null, teamName,
    avatarUrl: null, wins: 0, losses: 0, ties: 0,
  })
  const SESSION = {
    id: 'ds-1', status: 'in_progress', draftType: 'snake', rounds: 2, teamCount: 2, thirdRoundReversal: false, version: 1,
    slotOrder: [{ slot: 1, rosterId: 'R-1', displayName: 'Alpha' }, { slot: 2, rosterId: 'R-2', displayName: 'Bravo' }],
    // Bravo already sold its 2nd-rounder to Alpha in the draft room.
    tradedPicks: [{ round: 2, originalRosterId: 'R-2', previousOwnerName: 'Bravo', newRosterId: 'R-1', newOwnerName: 'Alpha' }],
    // Overall 1 (Alpha's 1st) is already made.
    picks: [{ overall: 1, playerName: 'X', position: 'RB', pickMetadata: null }],
  }

  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'user-1' } })
    assertLeagueMember.mockResolvedValue({ ok: true, league: {} })
    findUniqueLeague.mockResolvedValue({
      season: 2026, sport: 'NBA', platform: 'manual', leagueType: 'redraft', isDynasty: false, draftPickTrading: true, starters: null, settings: {},
    })
    findManyAppUser.mockResolvedValue([])
    findManyLeagueTeam.mockResolvedValue([team('t1', 'R-1', 'user-1', 'Alpha'), team('t2', 'R-2', 'user-2', 'Bravo')])
    findFirstLeagueTeam.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    findManyRoster.mockResolvedValue([
      // A stray future pick in the JSON must not be offered in a redraft league.
      { id: 'R-1', platformUserId: 'user-1', playerData: { players: [], draftPicks: [{ id: 'p2027r1', season: 2027, round: 1 }] }, faabRemaining: 100 },
      { id: 'R-2', platformUserId: 'user-2', playerData: { players: [] }, faabRemaining: 100 },
    ])
    findManySportsPlayer.mockResolvedValue([])
    getFantasyCalcValues.mockResolvedValue(new Map())
    resolveTeamByeWeeks.mockResolvedValue(new Map())
    resolveProviderPlayers.mockResolvedValue(new Map())
    findFirstDraftSession.mockResolvedValue(SESSION)
  })

  type Pick = { pickId: string; season: number; round: number; label: string; itemType: string; proposable?: boolean; fromTeam?: string | null }
  async function load() {
    const res = await GET(new Request('http://localhost/api/leagues/league-1/trades/rosters') as never, ctx('league-1'))
    const body = (await res.json()) as {
      rosters: Array<{ rosterId: string; picks: Pick[] }>
      pickPolicy?: { mode: string; futurePicksAllowed: boolean; futurePicksReason: string | null; draftClosedReason: string | null }
    }
    return { body, picksOf: (id: string) => body.rosters.find((r) => r.rosterId === id)!.picks }
  }

  it('shows both sides’ unmade current-season picks, proposable, and no future pick', async () => {
    const { body, picksOf } = await load()
    // Alpha: own 2nd + Bravo's 2nd; its 1st is made. Bravo: its 1st.
    expect(picksOf('R-1').map((p) => p.pickId).sort()).toEqual(['rdp:ds-1:2:R-1', 'rdp:ds-1:2:R-2'])
    expect(picksOf('R-2').map((p) => p.pickId)).toEqual(['rdp:ds-1:1:R-2'])
    for (const p of [...picksOf('R-1'), ...picksOf('R-2')]) {
      expect(p).toMatchObject({ season: 2026, itemType: 'rookie_pick', proposable: true })
    }
    expect(picksOf('R-1').find((p) => p.pickId === 'rdp:ds-1:2:R-2')).toMatchObject({ fromTeam: 'Bravo' })
    expect(picksOf('R-1').some((p) => p.season === 2027)).toBe(false)
    expect(body.pickPolicy).toMatchObject({ mode: 'redraft_current_draft', futurePicksAllowed: false })
    expect(body.pickPolicy?.futurePicksReason).toMatch(/Future draft picks cannot be traded in a redraft league/)
  })

  it('after the draft completes, lists nothing and says why', async () => {
    findFirstDraftSession.mockResolvedValue({ ...SESSION, status: 'completed' })
    const { body, picksOf } = await load()
    expect(picksOf('R-1')).toEqual([])
    expect(picksOf('R-2')).toEqual([])
    expect(body.pickPolicy?.draftClosedReason).toMatch(/draft is complete/)
  })

  it('[control] a dynasty league keeps the standard policy and its future picks', async () => {
    findUniqueLeague.mockResolvedValue({
      season: 2026, sport: 'NFL', platform: 'sleeper', leagueType: 'dynasty', isDynasty: true, draftPickTrading: true, starters: null, settings: {},
    })
    const { body, picksOf } = await load()
    expect(body.pickPolicy).toMatchObject({ mode: 'standard', futurePicksAllowed: true })
    expect(picksOf('R-1').some((p) => p.pickId === 'p2027r1')).toBe(true)
  })
})
