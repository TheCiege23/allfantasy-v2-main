import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * A league's second draft. Before this there was no way to create one: a dynasty league never
 * held a rookie draft and a keeper league never drafted for year two.
 */

const m = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  draftSessionFindFirst: vi.fn(),
  draftSessionCreate: vi.fn(),
  seasonFindMany: vi.fn(),
  rosterFindMany: vi.fn(),
  redraftRosterFindMany: vi.fn(),
  dynastyFindUnique: vi.fn(),
  playoffRoundFindFirst: vi.fn(),
  keeperFindMany: vi.fn(),
  leagueUpdate: vi.fn(),
  buildSlotOrder: vi.fn(),
  ensureShell: vi.fn(),
  carry: vi.fn(),
  logAction: vi.fn(),
  pickFindMany: vi.fn(),
  pickUpdateMany: vi.fn(),
  draftSessionUpdate: vi.fn(),
  liveRookieSlots: vi.fn(),
  lotterySlots: vi.fn(),
  entitled: vi.fn(async () => true),
  loadOrder: vi.fn(async (_leagueId: string): Promise<unknown> => null),
}))

vi.mock('@/lib/prisma', () => {
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    draftSession: { create: m.draftSessionCreate, update: m.draftSessionUpdate },
    league: { update: m.leagueUpdate, findUnique: m.leagueFindUnique },
    leagueTeam: { findMany: async () => ['a','b','c','d'].map((id,i) => ({id, externalId: String(i+1), claimedByUserId:null, platformUserId:'user-'+id})) },
    futureDraftPick: { findMany: m.pickFindMany, updateMany: m.pickUpdateMany },
  }
  return {
    prisma: {
      league: { findUnique: m.leagueFindUnique },
      draftSession: { findFirst: m.draftSessionFindFirst },
      redraftSeason: { findMany: m.seasonFindMany },
      roster: { findMany: m.rosterFindMany },
      redraftRoster: { findMany: m.redraftRosterFindMany },
      dynastyLeagueConfig: { findUnique: m.dynastyFindUnique },
      redraftPlayoffRound: { findFirst: m.playoffRoundFindFirst },
      keeperRecord: { findMany: m.keeperFindMany },
      $transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
    },
  }
})
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ buildSlotOrderForLeague: m.buildSlotOrder }))
vi.mock('@/lib/redraft/offseason/ensureNextRedraftSeasonShell', () => ({ ensureNextRedraftSeasonShell: m.ensureShell }))
vi.mock('@/lib/redraft/offseason/carryDynastyRosters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/offseason/carryDynastyRosters')>()),
  carryDynastyRostersForward: m.carry,
}))
vi.mock('@/server/services/auditService', () => ({ logAction: m.logAction }))
vi.mock('@/lib/rookie-order/liveRookieOrderService', () => ({
  resolveLiveRookieDraftSlots: m.liveRookieSlots,
  isLeagueEntitledToLiveRookieOrder: m.entitled,
}))
// The rookie-order engine's season read (the order the settings preview shows). Null: the engine has no
// season to read, so the draft falls back to its own standings sort.
vi.mock('@/lib/rookie-order/loadRookieOrderInput', () => ({ loadRookieOrderInput: m.loadOrder }))
vi.mock('@/lib/draft-lottery/rookieDraftLottery', () => ({
  ensureRookieDraftLottery: async (input: unknown) => {
    const slotOrder = await m.lotterySlots(input)
    return slotOrder ? { slotOrder, ranNow: false, seed: 'seed' } : null
  },
}))

import {
  championAndRunnerUp,
  createNextLeagueDraft,
  draftRosterIdForOwner,
  placeKeeperRounds,
  rookieOrderFromStandings,
} from '@/lib/live-draft-engine/createNextLeagueDraft'

