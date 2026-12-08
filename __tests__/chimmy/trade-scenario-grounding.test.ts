import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildTradeScenario,
  looksLikeDescribedTrade,
  renderTradeScenarioBlock,
  type TradeScenarioDeps,
} from '@/lib/chimmy/tradeScenarioGrounding'
import { sharedTradeReviewLines } from '@/lib/chimmy/sharedTradeReviewText'
import { screenshotTradeQuestion } from '@/lib/chimmy/tradeOfferEvidence'
import type { TradeAdvice } from '@/lib/decision-os/trade/tradeAdvice'
import type { CanonicalTradeEvaluation } from '@/lib/decision-os/trade/canonicalEvaluator'
import type { CanonicalWorld } from '@/lib/decision-os/world/facts'
import { gradeTrade, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'

/**
 * Chimmy item 8: a described trade, resolved against the league's real rosters and evaluated by
 * the canonical trade evaluator. Everything below the resolver is injected, so these pin the
 * RESOLUTION — which roster gives, which receives, and when to refuse.
 */

const team = (teamId: string, managerUserId: string, displayName: string) =>
  ({ teamId, managerUserId, displayName, ownerName: `${displayName} owner` }) as unknown as CanonicalWorld['teams'][number]
const roster = (rosterId: string, teamId: string, playerIds: string[]) =>
  ({ rosterId, teamId, playerIds }) as unknown as CanonicalWorld['rosters'][number]

const WORLD = {
  league: { sport: 'NFL', season: 2026 },
  teams: [team('t1', 'viewer-1', 'My Team'), team('t2', 'rival-2', 'Rival'), team('t3', 'other-3', 'Third')],
  rosters: [
    roster('r1', 't1', ['p-bijan', 'p-allen-qb', 'p-mhj-mine']),
    roster('r2', 't2', ['p-puka', 'p-allen-lb']),
    roster('r3', 't3', ['p-lamb', 'p-allen-lb2']),
  ],
} as unknown as CanonicalWorld

const NAMES = new Map<string, { name: string | null; position: string | null }>([
  ['p-bijan', { name: 'Bijan Robinson', position: 'RB' }],
  ['p-allen-qb', { name: 'Josh Allen', position: 'QB' }],
  ['p-mhj-mine', { name: 'Garrett Wilson', position: 'WR' }],
  ['p-puka', { name: 'Puka Nacua', position: 'WR' }],
  ['p-allen-lb', { name: 'Josh Allen', position: 'LB' }],
  ['p-lamb', { name: 'CeeDee Lamb', position: 'WR' }],
  ['p-allen-lb2', { name: 'Josh Allen', position: 'DL' }],
])

function evaluation(over: Partial<CanonicalTradeEvaluation> = {}): CanonicalTradeEvaluation {
  return {
    decisionType: 'manager.trade.evaluate',
    proposalId: 'chimmy-scenario',
    evaluatedAt: '2026-09-16T00:00:00.000Z',
    action: 'counter',
    recommendation: 'x',
    valueGiven: 8450,
    valueReceived: 7900,
    valueDelta: -550,
    grade: 'C+',
    fairnessScore: 70,
    confidenceScore: 80,
    coverageStatus: 'complete',
    coveragePct: 100,
    memo: {} as CanonicalTradeEvaluation['memo'],
    rosterImpact: {
      startingPointsBefore: 118.4,
      startingPointsAfter: 116.9,
      startingPointsDelta: -1.5,
      blockedReason: null,
      unpricedExcluded: 0,
      depth: [],
      replacement: [],
      unit: 'league_points_week',
      week: 3,
    },
    ...over,
  }
}

/* THE grade for 8450 out, 7900 in — built by the real scale, so the letter is the one every surface shows. */
const ONE_GRADE: TradeGradeView = gradeTrade({
  giveValue: 8450,
  getValue: 7900,
  giveMarket: 8450,
  getMarket: 7900,
  unpriced: 0,
  giveCount: 1,
  getCount: 1,
  basis: 'Dynasty · 1QB · 12 teams · PPR',
  scoringApplied: false,
  needApplied: false,
  needGap: null,
  lines: [],
  moves: [],
})

let deps: TradeScenarioDeps
const resolveWorld = vi.fn()
const loadPlayerNames = vi.fn()
const evaluate = vi.fn()
const grade = vi.fn()
const saveReceipt = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  resolveWorld.mockResolvedValue(WORLD)
  loadPlayerNames.mockResolvedValue(NAMES)
  evaluate.mockResolvedValue(evaluation())
  grade.mockResolvedValue(ONE_GRADE)
  saveReceipt.mockResolvedValue({ id: 'rcpt_chimmy' })
  deps = { resolveWorld, loadPlayerNames, evaluate, grade, saveReceipt }
})

