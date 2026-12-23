/**
 * Regression lock for the NFL redraft Trades UI wiring bug: `/api/league/trades-panel` hardcoded
 * `activeTrades: []` for every native (non-Sleeper) league regardless of what existed in
 * `AfLeagueTrade` — so the redraft Trades tab's "Active Trades" list, and any accept/reject/
 * cancel/commissioner-review controls built on top of it, could never reflect a real trade.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const getServerSession = vi.fn()
const findFirstLeague = vi.fn()
const findFirstRoster = vi.fn()
const findManyRoster = vi.fn()
const findManyAppUser = vi.fn()
const countRoster = vi.fn()
const findManySurvivorIdol = vi.fn()
const listAfLeagueTrades = vi.fn()
const isElevatedCommissioner = vi.fn()
/*
 * 🛑 THESE THREE MODELS WENT MISSING AND TOOK THE SUITE DOWN FOR DAYS.
 *
 * d1d2261d6 added `prisma.tradeDraft.findUnique` to the route without touching this
 * mock, and all 3 tests died with `Cannot read properties of undefined (reading
 * 'findUnique')` — pointing at the ROUTE, which was fine, rather than at the mock,
 * which was not.
 *
 * ⚠ AND THE ROUTE'S OWN DEFENCE CANNOT SAVE IT, WHICH IS WHY THE ERROR MISLEADS. Every
 * one of these calls is written `prisma.x.findUnique(...).catch(() => null)`, with a
 * comment explaining that a missing table must be a null rather than a 500. That
 * `.catch` handles a REJECTED QUERY. It cannot handle `prisma.x` being `undefined`,
 * because the TypeError is thrown synchronously on property access before any promise
 * exists. So the code reads as protected and is not, in tests only.
 *
 * A census of the route found THREE unmocked models, not one — `tradeDraft` was merely
 * the first the code path reached. `userProfile` sits inside `buildNativeActiveTrades`,
 * the exact path these tests take, so fixing only `tradeDraft` would have moved the
 * failure rather than removed it. The guard at the bottom of this file exists so the
 * next one is named instead of discovered.
 */
const findUniqueTradeDraft = vi.fn()
const findUniqueLeague = vi.fn()
const resolveNativeRosterPlayers = vi.fn()
const findUniqueUserProfile = vi.fn()
const findFirstLeagueTeam = vi.fn()
const findManyTradeOfferEvent = vi.fn()
const priceTradesAtCurrentMarket = vi.fn()
const findPlayerStats = vi.fn()

vi.mock('next-auth', () => ({ getServerSession: (...args: unknown[]) => getServerSession(...args) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: (...args: unknown[]) => findFirstLeague(...args), findUnique: (...args: unknown[]) => findUniqueLeague(...args) },
    roster: {
      findFirst: (...args: unknown[]) => findFirstRoster(...args),
      findMany: (...args: unknown[]) => findManyRoster(...args),
      // The veto threshold counts the league's rosters (only read for a trade in its veto window).
      count: (...args: unknown[]) => countRoster(...args),
    },
    appUser: { findMany: (...args: unknown[]) => findManyAppUser(...args) },
    sportsPlayerRecord: { findMany: (...args: unknown[]) => findPlayerStats(...args) },
    tradeBlockEntry: { findMany: vi.fn().mockResolvedValue([]) },
    /*
     * delete/upsert belong to the POST and DELETE handlers rather than GET. They are
     * mocked anyway: the completeness guard below censuses the whole route module, and
     * a model that exists with a missing METHOD fails as
     * `prisma.tradeDraft.upsert is not a function` — the same opaque class of error,
     * one level down.
     */
    tradeDraft: {
      findUnique: (...args: unknown[]) => findUniqueTradeDraft(...args),
      delete: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({ updatedAt: new Date(0) }),
    },
    userProfile: { findUnique: (...args: unknown[]) => findUniqueUserProfile(...args) },
    /*
     * ⚠ `findMany` IS USED BY THE SETTLED-PROVIDER-OFFER FEED, which resolves roster ids to team
     * names for the "Declined & expired" timeline. Returning [] keeps every existing assertion
     * unchanged — that path then contributes no rows, exactly as it did before it existed — while
     * satisfying the census guard below, which is what caught its absence.
     */
    leagueTeam: {
      findFirst: (...args: unknown[]) => findFirstLeagueTeam(...args),
      findMany: vi.fn().mockResolvedValue([]),
    },
    tradeOfferEvent: { findMany: (...args: unknown[]) => findManyTradeOfferEvent(...args) },
    // Survivor player-bound idols for the "Idol rides along" chip. Default: none, as in any other league.
    survivorIdol: { findMany: (...args: unknown[]) => findManySurvivorIdol(...args) },
  },
}))
vi.mock('@/lib/player-identity/resolveNativeRosterPlayers', () => ({ resolveNativeRosterPlayers: (...args: unknown[]) => resolveNativeRosterPlayers(...args) }))
vi.mock('@/lib/league-trade-engine/tradeService', () => ({
  listAfLeagueTrades: (...args: unknown[]) => listAfLeagueTrades(...args),
}))
vi.mock('@/server/services/permissionService', () => ({
  isElevatedCommissioner: (...args: unknown[]) => isElevatedCommissioner(...args),
}))
vi.mock('@/lib/league-trade-engine/tradeLearningCapture', () => ({
  priceTradesAtCurrentMarket: (...args: unknown[]) => priceTradesAtCurrentMarket(...args),
}))
/*
 * ⚠ DEFAULT `null` WORLD REPRODUCES WHAT THESE TESTS ALREADY GOT. Unmocked, the real resolver ran
 * against the test DB guard's sentinel, threw, and the route's `.catch(() => null)` turned that
 * into "no world, no decision". Only the lineup-effect tests below supply a world.
 */