const completedDraft = {
  id: 'draft-1',
  status: 'completed',
  rounds: 15,
  teamCount: 4,
  draftType: 'snake',
  thirdRoundReversal: false,
  timerSeconds: 90,
  aiAutoPick: false,
  cpuAutoPick: true,
  alphabeticalSort: false,
  sportType: 'NFL',
  auctionBudgetPerTeam: null,
  devyConfig: null,
  c2cConfig: null,
  onClockTradeTimerBehavior: 'inherit_remaining',
  inDraftPlayerTradesEnabled: true,
  customRankingsEnabled: true,
}

const draftRosters = [
  { id: 'R-a', platformUserId: 'user-a' },
  { id: 'R-b', platformUserId: 'user-b' },
  { id: 'R-c', platformUserId: 'user-c' },
  { id: 'R-d', platformUserId: 'orphan-d' },
]

// Last season: b worst (2-11), then d (orphan), then c; a won the title over c... c lost the final.
const lastSeason = [
  { id: 's-a', ownerId: 'user-a', ownerName: 'A', teamName: 'Team A', wins: 9, losses: 4, ties: 0, pointsFor: 1500 },
  { id: 's-b', ownerId: 'user-b', ownerName: 'B', teamName: 'Team B', wins: 2, losses: 11, ties: 0, pointsFor: 1100 },
  { id: 's-c', ownerId: 'user-c', ownerName: 'C', teamName: 'Team C', wins: 10, losses: 3, ties: 0, pointsFor: 1600 },
  { id: 's-d', ownerId: 'roster:R-d', ownerName: 'D', teamName: 'Team D', wins: 5, losses: 8, ties: 0, pointsFor: 1300 },
]

function league(overrides: Record<string, unknown> = {}) {
  return {
    id: 'L1',
    sport: 'NFL',
    leagueType: 'dynasty',
    isDynasty: true,
    keeperCount: 0,
    leagueSize: 4,
    lifecycleState: 'offseason',
    lifecycleMetadata: {},
    userId: 'commish',
    ...overrides,
  }
}

/** The automatic rookie order saved switched on (worst record first is also the default with nothing saved). */
const AUTO_ON = (mode: 'worst_to_first' | 'reverse_max_pf' = 'worst_to_first') => ({
  settings: { rookie_draft_order: { enabled: true, mode } },
})

beforeEach(() => {
  vi.clearAllMocks()
  m.draftSessionFindFirst.mockResolvedValue(completedDraft)
  m.rosterFindMany.mockResolvedValue(draftRosters)
  m.draftSessionCreate.mockResolvedValue({ id: 'draft-2' })
  m.leagueUpdate.mockResolvedValue({})
  m.logAction.mockResolvedValue({ id: 'audit' })
  m.carry.mockResolvedValue({ rostersMatched: 4, playersCopied: 60, playersAlreadyPresent: 0, unmatchedOwnerIds: [] })
  m.buildSlotOrder.mockResolvedValue(
    draftRosters.map((r, i) => ({ slot: i + 1, rosterId: r.id, displayName: `Team ${i + 1}` })),
  )
  m.dynastyFindUnique.mockResolvedValue(null)
  m.playoffRoundFindFirst.mockResolvedValue({
    matchups: [{ homeRosterId: 's-a', awayRosterId: 's-c', winnerRosterId: 's-a', nextMatchupId: null }],
  })
  m.keeperFindMany.mockResolvedValue([])
  m.pickFindMany.mockResolvedValue([])
  m.pickUpdateMany.mockResolvedValue({ count: 0 })
  m.loadOrder.mockResolvedValue(null)
  m.draftSessionUpdate.mockResolvedValue({})
  m.liveRookieSlots.mockResolvedValue(null)
  m.lotterySlots.mockResolvedValue(null)
})