const run = (message: string, userId = 'viewer-1') =>
  buildTradeScenario({ message, leagueId: 'league-1', userId }, deps)

describe('the shared Trade OS offer review', () => {
  it.each(['sleeper', 'yahoo'])('uses verified teams and the canonical grade for a %s screenshot and returns priced alternatives', async (provider) => {
    resolveWorld.mockResolvedValue({ ...WORLD, provenance: { provider } })
    const loadAdvice = vi.fn(async (): Promise<TradeAdvice> => ({
      action: 'counter', headline: 'Ask for a counteroffer', reasons: ['The league value favors the other team.'],
      leagueValuePct: -12, partner: null,
      you: { name: 'My Team', futureAssets: 0, rosterGap: null,
        lineup: { before: 20, after: 34, delta: 14, unit: 'fantasy points', period: 'League scoring',
          starts: ['Puka Nacua'], leaves: [], slotChanges: [{ slot: 'WR', before: [], after: ['Puka Nacua'], vacanciesBefore: 1, vacanciesAfter: 0 }] },
        season: { label: 'Playoff bubble', detail: 'League standings', eliminated: false, currentPlayoffPct: 51, offerPlayoffPct: 55 },
      },
      options: { goal: 'win-now', unit: 'fantasy points', period: 'League scoring', note: null, injuries: [], waiver: null,
        alternatives: [{ team: 'Third', teamId: 'r3', give: { id: 'p-bijan', name: 'Bijan Robinson', position: 'RB' },
          get: { id: 'p-lamb', name: 'CeeDee Lamb', position: 'WR' }, lineupGain: 18, partnerGain: 1, leagueValuePct: 0,
          giveValue: 30, getValue: 30, openingFilled: true, betterThanOffer: true, reasons: ['Fills an open starting position.'] }],
      },
    }))
    const evidence = screenshotTradeQuestion('Trade team: My Team\nTrade gives: Bijan Robinson\nTrade receives: Puka Nacua')
    const args = { message: evidence.question!, leagueId: 'league-1', userId: 'viewer-1',
      review: { expectedAssetCount: evidence.assetCount, alternatives: { goal: 'win-now' as const } } }
    const world = { ...deps, loadAdvice, loadForeignRosterIds: async () => new Map(WORLD.rosters.map((row) => [row.rosterId, row.playerIds])) }
    const scenario = await buildTradeScenario(args, world)
    expect(loadAdvice).toHaveBeenCalledWith(expect.objectContaining({ viewerRosterId: 'r1', opponentRosterId: 'r2', grade: ONE_GRADE,
      give: [expect.objectContaining({ name: 'Bijan Robinson' })], get: [expect.objectContaining({ name: 'Puka Nacua' })],
      alternatives: { goal: 'win-now' } }))
    expect(scenario).toMatchObject({ status: 'ready', lineup: { delta: 14 }, recommendation: { action: 'counter' } })
    if (scenario?.status !== 'ready') throw Error('Expected reviewed offer')
    expect(sharedTradeReviewLines(scenario).join(' ')).toContain('Better projected fit than the original offer with Third. Send Bijan Robinson for CeeDee Lamb.')
    expect(renderTradeScenarioBlock(scenario)).toContain('Modeled playoff chance moves from 51% to 55%.')
    loadAdvice.mockClear()
    await buildTradeScenario({ ...args, review: { ...args.review, expectedAssetCount: 3 } }, world)
    expect(loadAdvice).not.toHaveBeenCalled()
  })

  it('uses the named original franchise for a traded-in pick', async () => {
    const teams = WORLD.teams.map((entry) => ({ ...entry, source: { sourceTeamId: 'provider-' + entry.teamId, sourceManagerId: null } }))
    resolveWorld.mockResolvedValue({ ...WORLD, teams, league: { ...WORLD.league, isDynasty: true } })
    const s = await run('Should I trade Bijan Robinson for Puka Nacua and a 2027 1st Rd (Third)?')
    expect(s).toMatchObject({ status: 'ready', partnerTeamName: 'Rival' })
    expect(grade.mock.calls[0]?.[0].get.assets).toContainEqual(expect.objectContaining({ kind: 'pick', originalRosterId: 'provider-t3' }))
  })

  it('keeps an explicit devy pick off the rookie pick chart', async () => {
    resolveWorld.mockResolvedValue({ ...WORLD, league: { ...WORLD.league, isDynasty: true } })
    const s = await run('Should I trade Bijan Robinson and a 2027 devy 1st for Puka Nacua?')
    expect(grade.mock.calls[0]?.[0].give.assets).toContainEqual(expect.objectContaining({ kind: 'pick', year: 2027, round: 1, pool: 'devy' }))
    expect(s).toMatchObject({ status: 'ready', give: expect.arrayContaining([expect.objectContaining({ name: '2027 devy 1st-round pick' })]) })
    expect(renderTradeScenarioBlock(s!)).not.toContain('average dynasty market price (FantasyCalc)')
  })
})