const resolveCanonicalWorld = vi.fn()
const evaluateCanonicalTrade = vi.fn()
vi.mock('@/lib/decision-os/world', () => ({
  resolveCanonicalWorld: (...args: unknown[]) => resolveCanonicalWorld(...args),
}))
vi.mock('@/lib/decision-os/trade/canonicalEvaluator', () => ({
  evaluateCanonicalTrade: (...args: unknown[]) => evaluateCanonicalTrade(...args),
}))
/* Trade OS: each row records the letter it shows as a receipt. The real link builder, a stubbed save. */
const receiptIdForGrade = vi.fn(async (_input: Record<string, unknown>) => 'rcpt_row')
vi.mock('@/lib/decision-os/trade/recordTradeGrade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-os/trade/recordTradeGrade')>()),
  receiptIdForGrade: (input: Record<string, unknown>) => receiptIdForGrade(input),
}))
/* Stored crests (`SportsTeam.logo`). Default: a lookup that knows no team, as with an empty table. */
const getStoredTeamLogoResolver = vi.fn()
vi.mock('@/lib/sport-teams/storedTeamLogos', () => ({
  getStoredTeamLogoResolver: (...args: unknown[]) => getStoredTeamLogoResolver(...args),
}))
// Routes ask lib/league/commissionerAccess.ts (2026-11-16); this defers to the old check this test mocks.
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromBoolean(() => async (l: string, u: string) => Boolean(await isElevatedCommissioner(l, u))))

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/league/trades-panel/route'
/* Resolves to the mock above, so the guard reads what the route will actually get. */
import { prisma as mockedPrisma } from '@/lib/prisma'

const ROUTE_PATH = 'app/api/league/trades-panel/route.ts'
const ROUTE_SRC = readFileSync(resolve(process.cwd(), ROUTE_PATH), 'utf8')

/** model -> methods called on it, e.g. tradeDraft -> {findUnique, delete, upsert}. */
function censusPrismaUsage(src: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  // `\s*\.\s*` because the route wraps several of these across lines.
  for (const m of src.matchAll(/prisma\.([a-zA-Z]+)\s*\.\s*([a-zA-Z]+)/g)) {
    const model = m[1]!
    if (!out.has(model)) out.set(model, new Set())
    out.get(model)!.add(m[2]!)
  }
  return out
}

/** A "Now" grade as the one grader returns it, for the history row's receipt. */
const NOW_VIEW = { graded: true, letter: 'A', partnerLetter: 'F', percentDiff: 37, giveValue: 3000, getValue: 4800 }

function makeRequest(leagueId: string): NextRequest {
  return new NextRequest(`http://localhost/api/league/trades-panel?leagueId=${leagueId}`)
}