describe('rookie order', () => {
  const rows = lastSeason.map(({ id, wins, losses, ties, pointsFor }) => ({ id, wins, losses, ties, pointsFor }))

  it('reverse standings: worst record first, champion last, runner-up second to last', () => {
    expect(rookieOrderFromStandings(rows, { method: 'reverse_standings', championId: 's-a', runnerUpId: 's-c' })).toEqual([
      's-b',
      's-d',
      's-c',
      's-a',
    ])
  })

  it('max_pf ranks the non-finalists on points alone', () => {
    const tanker = { id: 's-t', wins: 1, losses: 12, ties: 0, pointsFor: 1400 }
    expect(rookieOrderFromStandings([...rows, tanker], { method: 'max_pf', championId: 's-a', runnerUpId: 's-c' })).toEqual([
      's-b',
      's-d',
      's-t',
      's-c',
      's-a',
    ])
  })

  it('maps a season owner to the draft roster a pick is made for', () => {
    expect(draftRosterIdForOwner('user-b', draftRosters)).toBe('R-b')
    expect(draftRosterIdForOwner('roster:R-d', draftRosters)).toBe('R-d')
    expect(draftRosterIdForOwner('roster:gone', draftRosters)).toBeNull()
    expect(draftRosterIdForOwner('nobody', draftRosters)).toBeNull()
  })
})

describe('keeper rounds', () => {
  it('two keepers costing the same round do not claim the same pick', () => {
    const placed = placeKeeperRounds(
      [
        { rosterId: 'R-a', roundCost: 3 },
        { rosterId: 'R-a', roundCost: 3 },
        { rosterId: 'R-b', roundCost: 3 },
      ],
      15,
    )
    expect(placed.map((k) => `${k.rosterId}:${k.roundCost}`)).toEqual(['R-a:3', 'R-a:4', 'R-b:3'])
  })

  it('a cost beyond the last round takes the last round instead of vanishing', () => {
    expect(placeKeeperRounds([{ rosterId: 'R-a', roundCost: 20 }], 15)[0]!.roundCost).toBe(15)
  })
})