describe('a described trade is resolved against real rosters', () => {
  it('resolves a trade when both stores carry identical rosters for the same teams', async () => {
    resolveWorld.mockResolvedValue({ ...WORLD, rosters: [
      ...WORLD.rosters,
      roster('r1-copy', 't1', [...WORLD.rosters[0]!.playerIds].reverse()),
      roster('r2-copy', 't2', [...WORLD.rosters[1]!.playerIds].reverse()),
    ] })
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    expect(s?.status).toBe('ready')
    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({ proposerRosterId: 'r1', receiverRosterId: 'r2' })
  })

  it('keeps conflicting snapshots of the same team ambiguous', async () => {
    resolveWorld.mockResolvedValue({ ...WORLD, rosters: [
      ...WORLD.rosters,
      roster('r2-conflict', 't2', ['p-puka']),
    ] })
    expect(await run('Should I trade Bijan Robinson for Puka Nacua?')).toMatchObject({ status: 'unresolved', reason: 'ambiguous_player' })
    expect(evaluate).not.toHaveBeenCalled()
  })

  it('does not collapse the same player across different or unidentified teams', async () => {
    for (const teamId of ['t3', null]) {
      resolveWorld.mockResolvedValue({ ...WORLD, rosters: [
        ...WORLD.rosters,
        roster('r2-copy', teamId as string, [...WORLD.rosters[1]!.playerIds]),
      ] })
      expect(await run('Should I trade Bijan Robinson for Puka Nacua?')).toMatchObject({ status: 'unresolved', reason: 'ambiguous_player' })
    }
    expect(evaluate).not.toHaveBeenCalled()
  })

  it('counts a repeated player id within one roster once', async () => {
    resolveWorld.mockResolvedValue({ ...WORLD, rosters: WORLD.rosters.map(r =>
      r.rosterId === 'r2' ? { ...r, playerIds: [...r.playerIds, 'p-puka'] } : r) })
    expect((await run('Should I trade Bijan Robinson for Puka Nacua?'))?.status).toBe('ready')
  })

  it('gives the viewer\'s player and receives the partner\'s', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    expect(s.give.map((p) => p.playerId)).toEqual(['p-bijan'])
    expect(s.get.map((p) => p.playerId)).toEqual(['p-puka'])
    expect(s.partnerTeamName).toBe('Rival')

    const [args, evalDeps] = evaluate.mock.calls[0]!
    expect(args).toMatchObject({
      leagueId: 'league-1',
      proposerRosterId: 'r1',
      receiverRosterId: 'r2',
      viewerRosterId: 'r1',
      includeRosterImpact: true,
    })
    expect(args.assets).toEqual([
      expect.objectContaining({ playerId: 'p-bijan', fromRosterId: 'r1', toRosterId: 'r2', assetType: 'player' }),
      expect.objectContaining({ playerId: 'p-puka', fromRosterId: 'r2', toRosterId: 'r1', assetType: 'player' }),
    ])
    // The loaded world is handed on, not fetched twice.
    expect(await evalDeps.resolveWorld('league-1')).toBe(WORLD)
    expect(resolveWorld).toHaveBeenCalledTimes(1)
  })

  it('orients by roster, not by word order', async () => {
    const s = await run('Would you do Puka Nacua for Bijan Robinson?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    expect(s.give.map((p) => p.playerId)).toEqual(['p-bijan'])
    expect(s.get.map((p) => p.playerId)).toEqual(['p-puka'])
  })

  it('finds the name inside a run that opens with a capitalised verb', async () => {
    const s = await run('Trade Bijan Robinson for Puka Nacua')
    expect(s?.status).toBe('ready')
  })

  it('carries value and lineup, and never a playoff number', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.value).toMatchObject({ given: 8450, received: 7900, delta: -550, grade: 'C', label: 'Even' })
    expect(s.lineup).toEqual({ before: 118.4, after: 116.9, delta: -1.5, unit: 'league_points_week' })
    expect(s.lineupWeek).toBe(3)
    expect(s.playoffOdds.available).toBe(false)
  })

  it('goes through the one trade engine: the receipt is saved and named, and the partner letter is its exact mirror', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(saveReceipt).toHaveBeenCalledTimes(1)
    expect(saveReceipt.mock.calls[0]![0]).toMatchObject({ surface: 'chimmy', leagueId: 'league-1', userId: 'viewer-1' })
    expect(s.receiptId).toBe('rcpt_chimmy')
    expect(s.value.partnerGrade).toBeTruthy()
    const block = renderTradeScenarioBlock(s)
    expect(block).toContain('Evaluation receipt: rcpt_chimmy.')
    expect(block).toMatch(/side grades /)
    // Both rosters' lineup effects are measured; the viewer's is the one shown.
    expect(evaluate).toHaveBeenCalledWith(expect.objectContaining({ viewerRosterId: 'r1' }), expect.anything())
  })
})