describe('GET /api/league/trades-panel — native league real trade data', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'user-receiver' } })
    findFirstLeague.mockResolvedValue({ id: 'league-1', platform: 'native', platformLeagueId: null, name: 'Test League' })
    findFirstRoster.mockResolvedValue({ id: 'roster-receiver' })
    isElevatedCommissioner.mockResolvedValue(false)
    /*
     * Defaults chosen to match a native league with a plain viewer: no saved scratchpad,
     * no linked Sleeper account, no claimed provider team. Each returns a resolved null
     * rather than being left undefined, because the route chains `.catch()` onto all
     * three and an undefined return would throw on `.catch` instead.
     */
    findUniqueTradeDraft.mockResolvedValue(null)
    findUniqueUserProfile.mockResolvedValue(null)
    findFirstLeagueTeam.mockResolvedValue(null)
    findManyTradeOfferEvent.mockResolvedValue([])
    priceTradesAtCurrentMarket.mockResolvedValue(new Map())
    findPlayerStats.mockResolvedValue([])
    resolveCanonicalWorld.mockResolvedValue(null)
    evaluateCanonicalTrade.mockResolvedValue(null)
    getStoredTeamLogoResolver.mockResolvedValue(() => null)
    findManySurvivorIdol.mockResolvedValue([])
  })

  // 2026-12-23: the cards print a sentence and a letter per team, so the row must name every asset and every team.
  describe('what the trade screens print', () => {
    const trade = (extra: Record<string, unknown>, items: unknown[]) => ({
      id: 'trade-9', status: 'pending', proposerRosterId: 'roster-proposer', receiverRosterId: 'roster-receiver', createdAt: new Date('2026-01-01T00:00:00.000Z'), items, ...extra,
    })
    const player = (id: string, from: string, to: string, name: string) => ({ id, itemType: 'player', fromRosterId: from, toRosterId: to, itemReference: id, metadata: { playerName: name, position: 'RB' } })
    const read = async (row: unknown) => {
      listAfLeagueTrades.mockResolvedValue([row])
      findManyRoster.mockResolvedValue(['roster-proposer', 'roster-receiver', 'roster-third'].map((id) => ({ id, platformUserId: id, playerData: {} })))
      findManyAppUser.mockResolvedValue([])
      return (await (await GET(makeRequest('league-1'))).json()).activeTrades[0]
    }

    it('names FAAB by its amount, not by a row id', async () => {
      const row = await read(trade({}, [
        player('p1', 'roster-proposer', 'roster-receiver', 'Player One'),
        { id: 'i2', itemType: 'faab', fromRosterId: 'roster-receiver', toRosterId: 'roster-proposer', itemReference: null, faabAmount: 12, metadata: {} },
      ]))
      expect(row.sent[0]).toMatchObject({ label: '$12 FAAB', faabAmount: 12 })
    })

    it('carries one grade per team, for two teams and for three', async () => {
      const two = await read(trade({}, [player('p1', 'roster-proposer', 'roster-receiver', 'Player One'), player('p2', 'roster-receiver', 'roster-proposer', 'Player Two')]))
      expect(two.dealGrades.teams.map((t: { rosterId: string }) => t.rosterId)).toEqual(['roster-receiver', 'roster-proposer'])
      const three = await read(trade({ participantRosterIds: ['roster-proposer', 'roster-receiver', 'roster-third'] }, [
        player('p1', 'roster-proposer', 'roster-receiver', 'Player One'), player('p2', 'roster-receiver', 'roster-third', 'Player Two'), player('p3', 'roster-third', 'roster-proposer', 'Player Three'),
      ]))
      expect(three.dealGrades.teams.map((t: { rosterId: string }) => t.rosterId).sort()).toEqual(['roster-proposer', 'roster-receiver', 'roster-third'])
      expect(three.leagueGrade).toMatchObject({ graded: false, reason: 'This is a 3-team trade, so each team has its own grade.' })
    })
  })

  describe('lineup effect (item #6)', () => {
    const PENDING = {
      id: 'trade-1',
      status: 'pending',
      proposerRosterId: 'roster-proposer',
      receiverRosterId: 'roster-receiver',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      items: [
        { id: 'item-1', itemType: 'player', fromRosterId: 'roster-proposer', toRosterId: 'roster-receiver', itemReference: 'p1', metadata: { playerName: 'Player One', position: 'RB' } },
        { id: 'item-2', itemType: 'player', fromRosterId: 'roster-receiver', toRosterId: 'roster-proposer', itemReference: 'p2', metadata: { playerName: 'Player Two', position: 'WR' } },
      ],
    }
    const decision = {
      action: 'accept',
      recommendation: 'Accept',
      coveragePct: 100,
      grade: 'A',
      valueGiven: 1,
      valueReceived: 2,
      evaluatedAt: '2026-09-16T00:00:00.000Z',
      rosterImpact: {
        unit: 'league_points_week',
        week: 3,
        startingPointsBefore: 70,
        startingPointsAfter: 72.5,
        startingPointsDelta: 2.5,
        blockedReason: null,
        unpricedExcluded: 1,
        depth: [{ position: 'WR', rosteredBefore: 3, rosteredAfter: 2, rosteredDelta: -1, benchBefore: 1, benchAfter: 0, delta: -1 }],
        replacement: [],
      },
    }

    beforeEach(() => {
      listAfLeagueTrades.mockResolvedValue([PENDING])
      findManyRoster.mockResolvedValue([
        { id: 'roster-proposer', platformUserId: 'user-proposer' },
        { id: 'roster-receiver', platformUserId: 'user-receiver' },
      ])
      findManyAppUser.mockResolvedValue([])
      resolveCanonicalWorld.mockResolvedValue({ league: { season: 2026 } })
      evaluateCanonicalTrade.mockResolvedValue(decision)
    })

    it('asks for it when the viewer is a party, and ships it summarised', async () => {
      const res = await GET(makeRequest('league-1'))
      const body = (await res.json()) as { activeTrades: Array<Record<string, unknown>> }

      expect(evaluateCanonicalTrade.mock.calls[0]![0]).toMatchObject({
        includeRosterImpact: true,
        viewerRosterId: 'roster-receiver',
      })
      expect(body.activeTrades[0]!.rosterImpact).toEqual({
        unit: 'league_points_week',
        week: 3,
        startingPointsBefore: 70,
        startingPointsAfter: 72.5,
        startingPointsDelta: 2.5,
        blockedReason: null,
        unpricedExcluded: 1,
        depthChanges: [{ position: 'WR', rosteredBefore: 3, rosteredAfter: 2 }],
      })
    })

    it("🛑 does NOT ask for it for a commissioner viewing someone else's offer", async () => {
      /*
       * The route falls back to the PROPOSER's roster as "viewer" here. A lineup effect computed
       * from that would be rendered under "your projected starting lineup" to someone else.
       */
      findFirstRoster.mockResolvedValue({ id: 'roster-bystander' })
      isElevatedCommissioner.mockResolvedValue(true)

      const res = await GET(makeRequest('league-1'))
      const body = (await res.json()) as { activeTrades: Array<Record<string, unknown>> }

      expect(body.activeTrades).toHaveLength(1)
      expect(evaluateCanonicalTrade.mock.calls[0]![0]).toMatchObject({ includeRosterImpact: false })
      expect('rosterImpact' in body.activeTrades[0]!).toBe(false)
    })

    it('reports null, not absence, when it was asked for and the evaluation failed', async () => {
      evaluateCanonicalTrade.mockRejectedValue(new Error('world went away'))
      const res = await GET(makeRequest('league-1'))
      const body = (await res.json()) as { activeTrades: Array<Record<string, unknown>> }
      expect(body.activeTrades[0]!.rosterImpact).toBeNull()
    })
  })

  it('returns real pending AfLeagueTrade rows for a native league, not a hardcoded empty array', async () => {
    findPlayerStats.mockResolvedValue([{
      id: 'NFL:p1', name: 'Player One', position: 'RB', team: 'BUF', stats: { rushing_yards: 521, games_played: 12 },
      projections: {}, adp: null, dataSource: 'rolling_insights', headshotSource: null,
    }])
    listAfLeagueTrades.mockResolvedValue([
      {
        id: 'trade-1',
        status: 'pending',
        proposerRosterId: 'roster-proposer',
        receiverRosterId: 'roster-receiver',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        items: [
          { id: 'item-1', itemType: 'player', fromRosterId: 'roster-proposer', toRosterId: 'roster-receiver', itemReference: 'p1', metadata: { playerName: 'Player One', position: 'RB', team: 'BUF' } },
          { id: 'item-2', itemType: 'player', fromRosterId: 'roster-receiver', toRosterId: 'roster-proposer', itemReference: 'p2', metadata: { playerName: 'Player Two', position: 'WR', team: 'MIA' } },
          { id: 'item-3', itemType: 'future_pick', fromRosterId: 'roster-receiver', toRosterId: 'roster-proposer', itemReference: 'fdp:2027:1:roster-third', metadata: { label: '2027 1st' } },
        ],
      },
    ])
    findManyRoster.mockResolvedValue([
      { id: 'roster-proposer', platformUserId: 'user-proposer' },
      { id: 'roster-receiver', platformUserId: 'user-receiver' },
    ])
    findManyAppUser.mockResolvedValue([
      { id: 'user-proposer', displayName: 'Proposer FC', username: 'proposer', avatarUrl: 'https://cdn.test/proposer.png' },
      { id: 'user-receiver', displayName: 'Receiver FC', username: 'receiver', avatarUrl: 'https://cdn.test/receiver.png' },
    ])

    const res = await GET(makeRequest('league-1'))
    const body = (await res.json()) as { activeTrades: Array<Record<string, unknown>>; activeCount: number; source: string }

    expect(body.source).toBe('native')
    expect(body.activeCount).toBe(1)
    expect(body.activeTrades).toHaveLength(1)
    const trade = body.activeTrades[0]
    expect(trade.id).toBe('trade-1')
    expect(trade.status).toBe('pending')
    expect(trade.direction).toBe('incoming')
    expect(trade.viewerIsReceiver).toBe(true)
    expect(trade.viewerIsProposer).toBe(false)
    expect(trade.partnerName).toBe('Proposer FC')
    expect(trade.partnerAvatarUrl).toBe('https://cdn.test/proposer.png')
    expect((trade.received as Array<{ label: string; playerId: string; team: string; headshotUrl: string; teamLogoUrl: string }>)[0]).toMatchObject({
      label: 'Player One', playerId: 'p1', team: 'BUF',
      headshotUrl: 'https://sleepercdn.com/content/nfl/players/p1.jpg',
      seasonStatsSummary: ['RUSH YDS 521'],
    })
    expect((trade.received as Array<{ teamLogoUrl: string | null }>)[0].teamLogoUrl).toBeTruthy()
    expect((trade.sent as Array<{ label: string }>)[0].label).toBe('Player Two')
    // A pick carries its year, round and original team from its own id, for the dynasty pick chip.
    expect((trade.sent as Array<{ pick?: unknown }>)[1].pick).toEqual({ season: 2027, round: 1, originalRosterId: 'roster-third', fromRosterId: 'roster-receiver' })
    expect((trade.sent as Array<{ pick?: unknown }>)[0].pick).toBeUndefined()

    // Trade OS: the row points at the receipt for exactly the letter it shows, linked to its trade.
    expect(trade.receiptId).toBe('rcpt_row')
    const recorded = receiptIdForGrade.mock.calls.map((c) => c[0])
    expect(recorded).toContainEqual(expect.objectContaining({
      surface: 'trades-panel',
      leagueId: 'league-1',
      grade: trade.leagueGrade,
      stored: expect.objectContaining({ ref: { kind: 'af', tradeId: 'trade-1' }, rosterCheck: 'unverified' }),
    }))
  })

  it('regression guard: still returns an empty, well-formed response when there are no active trades', async () => {
    listAfLeagueTrades.mockResolvedValue([])

    const res = await GET(makeRequest('league-1'))
    const body = (await res.json()) as { activeTrades: unknown[]; activeCount: number; source: string }

    expect(body.source).toBe('native')
    expect(body.activeTrades).toEqual([])
    expect(body.activeCount).toBe(0)
  })

  describe('trade center fields (expiry, per-team acceptance, the league veto vote)', () => {
    const VOTING = {
      id: 'trade-vote',
      status: 'awaiting_votes',
      proposerRosterId: 'roster-a',
      receiverRosterId: 'roster-b',
      createdAt: new Date('2026-10-30T00:00:00.000Z'),
      expiresAt: null,
      vetoThresholdPercent: 50,
      metadata: {},
      votes: [
        { voterRosterId: 'roster-c', vote: 'veto' },
        { voterRosterId: 'roster-receiver', vote: 'allow' },
      ],
      items: [
        { id: 'v1', itemType: 'player', fromRosterId: 'roster-a', toRosterId: 'roster-b', itemReference: 'p1', metadata: { playerName: 'X' } },
        { id: 'v2', itemType: 'player', fromRosterId: 'roster-b', toRosterId: 'roster-a', itemReference: 'p2', metadata: { playerName: 'Y' } },
      ],
    }
    const OPEN = {
      id: 'trade-open',
      status: 'pending',
      proposerRosterId: 'roster-a',
      receiverRosterId: 'roster-receiver',
      createdAt: new Date('2026-10-30T00:00:00.000Z'),
      expiresAt: new Date('2026-11-02T00:00:00.000Z'),
      metadata: { acceptedRosterIds: ['roster-x'] },
      votes: [],
      items: [
        { id: 'o1', itemType: 'player', fromRosterId: 'roster-a', toRosterId: 'roster-receiver', itemReference: 'p3', metadata: { playerName: 'Z' } },
      ],
    }
    const PRIVATE = { ...OPEN, id: 'trade-private', receiverRosterId: 'roster-b', items: [
      { id: 'q1', itemType: 'player', fromRosterId: 'roster-a', toRosterId: 'roster-b', itemReference: 'p4', metadata: { playerName: 'Q' } },
    ] }

    beforeEach(() => {
      findManyRoster.mockResolvedValue([
        { id: 'roster-a', platformUserId: 'user-a' },
        { id: 'roster-b', platformUserId: 'user-b' },
        { id: 'roster-receiver', platformUserId: 'user-receiver' },
      ])
      findManyAppUser.mockResolvedValue([])
      countRoster.mockResolvedValue(12)
    })

    it('a member who is not in a trade sees it in its veto window, with the tally and their own vote', async () => {
      listAfLeagueTrades.mockResolvedValue([VOTING, PRIVATE])
      const res = await GET(makeRequest('league-1'))
      const body = (await res.json()) as { activeTrades: Array<Record<string, unknown>> }
      // The veto window is league business; an open offer between two other teams stays private.
      expect(body.activeTrades.map((t) => t.id)).toEqual(['trade-vote'])
      const t = body.activeTrades[0]!
      const { vetoVotesNeeded } = await import('@/lib/league-trade-engine/vetoRule')
      expect(t.votes).toEqual({
        veto: 1,
        allow: 1,
        needed: vetoVotesNeeded({ mode: 'percent', value: 50 }, { teamCount: 12, tradingTeams: 2 }),
        viewerVote: 'allow',
      })
      expect(t.viewerCanVote).toBe(true)
      expect(t.viewerRosterId).toBe('roster-receiver')
      expect(t.proposerRosterId).toBe('roster-a')
    })

    it('a trading party cannot vote on its own trade', async () => {
      findFirstRoster.mockResolvedValue({ id: 'roster-a' })
      listAfLeagueTrades.mockResolvedValue([VOTING])
      const body = (await (await GET(makeRequest('league-1'))).json()) as { activeTrades: Array<Record<string, unknown>> }
      expect(body.activeTrades[0]!.viewerCanVote).toBe(false)
    })

    it('Survivor: a traded player holding a visible idol is marked; the read only asks for idols the viewer may see', async () => {
      listAfLeagueTrades.mockResolvedValue([OPEN])
      findManySurvivorIdol.mockResolvedValue([{ playerId: 'p3' }])
      const body = (await (await GET(makeRequest('league-1'))).json()) as { activeTrades: Array<Record<string, unknown>> }
      const sides = body.activeTrades[0]!.participantSides as Array<{ assets: Array<{ label: string; idol?: boolean }> }>
      expect(sides.flatMap((s) => s.assets).find((a) => a.label === 'Z')?.idol).toBe(true)
      const where = (findManySurvivorIdol.mock.calls[0]![0] as { where: Record<string, unknown> }).where
      expect(where).toMatchObject({ leagueId: 'league-1', playerId: { in: ['p3'] }, isUsed: false })
      // 🛑 a secret idol must never reach the other side: only revealed, public, or the viewer's own.
      expect(where.OR).toEqual([{ status: 'revealed' }, { isPubliclyKnown: true }, { currentOwnerUserId: 'user-receiver' }])
    })

    it('an open offer carries its expiry and who has accepted, and no vote', async () => {
      listAfLeagueTrades.mockResolvedValue([OPEN])
      const body = (await (await GET(makeRequest('league-1'))).json()) as { activeTrades: Array<Record<string, unknown>> }
      const t = body.activeTrades[0]!
      expect(t.expiresAt).toBe('2026-11-02T00:00:00.000Z')
      expect(t.acceptedRosterIds).toEqual(['roster-x'])
      expect(t.votes).toBeNull()
      expect(t.viewerCanVote).toBe(false)
      // No veto window, no roster count.
      expect(countRoster).not.toHaveBeenCalled()
    })
  })

  it('excludes terminal-status trades (processed/rejected/cancelled) from the active list', async () => {
    listAfLeagueTrades.mockResolvedValue([
      {
        id: 'trade-done',
        status: 'processed',
        proposerRosterId: 'roster-proposer',
        receiverRosterId: 'roster-receiver',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        items: [],
      },
    ])
    findManyRoster.mockResolvedValue([])
    findManyAppUser.mockResolvedValue([])
    findManyTradeOfferEvent.mockResolvedValue([
      {
        afLeagueTradeId: 'trade-done',
        grade: 'B',
        assetsGiven: [{ name: 'Player One', value: 4000 }],
        assetsReceived: [{ name: 'Player Two', value: 5000 }],
        createdAt: new Date('2026-01-01T00:00:05.000Z'),
        modelVersion: 'v2.1.0',
      },
    ])
    priceTradesAtCurrentMarket.mockResolvedValue(new Map([
      ['trade-done', {
        grade: 'A',
        valueGiven: 3000,
        valueReceived: 4800,
        pricedAt: '2026-09-13T13:00:00.000Z',
        fullyPriced: true,
        unresolvedAssets: [],
        graded: { view: NOW_VIEW, give: { assets: [], unpriceable: [] }, get: { assets: [], unpriceable: [] } },
      }],
    ]))

    const res = await GET(makeRequest('league-1'))
    const body = (await res.json()) as {
      activeTrades: unknown[]
      historyTrades: Array<Record<string, unknown>>
      activeCount: number
    }
    expect(body.activeTrades).toEqual([])
    expect(body.activeCount).toBe(0)
    expect(body.historyTrades).toEqual([
      expect.objectContaining({
        id: 'trade-done',
        status: 'processed',
        proposalGrade: 'B',
        proposalValueGiven: 4000,
        proposalValueReceived: 5000,
        proposalModelVersion: 'v2.1.0',
        currentGrade: 'A',
        currentValueGiven: 3000,
        currentValueReceived: 4800,
        currentPricingComplete: true,
        receiptId: 'rcpt_row',
      }),
    ])
    // The "Now" letter's receipt: the proposer's side, no roster need, the grade that was priced.
    expect(receiptIdForGrade).toHaveBeenCalledWith(expect.objectContaining({
      surface: 'trades-panel',
      viewerSide: false,
      grade: NOW_VIEW,
      stored: expect.objectContaining({ ref: { kind: 'af', tradeId: 'trade-done' } }),
    }))
  })

  /*
   * ⚠ COVERING THE DEPENDENCY THAT BROKE THE SUITE, not merely silencing it. Adding
   * `tradeDraft` to the mock stops the crash; it does not test that the draft the route
   * reads is the draft it returns. Without these two, the mock is a workaround and the
   * next change to the draft contract goes unnoticed.
   */
  describe('team crests outside the NFL come from the stored team rows', () => {
    const crest = 'https://stored.test/memphis.png'
    function oneTrade(status: string) {
      return [{
        id: `trade-${status}`,
        status,
        proposerRosterId: 'roster-proposer',
        receiverRosterId: 'roster-receiver',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        items: [
          { id: 'item-1', itemType: 'player', fromRosterId: 'roster-proposer', toRosterId: 'roster-receiver', itemReference: 'p1', metadata: { playerName: 'Player One', position: 'G', team: 'Memphis Grizzlies' } },
        ],
      }]
    }
    beforeEach(() => {
      findManyRoster.mockResolvedValue([
        { id: 'roster-proposer', platformUserId: 'user-proposer' },
        { id: 'roster-receiver', platformUserId: 'user-receiver' },
      ])
      findManyAppUser.mockResolvedValue([])
      getStoredTeamLogoResolver.mockResolvedValue((team: string | null | undefined) =>
        String(team ?? '').toLowerCase() === 'memphis grizzlies' ? crest : null)
    })

    it('an NBA trade shows the stored crest for a full team name', async () => {
      findFirstLeague.mockResolvedValue({ id: 'league-1', platform: 'native', platformLeagueId: null, name: 'Hoops', sport: 'NBA' })
      listAfLeagueTrades.mockResolvedValue(oneTrade('pending'))
      const body = (await (await GET(makeRequest('league-1'))).json()) as { activeTrades: Array<{ received: Array<{ teamLogoUrl: string | null }> }> }
      expect(body.activeTrades[0].received[0].teamLogoUrl).toBe(crest)
      expect(getStoredTeamLogoResolver).toHaveBeenCalledWith('NBA')
    })

    it('the commissioner’s executed list uses the league’s sport, not NFL', async () => {
      findFirstLeague.mockResolvedValue({ id: 'league-1', platform: 'native', platformLeagueId: null, name: 'Hoops', sport: 'NBA' })
      isElevatedCommissioner.mockResolvedValue(true)
      listAfLeagueTrades.mockImplementation(async (_id: string, opts?: { status?: string }) =>
        opts?.status === 'processed' ? oneTrade('processed') : [])
      const body = (await (await GET(makeRequest('league-1'))).json()) as { executedTrades: Array<{ sent: Array<{ teamLogoUrl: string | null }> }> }
      // Executed rows are what each side SENT: the proposer's item is under `sent`.
      expect(body.executedTrades[0].sent[0].teamLogoUrl).toBe(crest)
    })

    it('a native trade item that carries only an id is named from the id, not shown as "114"', async () => {
      findFirstLeague.mockResolvedValue({ id: 'league-1', platform: 'manual', platformLeagueId: null, name: 'Hoops', sport: 'NBA' })
      findUniqueLeague.mockResolvedValue({ platform: 'manual' })
      resolveNativeRosterPlayers.mockResolvedValue(new Map([['114', { name: 'Nikola Jokic', position: 'C', team: 'Denver Nuggets', imageUrl: null, sport: 'NBA' }]]))
      listAfLeagueTrades.mockResolvedValue([{
        id: 'trade-ids', status: 'awaiting_commissioner', proposerRosterId: 'roster-proposer', receiverRosterId: 'roster-receiver',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        items: [{ id: 'item-1', itemType: 'player', fromRosterId: 'roster-proposer', toRosterId: 'roster-receiver', itemReference: '114', metadata: {} }],
      }])
      isElevatedCommissioner.mockResolvedValue(true)
      const body = (await (await GET(makeRequest('league-1'))).json()) as { activeTrades: Array<{ sent: Array<{ label: string; sublabel: string | null }>; received: Array<{ label: string; sublabel: string | null }> }> }
      const asset = [...body.activeTrades[0].sent, ...body.activeTrades[0].received][0]
      expect(asset.label).toBe('Nikola Jokic')
      expect(asset.sublabel).toBe('C · DENVER NUGGETS')
      expect(resolveNativeRosterPlayers).toHaveBeenCalledWith(['114'], 'NBA')
    })

    it('an imported league is never looked up through the native resolver', async () => {
      findFirstLeague.mockResolvedValue({ id: 'league-1', platform: 'native', platformLeagueId: null, name: 'Hoops', sport: 'NBA' })
      findUniqueLeague.mockResolvedValue({ platform: 'sleeper' })
      listAfLeagueTrades.mockResolvedValue([{
        id: 'trade-ids', status: 'pending', proposerRosterId: 'roster-proposer', receiverRosterId: 'roster-receiver',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        items: [{ id: 'item-1', itemType: 'player', fromRosterId: 'roster-proposer', toRosterId: 'roster-receiver', itemReference: '114', metadata: {} }],
      }])
      await GET(makeRequest('league-1'))
      expect(resolveNativeRosterPlayers).not.toHaveBeenCalled()
    })

    it('an NFL league never reads the stored rows — the registry already knows every club', async () => {
      listAfLeagueTrades.mockResolvedValue(oneTrade('pending'))
      await GET(makeRequest('league-1'))
      expect(getStoredTeamLogoResolver).not.toHaveBeenCalled()
    })
  })

  it('passes the saved draft through to the response', async () => {
    listAfLeagueTrades.mockResolvedValue([])
    const updatedAt = new Date('2026-02-02T00:00:00.000Z')
    findUniqueTradeDraft.mockResolvedValue({ payload: { give: ['p1'], get: ['p2'] }, updatedAt })

    const res = await GET(makeRequest('league-1'))
    const body = (await res.json()) as { draft: { payload: { give: string[]; get: string[] } } | null }

    expect(body.draft).not.toBeNull()
    expect(body.draft?.payload).toEqual({ give: ['p1'], get: ['p2'] })
    expect(findUniqueTradeDraft).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId_leagueId: { userId: 'user-receiver', leagueId: 'league-1' } } }),
    )
  })

  it('⚠ a null draft is a null field, not a 500 — the table is applied by hand here', async () => {
    /*
     * The route's own comment says a missing table must degrade to null because the
     * migration is applied manually on this project, so the code can land before the
     * column does. That intent is worth a test: it is the difference between the Trade
     * Center falling back to the browser and the whole panel going down over a scratchpad.
     */
    listAfLeagueTrades.mockResolvedValue([])
    findUniqueTradeDraft.mockRejectedValue(new Error('relation "TradeDraft" does not exist'))

    const res = await GET(makeRequest('league-1'))
    const body = (await res.json()) as { draft: unknown; source: string }

    expect(res.status).toBe(200)
    expect(body.draft).toBeNull()
    expect(body.source).toBe('native')
  })
})