describe('createNextLeagueDraft', () => {
  it('refuses while the current draft is still open, and creates nothing', async () => {
    m.leagueFindUnique.mockResolvedValue(league())
    m.draftSessionFindFirst.mockResolvedValue({ ...completedDraft, status: 'in_progress' })
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: false, code: 'DRAFT_STILL_OPEN' })
    expect(m.draftSessionCreate).not.toHaveBeenCalled()
  })

  it('refuses while the season is still being played', async () => {
    m.leagueFindUnique.mockResolvedValue(league())
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'active' }])
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: false, code: 'SEASON_IN_PROGRESS' })
    expect(m.ensureShell).not.toHaveBeenCalled()
    expect(m.draftSessionCreate).not.toHaveBeenCalled()
  })

  it('dynasty: carries rosters into next season and creates a worst-to-first rookie draft (automatic order on)', async () => {
    m.leagueFindUnique.mockResolvedValue(league(AUTO_ON()))
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)
    m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 4, rookieDraftType: 'linear', rookiePickOrderMethod: 'reverse_standings' })

    const r = await createNextLeagueDraft('L1', 'commish')

    expect(r).toMatchObject({ ok: true, kind: 'rookie', seasonId: 'season-2', season: 2027, rounds: 4, orderSource: 'standings' })
    expect(m.ensureShell).toHaveBeenCalledWith('L1', 'season-1')
    expect(m.carry).toHaveBeenCalledWith('L1', 'season-1', 'season-2')
    const data = m.draftSessionCreate.mock.calls[0]![0].data
    expect(data).toMatchObject({
      status: 'pre_draft',
      draftType: 'linear',
      rounds: 4,
      teamCount: 4,
      playerPool: 'rookies_only',
      draftModeLabel: 'rookie',
    })
    expect(data.slotOrder.map((e: { rosterId: string }) => e.rosterId)).toEqual(['R-b', 'R-d', 'R-c', 'R-a'])
    // The offseason refuses every draft action; the league moves to pre_draft with the new draft.
    expect(m.leagueUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lifecycleState: 'pre_draft' }) }),
    )
  })

  it('the created draft takes the rookie-order engine\'s order: Reverse Max PF ranks on true Max PF, not points scored', async () => {
    m.leagueFindUnique.mockResolvedValue(league(AUTO_ON('reverse_max_pf')))
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)
    m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 4, rookieDraftType: 'linear', rookiePickOrderMethod: 'reverse_standings' })
    // B scored the fewest points but left its best lineup on the bench: its Max PF is higher than D's.
    const team = (id: string, maxPf: number, playoffSeed: number | null) => {
      const r = lastSeason.find((x) => x.id === id)!
      return { teamId: id, name: r.teamName, wins: r.wins, losses: r.losses, ties: r.ties, pointsFor: r.pointsFor, maxPf, playoffSeed }
    }
    m.loadOrder.mockResolvedValue({
      source: 'native',
      season: 2026,
      input: {
        teams: [team('s-a', 1700, 1), team('s-b', 1600, null), team('s-c', 1750, 2), team('s-d', 1400, null)],
        regularSeasonComplete: true,
        playoffGames: [{ round: 1, kind: 'championship', teamA: 's-a', teamB: 's-c', winner: 's-a' }],
        lowerBracket: null,
      },
    })

    const r = await createNextLeagueDraft('L1', 'commish')

    expect(r).toMatchObject({ ok: true, orderSource: 'standings' })
    expect(m.loadOrder).toHaveBeenCalledWith('L1')
    // Old sort (points scored): B, D, C, A. True Max PF: D, B, then the final's loser, then the champion.
    expect(m.draftSessionCreate.mock.calls[0]![0].data.slotOrder.map((e: { rosterId: string }) => e.rosterId)).toEqual(['R-d', 'R-b', 'R-c', 'R-a'])
  })

  it('an engine read of a different season (or none) leaves the standings sort in charge', async () => {
    m.leagueFindUnique.mockResolvedValue(league(AUTO_ON()))
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)
    m.loadOrder.mockResolvedValue({
      source: 'imported',
      season: 2026,
      input: { teams: [{ teamId: 'sleeper-1', name: 'X', wins: 0, losses: 0, ties: 0, pointsFor: 0, maxPf: null, playoffSeed: null }], regularSeasonComplete: true, playoffGames: [] },
    })
    await createNextLeagueDraft('L1', 'commish')
    expect(m.draftSessionCreate.mock.calls[0]![0].data.slotOrder.map((e: { rosterId: string }) => e.rosterId)).toEqual(['R-b', 'R-d', 'R-c', 'R-a'])
  })

  describe('a season-total best ball dynasty league is seated fewest points first (best ball audit, finding 8)', () => {
    // b went 2-11 with the second-most points: the record and the points disagree. No playoffs, so no title game.
    const pointsDisagree = lastSeason.map((r) => (r.id === 's-b' ? { ...r, pointsFor: 1550 } : r))
    // The league columns say best ball; the settings never stored league_type, so the columns must reach the rule.
    const cumulative = { best_ball_settings: { matchupFormat: 'cumulative', playoffFormat: 'none', playoffTeams: 0 } }
    const run = async (overrides: Record<string, unknown>) => {
      m.leagueFindUnique.mockResolvedValue(league(overrides))
      m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
      m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
      m.redraftRosterFindMany.mockResolvedValue(pointsDisagree)
      m.playoffRoundFindFirst.mockResolvedValue(null)
      m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 4, rookieDraftType: 'linear', rookiePickOrderMethod: 'reverse_standings' })
      const r = await createNextLeagueDraft('L1', 'commish')
      expect(r).toMatchObject({ ok: true, orderSource: 'standings' })
      return m.draftSessionCreate.mock.calls[0]![0].data.slotOrder.map((e: { rosterId: string }) => e.rosterId)
    }

    it('points, fewest first', async () => {
      expect(await run({ bestBallMode: true, settings: cumulative })).toEqual(['R-d', 'R-a', 'R-b', 'R-c'])
    })

    it('[control] head-to-head best ball keeps worst record first', async () => {
      const h2h = { best_ball_settings: { matchupFormat: 'h2h', playoffFormat: 'bracket', playoffTeams: 2 } }
      expect(await run({ bestBallMode: true, settings: h2h })).toEqual(['R-b', 'R-d', 'R-a', 'R-c'])
    })
  })

  it('native dynasty: a future pick traded last season is on the new owner’s clock', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ platform: 'manual' }))
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)
    m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 4, rookieDraftType: 'linear', rookiePickOrderMethod: 'reverse_standings' })
    // Team B traded its 2027 1st to Team A.
    m.pickFindMany.mockResolvedValue([{ id: 'fp-1', round: 1, originalRosterId: 'R-b', currentOwnerId: 'R-a' }])

    const r = await createNextLeagueDraft('L1', 'commish')

    expect(r).toMatchObject({ ok: true, tradedPicksApplied: 1 })
    expect(m.pickFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { leagueId: 'L1', pickSeason: 2027, status: 'active' } }),
    )
    expect(m.draftSessionUpdate).toHaveBeenCalledWith({
      where: { id: 'draft-2' },
      data: {
        tradedPicks: [expect.objectContaining({ round: 1, originalRosterId: 'R-b', newRosterId: 'R-a', season: '2027' })],
      },
    })
    expect(m.pickUpdateMany).toHaveBeenCalledWith({
      where: { id: { in: ['fp-1'] } },
      data: expect.objectContaining({ status: 'used', usedInDraftSessionId: 'draft-2' }),
    })
  })

  it('maps imported pick owners to native seats without consuming provider rows', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ platform: 'sleeper' }))
    m.pickFindMany.mockResolvedValue([{round: 2, originalRosterId:'1', currentOwnerId:'2'}])
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)

    const r = await createNextLeagueDraft('L1', 'commish')

    expect(r).toMatchObject({ ok: true, tradedPicksApplied: 1 })
    expect(m.draftSessionUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { tradedPicks: [expect.objectContaining({ round:2, originalRosterId:'R-a',newRosterId:'R-b' })] } }))
    expect(m.pickUpdateMany).not.toHaveBeenCalled()
  })

  it('keeper: a full draft with last draft settings and every locked keeper on the board', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ leagueType: 'keeper', isDynasty: false, keeperCount: 2 }))
    // Next season's shell already exists (the keeper window opened in it).
    m.seasonFindMany.mockResolvedValue([
      { id: 'season-2', season: 2027, status: 'setup' },
      { id: 'season-1', season: 2026, status: 'complete' },
    ])
    m.keeperFindMany.mockResolvedValue([
      { rosterId: 'n-a', playerId: 'p1', playerName: 'Player One', position: 'RB', team: 'DAL', costRound: 2 },
      { rosterId: 'n-d', playerId: 'p2', playerName: 'Player Two', position: 'WR', team: 'KC', costRound: 5 },
      { rosterId: 'n-a', playerId: 'p3', playerName: 'Auction Keeper', position: 'TE', team: 'SF', costRound: null },
    ])
    m.redraftRosterFindMany.mockResolvedValue([
      { id: 'n-a', ownerId: 'user-a' },
      { id: 'n-d', ownerId: 'roster:R-d' },
    ])

    const r = await createNextLeagueDraft('L1', 'commish')

    expect(r).toMatchObject({ ok: true, kind: 'standard', seasonId: 'season-2', keepersPlaced: 2, orderSource: 'default' })
    expect(m.ensureShell).not.toHaveBeenCalled()
    expect(m.carry).not.toHaveBeenCalled()
    const data = m.draftSessionCreate.mock.calls[0]![0].data
    expect(data).toMatchObject({ rounds: 15, draftType: 'snake', playerPool: 'all', draftModeLabel: 'standard' })
    expect(data.keeperConfig).toEqual({ maxKeepers: 2 })
    expect(data.keeperSelections).toEqual([
      { rosterId: 'R-a', roundCost: 2, playerName: 'Player One', position: 'RB', team: 'DAL', playerId: 'p1' },
      { rosterId: 'R-d', roundCost: 5, playerName: 'Player Two', position: 'WR', team: 'KC', playerId: 'p2' },
    ])
  })

  it('keeper: next season keeps the reversal round and the timer that changes by round (owner, 2026-12-01)', async () => {
    const timerRules = [{ fromRound: 5, seconds: 600 }]
    m.draftSessionFindFirst.mockResolvedValue({ ...completedDraft, reversalRound: 4, timerRules })
    m.leagueFindUnique.mockResolvedValue(league({ leagueType: 'keeper', isDynasty: false, keeperCount: 2 }))
    m.seasonFindMany.mockResolvedValue([
      { id: 'season-2', season: 2027, status: 'setup' },
      { id: 'season-1', season: 2026, status: 'complete' },
    ])
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, kind: 'standard' })
    const data = m.draftSessionCreate.mock.calls[0]![0].data
    expect(data).toMatchObject({ draftType: 'snake', thirdRoundReversal: false, reversalRound: 4, timerSeconds: 90, timerRules })
  })

  it('keeper: round clocks edited after the last draft finished are the ones the next draft gets', async () => {
    // The edit reaches only the league's list: a finished draft keeps the record it was drafted under.
    const edited = [{ fromRound: 4, seconds: 900 }]
    m.draftSessionFindFirst.mockResolvedValue({ ...completedDraft, timerRules: [{ fromRound: 5, seconds: 600 }] })
    m.leagueFindUnique.mockResolvedValue(league({ leagueType: 'keeper', isDynasty: false, keeperCount: 2, settings: { draft_timer_rules: edited } }))
    m.seasonFindMany.mockResolvedValue([
      { id: 'season-2', season: 2027, status: 'setup' },
      { id: 'season-1', season: 2026, status: 'complete' },
    ])
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, kind: 'standard' })
    expect(m.draftSessionCreate.mock.calls[0]![0].data.timerRules).toEqual(edited)
  })

  it('a rookie draft keeps the timer changes but never inherits the startup draft\'s reversal', async () => {
    m.draftSessionFindFirst.mockResolvedValue({ ...completedDraft, reversalRound: 4, thirdRoundReversal: true, timerRules: [{ fromRound: 3, seconds: 300 }] })
    m.leagueFindUnique.mockResolvedValue(league(AUTO_ON()))
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)
    await createNextLeagueDraft('L1', 'commish')
    const data = m.draftSessionCreate.mock.calls[0]![0].data
    expect(data).toMatchObject({ thirdRoundReversal: false, reversalRound: null, timerRules: [{ fromRound: 3, seconds: 300 }] })
  })

  it('reports a database that still allows one draft per league, instead of a server error', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ leagueType: 'redraft', isDynasty: false }))
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.draftSessionCreate.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }))
    m.draftSessionFindFirst.mockResolvedValueOnce(completedDraft).mockResolvedValueOnce(null)

    const r = await createNextLeagueDraft('L1', 'commish')

    expect(r).toMatchObject({ ok: false, code: 'NEEDS_DATABASE_UPDATE' })
  })
})