describe('the same name on two rosters (the QB and the IDP Josh Allen)', () => {
  it('is narrowed by the roster the side needs', async () => {
    const s = await run('Should I trade Josh Allen for Puka Nacua?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    expect(s.give).toEqual([{ playerId: 'p-allen-qb', name: 'Josh Allen', position: 'QB' }])
  })

  it('is refused when it still matches two other teams', async () => {
    const s = await run('Should I trade Bijan Robinson for Josh Allen?')
    expect(s).toMatchObject({ status: 'unresolved', reason: 'ambiguous_player' })
    expect(evaluate).not.toHaveBeenCalled()
  })
})

describe('it refuses rather than guessing', () => {

  it('a player who is not on any roster, and names him', async () => {
    const s = await run('Should I trade Bijan Robinson for Ja\'Marr Chase?')
    expect(s).toMatchObject({ status: 'unresolved', reason: 'players_not_rostered' })
    if (s?.status === 'unresolved') expect(s.detail).toContain("Ja'Marr Chase")
    expect(evaluate).not.toHaveBeenCalled()
  })

  it('a viewer with no claimed team in the league', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?', 'stranger-9')
    expect(s).toMatchObject({ status: 'unresolved', reason: 'no_viewer_roster' })
  })

  it('a league that will not load', async () => {
    resolveWorld.mockResolvedValue(null)
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    expect(s).toMatchObject({ status: 'unresolved', reason: 'no_league_world' })
  })

  it('a lineup evaluator that throws keeps the grade, and says why the lineup is missing', async () => {
    evaluate.mockRejectedValue(new Error('boom'))
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.value.grade).toBe('C')
    expect(s.lineup).toBeNull()
    expect(s.lineupUnavailable).toBe('boom')
  })
})