/**
 * 🛑 THE GUARD FOR THE CLASS OF BUG, NOT THE INSTANCE.
 *
 * This suite was red for days because the route grew a prisma dependency and the mock
 * did not. Nothing failed until someone ran it, and the error named the route rather
 * than the mock. A census is the cheap check that turns "discovered days later, at the
 * wrong file" into "named on the next run".
 */
describe('🛑 the prisma mock must cover everything the route actually uses', () => {
  it('[control] the census works — a broken regex would pass every test below vacuously', () => {
    /*
     * Without this, a regex that matched nothing would return an empty map, every
     * "missing is empty" assertion below would hold, and the guard would be decorative.
     * Asserts facts the route genuinely contains, so it fails if the file is renamed or
     * the read path breaks.
     */
    const used = censusPrismaUsage(ROUTE_SRC)
    expect(used.size).toBeGreaterThanOrEqual(5)
    expect([...used.keys()]).toContain('league')
    expect(used.get('league')).toContain('findFirst')
    expect(used.get('tradeDraft')).toContain('findUnique')
  })

  it('[control] the census can report a MISSING model — it is not hardcoded to succeed', () => {
    const used = censusPrismaUsage('const x = await prisma.notAModelAnyoneMocked.findUnique({})')
    const mocked = new Set(Object.keys(mockedPrisma as unknown as Record<string, unknown>))
    expect([...used.keys()].filter((m) => !mocked.has(m))).toEqual(['notAModelAnyoneMocked'])
  })

  it('every prisma MODEL the route touches exists on the mock', () => {
    const used = censusPrismaUsage(ROUTE_SRC)
    const mocked = new Set(Object.keys(mockedPrisma as unknown as Record<string, unknown>))
    // Compared as a list so a failure NAMES the missing models rather than saying "false".
    expect([...used.keys()].filter((m) => !mocked.has(m))).toEqual([])
  })

  it('every prisma METHOD the route calls exists on the mock', () => {
    /*
     * One level below the bug that started this. A present model with a missing method
     * fails as `prisma.tradeDraft.upsert is not a function` — equally opaque, and equally
     * pointed at the wrong file.
     */
    const used = censusPrismaUsage(ROUTE_SRC)
    const mock = mockedPrisma as unknown as Record<string, Record<string, unknown> | undefined>
    const missing: string[] = []
    for (const [model, methods] of used) {
      const entry = mock[model]
      if (!entry) continue // owned by the model test above; not reported twice
      for (const method of methods) {
        if (typeof entry[method] !== 'function') missing.push(`${model}.${method}`)
      }
    }
    expect(missing).toEqual([])
  })
})