/*
 * 🛑 THE DEFAULT `max_pf` METHOD WENT STRAIGHT TO STANDINGS. A saved live rookie order
 * (`liveRookieOrderService.ts`: "the next rookie draft is seated from it automatically") and a stored
 * weighted-lottery result were both ignored on exactly the draft they exist for. They now win, in
 * `buildSlotOrderForLeague`'s precedence: lottery, then the live order, then worst-to-first.
 */
describe('a saved rookie order wins over standings', () => {
  const seat = (ids: string[]) => ids.map((rosterId, i) => ({ slot: i + 1, rosterId, displayName: `T${i + 1}` }))
  const rookieLeague = (overrides: Record<string, unknown> = AUTO_ON('reverse_max_pf')) => {
    m.leagueFindUnique.mockResolvedValue(league(overrides))
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)
    m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 4, rookieDraftType: 'linear', rookiePickOrderMethod: 'max_pf' })
  }
  const seated = () => m.draftSessionCreate.mock.calls[0]![0].data.slotOrder.map((e: { rosterId: string }) => e.rosterId)

  it('max_pf with a saved live order seats the live order', async () => {
    rookieLeague()
    m.liveRookieSlots.mockResolvedValue(seat(['R-c', 'R-a', 'R-d', 'R-b']))
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, orderSource: 'live_rookie_order' })
    expect(seated()).toEqual(['R-c', 'R-a', 'R-d', 'R-b'])
  })

  it('an enabled lottery result wins over the live order too', async () => {
    rookieLeague()
    m.lotterySlots.mockResolvedValue(seat(['R-d', 'R-b', 'R-a', 'R-c']))
    m.liveRookieSlots.mockResolvedValue(seat(['R-c', 'R-a', 'R-d', 'R-b']))
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, orderSource: 'lottery' })
    expect(seated()).toEqual(['R-d', 'R-b', 'R-a', 'R-c'])
  })

  it('a stored order that does not seat every draft roster falls through to standings', async () => {
    rookieLeague()
    m.liveRookieSlots.mockResolvedValue(seat(['R-c', 'R-a', 'R-gone', 'R-b']))
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, orderSource: 'standings' })
  })

  it('asks for THIS draft\'s lottery: one drawn after the previous draft finished', async () => {
    rookieLeague()
    const completedAt = new Date('2026-09-01T02:00:00Z')
    m.draftSessionFindFirst.mockResolvedValue({ ...completedDraft, completedAt, updatedAt: new Date('2026-09-02T00:00:00Z') })
    await createNextLeagueDraft('L1', 'commish')
    expect(m.lotterySlots).toHaveBeenCalledWith({ leagueId: 'L1', season: 2027, previousDraftEndedAt: completedAt, actorUserId: 'commish' })
  })

  it('a weighted lottery league refuses to create a draft when its draw cannot seat every team', async () => {
    rookieLeague()
    m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 4, rookieDraftType: 'linear', rookiePickOrderMethod: 'weighted_lottery' })
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: false, code: 'ROOKIE_LOTTERY_UNAVAILABLE' })
    expect(m.buildSlotOrder).not.toHaveBeenCalled()
    expect(m.draftSessionCreate).not.toHaveBeenCalled()
  })

  it('also refuses a stale draw that includes a departed team', async () => {
    rookieLeague()
    m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 4, rookieDraftType: 'linear', rookiePickOrderMethod: 'lottery' })
    m.lotterySlots.mockResolvedValue(seat(['R-a', 'R-b', 'R-c', 'R-gone']))
    expect(await createNextLeagueDraft('L1', 'commish')).toMatchObject({ ok: false, code: 'ROOKIE_LOTTERY_UNAVAILABLE' })
    expect(m.draftSessionCreate).not.toHaveBeenCalled()
  })

  it('[control] with neither, the automatic order seats worst-to-first from standings', async () => {
    rookieLeague()
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, orderSource: 'standings' })
    expect(seated()[0]).toBe('R-b') // 2-11, the worst team, picks first
    expect(seated().at(-1)).toBe('R-a') // the champion picks last
  })

  it('lowest Max PF is the default: a league that said nothing is seated from standings, with no plan', async () => {
    rookieLeague({})
    m.entitled.mockResolvedValue(false)
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, orderSource: 'standings' })
    expect(seated()[0]).toBe('R-b') // 2-11, the worst team, picks first
    expect(seated().at(-1)).toBe('R-a') // the champion picks last
    expect(m.entitled).not.toHaveBeenCalled()
    m.entitled.mockResolvedValue(true)
  })

  it('switched off: the league takes its own order, not standings', async () => {
    rookieLeague({ settings: { rookie_draft_order: { enabled: false, mode: 'worst_to_first' } } })
    m.buildSlotOrder.mockResolvedValue([{ slot: 1, rosterId: 'R-a', displayName: 'A' }, { slot: 2, rosterId: 'R-b', displayName: 'B' }, { slot: 3, rosterId: 'R-c', displayName: 'C' }, { slot: 4, rosterId: 'R-d', displayName: 'D' }])
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, orderSource: 'default' })
    expect(m.buildSlotOrder).toHaveBeenCalledWith('L1')
    expect(seated()).toEqual(['R-a', 'R-b', 'R-c', 'R-d'])
  })

  it('standard Max PF seating needs no subscription', async () => {
    rookieLeague()
    m.entitled.mockResolvedValueOnce(false)
    const r = await createNextLeagueDraft('L1', 'commish')
    expect(r).toMatchObject({ ok: true, orderSource: 'standings' })
    expect(m.entitled).not.toHaveBeenCalled()
    expect(seated().at(-1)).toBe('R-a')
  })
})