describe('draft picks', () => {
  it.each([
    'Should I trade Bijan Robinson for Puka Nacua and a 2027 1st?',
    'Bijan Robinson for Puka Nacua plus a first-round pick',
    'Bijan Robinson for Puka Nacua and a 2nd',
    'Bijan Robinson for Puka Nacua and a first',
    'Bijan Robinson for Puka Nacua and two future firsts',
    'Bijan Robinson for Puka Nacua and a pick',
  ])('refuses in a redraft league, where a pick has no market price: %s', async (message) => {
    /*
     * ⚠ CHANGED ON PURPOSE (2026-09-22). This used to refuse BEFORE loading the league; picks are now
     * evaluated in DYNASTY leagues, so the league must be read to know which kind it is.
     */
    const s = await run(message)
    expect(s).toMatchObject({ status: 'unresolved', reason: 'includes_picks' })
    expect(evaluate).not.toHaveBeenCalled()
  })

  it.each([
    'Should I trade Bijan Robinson for Puka Nacua first, or wait?',
    "Bijan Robinson for Puka Nacua? I'm in 1st place",
    'Bijan Robinson for Puka Nacua, he is a 2nd-string back anyway',
    'Bijan Robinson for Puka Nacua, is that a first-time mistake?',
  ])('is not fooled by an ordinary ordinal: %s', async (message) => {
    const s = await run(message)
    expect(s?.status).toBe('ready')
  })
})

describe('lineup availability is reported, not invented', () => {
  it('passes the evaluator\'s blocked reason through', async () => {
    evaluate.mockResolvedValue(
      evaluation({
        rosterImpact: {
          startingPointsBefore: null,
          startingPointsAfter: null,
          startingPointsDelta: null,
          blockedReason: 'Puka Nacua has no projection',
          unpricedExcluded: 0,
          depth: [],
          replacement: [],
          unit: 'league_points_week',
          week: null,
        },
      }),
    )
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.lineup).toBeNull()
    expect(s.lineupUnavailable).toBe('Puka Nacua has no projection')
  })

  it('says why when the evaluator could not produce one at all', async () => {
    evaluate.mockResolvedValue(evaluation({ rosterImpact: null }))
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.lineup).toBeNull()
    expect(s.lineupUnavailable).toMatch(/could not be priced/)
  })
})

describe('what is not a described trade', () => {
  it.each(['Is Bijan Robinson a buy?', 'Bijan Robinson or Puka Nacua this week?', 'trade for someone good'])(
    'returns null: %s',
    async (message) => {
      expect(looksLikeDescribedTrade(message)).toBe(false)
      expect(await run(message)).toBeNull()
      expect(resolveWorld).not.toHaveBeenCalled()
    },
  )
})

/*
 * 🛑 THE LETTER IS THE ONE GRADE, NOT THE CANONICAL EVALUATOR'S. The evaluator's `grade` is one
 * fairness letter for BOTH teams ('C+' here); the one grade is the viewer's, on league value, and is
 * the letter the Trade Center and the offer cards show for the same deal.
 */
describe('the grade is the one every surface shows', () => {
  it("takes the one grader's letter and ignores the evaluator's", async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.value.grade).toBe('C')
    expect(evaluation().grade).toBe('C+') // positive control: the evaluator really did say something else
    expect(grade).toHaveBeenCalledWith({
      leagueId: 'league-1',
      userId: 'viewer-1',
      give: { assets: [{ kind: 'player', name: 'Bijan Robinson', rosterPlayerId: 'p-bijan',
        providerIdentity: { provider: 'sleeper', id: 'p-bijan', position: 'RB' } }], unpriceable: [] },
      get: { assets: [{ kind: 'player', name: 'Puka Nacua', rosterPlayerId: 'p-puka',
        providerIdentity: { provider: 'sleeper', id: 'p-puka', position: 'WR' } }], unpriceable: [] },
    })
  })

  it('a withheld grade is said to be withheld, and the model is told not to grade it', async () => {
    grade.mockResolvedValue({ graded: false, reason: 'Puka Nacua has no value on this league’s chart.', basis: null })
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.value).toMatchObject({ grade: null, given: null, withheld: 'Puka Nacua has no value on this league’s chart.' })
    expect(renderTradeScenarioBlock(s)).toContain(
      '- Grade: NOT GRADED — Puka Nacua has no value on this league’s chart. Do not grade it yourself.',
    )
  })

  it('a grader that throws is a withheld grade, not a lost scenario', async () => {
    grade.mockRejectedValue(new Error('db down'))
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    expect(s?.status).toBe('ready')
    if (s?.status === 'ready') expect(s.value.grade).toBeNull()
  })
})

describe('the prompt block', () => {
  it('states the numbers and forbids estimating playoff odds', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    const block = renderTradeScenarioBlock(s!)
    expect(block).toContain('You give: Bijan Robinson (RB). You get: Puka Nacua (WR) from Rival.')
    expect(block).toContain(
      "League value (Dynasty · 1QB · 12 teams · PPR): you send 8450, you receive 7900 (-550); grade C — Even (Rival's side grades C). This is the same grade the Trade Center gives this trade. Quote these letters exactly; state no other grade.",
    )
    expect(block).toContain(
      "Starting lineup, week 3 projections scored under this league's own rules: 118.4 before, 116.9 after (-1.5). This is one week, not the rest of the season",
    )
    expect(block).not.toMatch(/per game/)
    expect(block).toMatch(/Playoff odds: not computed\..*Do not estimate them\./)
  })

  it('tells the model not to present a comparison it does not have', async () => {
    const s = await run('Should I trade Bijan Robinson for Ja\'Marr Chase?')
    const block = renderTradeScenarioBlock(s!)
    expect(block).toMatch(/^TRADE SCENARIO: NOT COMPUTED\./)
    expect(block).toContain('Do not present a before/after comparison')
  })
})

/*
 * 🛑 DYNASTY TRADES ARE MOSTLY PICKS, AND EVERY ONE OF THEM WAS REFUSED. In a dynasty league a pick is
 * now an asset on the side it is written on, priced by the evaluator off the dynasty pick market.
 */