describe('future rookie auctions and traded picks', () => {
  beforeEach(() => {
    m.seasonFindMany.mockResolvedValue([{ id: 'season-1', season: 2026, status: 'complete' }])
    m.ensureShell.mockResolvedValue({ id: 'season-2', season: 2027 })
    m.redraftRosterFindMany.mockResolvedValue(lastSeason)
    m.dynastyFindUnique.mockResolvedValue({ rookieDraftRounds: 2, rookieDraftType: 'auction', rookiePickOrderMethod: 'commissioner' })
    m.pickFindMany.mockResolvedValue([{ id: 'fp-1', status: 'active', round: 1, originalRosterId: 'R-b', currentOwnerId: 'R-a' }])
  })
  it('blocks traded picks under the default policy', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ platform: 'manual' }))
    expect(await createNextLeagueDraft('L1', 'commish')).toMatchObject({ ok: false, code: 'ROOKIE_AUCTION_PICKS_UNRESOLVED' })
  })
  it('stores the budget conversion and pick owners with the auction session', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ platform: 'manual', settings: { rookie_auction: { policy: 'budget', budgetPerTeam: 100, valuesByRound: { '1': 10 } } } }))
    const result = await createNextLeagueDraft('L1', 'commish')
    expect(result).toMatchObject({ ok: true, tradedPicksApplied: 1 })
    expect(m.draftSessionCreate.mock.calls[0][0].data).toMatchObject({ draftType: 'auction', playerPool: 'rookies_only', auctionBudgetPerTeam: 100 })
    expect(m.draftSessionUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { auctionState: { rookieAuction: expect.objectContaining({ policy: 'budget', trades: [expect.objectContaining({ round: 1, originalRosterId: 'R-b', newRosterId: 'R-a' })] }) } } }))
  })
  it('refuses forfeited picks before consuming any pick records', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ platform: 'manual' }))
    m.pickFindMany.mockResolvedValue([{ status: 'forfeited', round: 1, originalRosterId: 'R-b', currentOwnerId: 'R-b' }])
    expect(await createNextLeagueDraft('L1', 'commish')).toMatchObject({ ok: false, code: 'ROOKIE_AUCTION_PICKS_UNRESOLVED' })
    expect(m.pickUpdateMany).not.toHaveBeenCalled()
  })
})

describe('championAndRunnerUp', () => {
  it('reads the title game, never the third-place game that shares its round', async () => {
    m.playoffRoundFindFirst.mockResolvedValue({
      matchups: [
        { homeRosterId: 's-a', awayRosterId: 's-b', winnerRosterId: null, nextMatchupId: null, metadata: { bracketType: 'championship' } },
        { homeRosterId: 's-c', awayRosterId: 's-d', winnerRosterId: 's-c', nextMatchupId: null, metadata: { bracketType: 'third_place' } },
      ],
    })
    expect(await championAndRunnerUp('season-1')).toEqual({ championId: null, runnerUpId: null })
  })

  it('[control] once the title game has a winner it is the one read', async () => {
    m.playoffRoundFindFirst.mockResolvedValue({
      matchups: [
        { homeRosterId: 's-a', awayRosterId: 's-b', winnerRosterId: 's-b', nextMatchupId: null, metadata: { bracketType: 'championship' } },
        { homeRosterId: 's-c', awayRosterId: 's-d', winnerRosterId: 's-c', nextMatchupId: null, metadata: { bracketType: 'third_place' } },
      ],
    })
    expect(await championAndRunnerUp('season-1')).toEqual({ championId: 's-b', runnerUpId: 's-a' })
  })
})