describe('draft picks in a dynasty league', () => {
  const DYNASTY = { ...WORLD, league: { ...WORLD.league, isDynasty: true } } as unknown as CanonicalWorld
  beforeEach(() => resolveWorld.mockResolvedValue(DYNASTY))

  it('adds a pick you give as your own pick, from you to the partner', async () => {
    const s = await run('Should I trade Bijan Robinson and my 2027 1st for Puka Nacua?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    const [args] = evaluate.mock.calls[0]!
    expect(args.assets).toEqual([
      expect.objectContaining({ playerId: 'p-bijan', fromRosterId: 'r1', toRosterId: 'r2' }),
      expect.objectContaining({
        assetType: 'draft_pick',
        pickSeason: 2027,
        pickRound: 1,
        fromRosterId: 'r1',
        toRosterId: 'r2',
        pickOriginalRosterId: 'r1',
      }),
      expect.objectContaining({ playerId: 'p-puka', fromRosterId: 'r2', toRosterId: 'r1' }),
    ])
    expect(s.give.map((p) => p.name)).toEqual(['Bijan Robinson', '2027 1st-round pick'])
    expect(s.picks).toBe(1)
    // The one grade prices the pick too, by season and round.
    expect(grade.mock.calls[0]![0].give.assets).toEqual([
      expect.objectContaining({ kind: 'player', name: 'Bijan Robinson', rosterPlayerId: 'p-bijan' }),
      { kind: 'pick', year: 2027, round: 1 },
    ])
  })

  it("adds a pick you receive as the partner's own pick, and orients by the players", async () => {
    const s = await run('Would you do Puka Nacua and a 2028 2nd for Bijan Robinson?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    const [args] = evaluate.mock.calls[0]!
    expect(args.assets).toContainEqual(
      expect.objectContaining({ assetType: 'draft_pick', pickSeason: 2028, pickRound: 2, fromRosterId: 'r2', toRosterId: 'r1', pickOriginalRosterId: 'r2' }),
    )
    expect(s.get.map((p) => p.name)).toEqual(['Puka Nacua', '2028 2nd-round pick'])
  })

  it('evaluates a pick-for-player trade (one name is enough when a pick is the other asset)', async () => {
    const s = await run('my 2027 1st for Puka Nacua?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    expect(s.give.map((p) => p.name)).toEqual(['2027 1st-round pick'])
    expect(s.get.map((p) => p.playerId)).toEqual(['p-puka'])
  })

  it('tells the model the pick is priced at the round average, not a slot', async () => {
    const s = await run('Should I trade Bijan Robinson and my 2027 1st for Puka Nacua?')
    expect(renderTradeScenarioBlock(s!)).toMatch(/round's average dynasty market price/)
  })

  it.each([
    ['Bijan Robinson for Puka Nacua and a 1st', 'pick_season_unclear'],
    ['Bijan Robinson for Puka Nacua and a first-round pick', 'pick_season_unclear'],
    ['Bijan Robinson for Puka Nacua and picks', 'pick_unclear'],
    ['Bijan Robinson for Puka Nacua and two future firsts', 'pick_unclear'],
    ['Bijan Robinson for Puka Nacua and a 2025 1st', 'pick_season_past'],
    ['Bijan Robinson for a 2027 1st', 'pick_partner_unclear'],
  ])('refuses %s (%s) instead of guessing', async (message, reason) => {
    const s = await run(message)
    expect(s).toMatchObject({ status: 'unresolved', reason })
    expect(evaluate).not.toHaveBeenCalled()
  })
})

describe('reported KBFL screenshot package', () => {
  it.each([
    'Should I trade Quincy Williams and Carson Schwesinger for Tyrone Tracy and Ryan Fitzgerald and 2027 1st?',
    'Should I trade Tyrone Tracy and Ryan Fitzgerald and 2027 1st for Quincy Williams and Carson Schwesinger?',
  ])('preserves IDP, kicker and future pick, oriented by actual ownership: %s', async message => {
    resolveWorld.mockResolvedValue({ ...WORLD, league: { ...WORLD.league, isDynasty: true }, rosters: [roster('r1', 't1', ['qw', 'cs']), roster('r2', 't2', ['tt', 'rf'])] })
    loadPlayerNames.mockResolvedValue(new Map([
      ['qw', { name: 'Quincy Williams', position: 'LB' }], ['cs', { name: 'Carson Schwesinger', position: 'LB' }],
      ['tt', { name: 'Tyrone Tracy Jr.', position: 'RB' }], ['rf', { name: 'Ryan Fitzgerald', position: 'K' }],
    ]))
    const out = await run(message)
    expect(out?.status).toBe('ready')
    if (out?.status !== 'ready') return
    expect(out.give.map(p => p.playerId)).toEqual(['qw', 'cs'])
    expect(out.get.map(p => p.name)).toEqual(['Tyrone Tracy Jr.', 'Ryan Fitzgerald', '2027 1st-round pick'])
    expect(grade.mock.calls[0][0].get.assets).toContainEqual({ kind: 'pick', year: 2027, round: 1 })
    expect(evaluate.mock.calls[0][0].assets).toHaveLength(5)
  })
})

/*
 * The Sleeper DM card (AFC Dreaming!, 2026-09-30): "@TheCiege24 — 2028 2nd Rd (JeffersonTD)" and
 * "@JeffersonTD — B. Allen RB-NYJ". Chimmy answered "a draft pick is mentioned but I could not tell
 * which one": "Rd" was not a pick word, "B. Allen" matched nobody, and a trade where the viewer
 * receives only a pick had no way to know whose pick it is — the bracket says.
 */
describe('the Sleeper DM card', () => {
  const CARD_WORLD = {
    league: { sport: 'NFL', season: 2026, isDynasty: true },
    teams: [team('t1', 'viewer-1', 'TheCiege24'), team('t2', 'jeff-2', 'JeffersonTD'), team('t3', 'other-3', 'Third')],
    rosters: [roster('r1', 't1', ['p-ballen', 'p-bijan']), roster('r2', 't2', ['p-puka']), roster('r3', 't3', ['p-lamb'])],
  } as unknown as CanonicalWorld
  beforeEach(() => {
    resolveWorld.mockResolvedValue(CARD_WORLD)
    loadPlayerNames.mockResolvedValue(new Map([
      ['p-ballen', { name: 'Braelon Allen', position: 'RB' }],
      ['p-bijan', { name: 'Bijan Robinson', position: 'RB' }],
      ['p-puka', { name: 'Puka Nacua', position: 'WR' }],
      ['p-lamb', { name: 'CeeDee Lamb', position: 'WR' }],
    ]))
  })

  it('B. Allen for JeffersonTD’s 2028 2nd: the abbreviated name resolves and the bracket names the partner', async () => {
    const s = await run('Should I trade B. Allen for 2028 2nd Rd (JeffersonTD)?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    expect(s.give.map((p) => p.playerId)).toEqual(['p-ballen'])
    expect(s.get.map((p) => p.name)).toEqual(['2028 2nd-round pick'])
    expect(evaluate.mock.calls[0]![0].assets).toContainEqual(
      expect.objectContaining({ assetType: 'draft_pick', pickSeason: 2028, pickRound: 2, fromRosterId: 'r2', toRosterId: 'r1' }),
    )
  })

  it('still refuses when the bracket names nobody in the league, or no bracket is given', async () => {
    expect(await run('Should I trade B. Allen for 2028 2nd Rd (Stranger)?')).toMatchObject({ status: 'unresolved', reason: 'pick_partner_unclear' })
    expect(await run('Should I trade B. Allen for a 2028 2nd?')).toMatchObject({ status: 'unresolved', reason: 'pick_partner_unclear' })
    expect(evaluate).not.toHaveBeenCalled()
  })

  it('an initial that fits two players matches neither', async () => {
    loadPlayerNames.mockResolvedValue(new Map([
      ['p-ballen', { name: 'Braelon Allen', position: 'RB' }],
      ['p-bijan', { name: 'Brandon Allen', position: 'QB' }],
      ['p-puka', { name: 'Puka Nacua', position: 'WR' }],
    ]))
    const s = await run('Should I trade B. Allen for Puka Nacua?')
    expect(s?.status).not.toBe('ready')
  })
})

/*
 * Chimmy cites the market evidence (owner's call, 2026-11-22): the reasons in the grade that were MEASURED from
 * completed trades reach the prompt verbatim, so an answer can say why the letter is what it is without inventing one.
 */
describe('the market evidence behind the grade', () => {
  const MARKET = 'AllFantasy trade market +6%: what managers actually paid for him across 41 completed Dynasty · 1QB trades in AllFantasy-connected leagues'
  const POSTURE = 'teams at .600 or better paid +8% for players 27 or older over middle-of-the-table teams across 210 completed trades'
  const PICK = 'AllFantasy pick market +15%: what managers paid for picks like this (next draft) across 88 completed trades, against the standard pick curve'

  it('labels completed-trade evidence separately from scoring and roster adjustments', async () => {
    grade.mockResolvedValue({
      ...ONE_GRADE,
      moves: [{ side: 'get', name: 'Puka Nacua', base: 7400, leagueValue: 7900, reasons: [MARKET, 'PPR scoring: receivers +2%'] }],
      rosterFit: { giveValue: 8450, getValue: 8500, percentDiff: 1, moves: [{ side: 'get', name: 'Puka Nacua', base: 7900, leagueValue: 8500, reasons: [`you cannot fill 1 WR slot; ${POSTURE}`] }] },
    } as TradeGradeView)
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.value.marketEvidence).toEqual([`Puka Nacua: ${MARKET}`, `Puka Nacua: ${POSTURE}`])
    const block = renderTradeScenarioBlock(s)
    expect(block).toContain('Why values moved, measured from completed trades on AllFantasy')
    expect(block).toContain(`  • Puka Nacua: ${POSTURE}`)
    expect(block).toContain('League or roster adjustment · Puka Nacua: PPR scoring: receivers +2%')
    expect(block).toContain('League or roster adjustment · Puka Nacua: you cannot fill 1 WR slot')
  })

  it('no measured reason: no evidence line at all', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    if (s?.status !== 'ready') throw new Error('not ready')
    expect(s.value.marketEvidence).toEqual([])
    expect(renderTradeScenarioBlock(s)).not.toContain('Why values moved')
  })

  it('a pick repriced on the AllFantasy pick market is not described as the FantasyCalc average alone', async () => {
    resolveWorld.mockResolvedValue({ ...WORLD, league: { ...WORLD.league, isDynasty: true } } as unknown as CanonicalWorld)
    grade.mockResolvedValue({ ...ONE_GRADE, moves: [{ side: 'give', name: '2027 1st-round pick', base: 4000, leagueValue: 4600, reasons: [PICK] }] } as TradeGradeView)
    const s = await run('Should I trade Bijan Robinson and my 2027 1st for Puka Nacua?')
    const block = renderTradeScenarioBlock(s!)
    expect(block).toContain(`2027 1st-round pick: ${PICK}`)
    expect(block).toMatch(/on the AllFantasy pick market where shown above/)
    expect(block).not.toMatch(/valued as the giving team's own pick at that round's average/)
  })
})
