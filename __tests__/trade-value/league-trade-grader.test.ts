/**
 * The one grader, end to end with the data layer stubbed: league → chart → price → grade.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  prices: new Map<string, number>(),
  chart: [] as Array<{ player: { name: string; position: string }; value: number }>,
  needCalls: 0,
  pricePickCalls: 0,
  /** Every NFL market-chart player price — how a test proves a deal never reached the chart. */
  pricePlayerCalls: 0,
  leagueType: 'dynasty',
  needFactor: 1,
  rosterNeedCalls: [] as unknown[],
  sport: 'NFL',
  guillotineLoads: [] as unknown[],
  zombieLoads: [] as unknown[],
  dynastySettings: false,
  overlayCalls: [] as Array<Record<string, unknown>>,
  overlayResult: undefined as unknown,
  teams: null as unknown,
  teamRequests: [] as unknown[],
}))

// Both teams' rosters and standings (`loadDealTeams.ts`), read only when a deal is graded from the viewer's side.
vi.mock('@/lib/decision-os/trade/loadDealTeams', () => ({
  createDealTeams: () => async (request: unknown) => (h.teamRequests.push(request), h.teams),
}))

// The learned market (owner's call, 2026-11-22): every grade on today's chart loads it. A spy records each load;
// a test may set what it returns, otherwise the real loader runs (against the stubbed, empty prisma).
vi.mock('@/lib/trade-value-console/tradeMarketOverlay', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/trade-value-console/tradeMarketOverlay')>()
  return {
    ...real,
    loadTradeMarketOverlay: async (prisma: unknown, args: Record<string, unknown>) => {
      h.overlayCalls.push(args)
      return h.overlayResult !== undefined ? h.overlayResult : real.loadTradeMarketOverlay(prisma as never, args as never)
    },
  }
})

vi.mock('@/lib/trade-value-console/afLeaguePlayerPrice', () => ({
  loadAfNflMarketQuote: async ({ name }: { name: string }) => h.prices.has(name)
    ? { marketValue: h.prices.get(name), position: 'WR', generatedAt: new Date('2026-09-28T14:27:28.097Z') }
    : null,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/trade-value-console/league-loader', () => ({
  loadLeagueForTrade: async () => ({
    id: 'L1',
    platformLeagueId: null,
    name: 'Dynasty for life',
    sport: h.sport,
    leagueSize: 12,
    isDynasty: h.leagueType === 'zombie' ? h.dynastySettings : true,
    leagueType: h.leagueType,
    scoring: 'ppr',
    settings: { scoring_settings: { rec: 1 }, roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'BN'], isDynasty: h.dynastySettings },
    waiverBudget: 100,
    taxiSlots: 0,
    leagueVariant: 'dynasty',
    bestBallMode: false,
    starters: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX'],
  }),
}))
vi.mock('@/lib/league-context-engine', () => ({ resolveNormalizedLeagueContext: async () => ({ ok: false }) }))
// A guillotine league is graded on its own context (`guillotineContext.ts`), never the market chart.
vi.mock('@/lib/decision-os/trade/guillotineContext', () => ({
  loadGuillotineContext: async (league: unknown) => (h.guillotineLoads.push(league), {
    ok: true,
    ctx: {
      board: [{ id: 'puka', name: 'Puka Nacua', position: 'WR', perGame: 20, sampleGames: 5, aliases: ['p1'] }],
      seats: [{ slot: 'FLEX', eligible: ['RB', 'WR', 'TE'] }, { slot: 'SUPER_FLEX', eligible: ['QB', 'RB', 'WR', 'TE'] }],
      replacementBySlot: new Map([['FLEX', { name: 'Free', perGame: 12 }], ['SUPER_FLEX', { name: 'Free', perGame: 13 }]]),
      teamsAlive: 3, startingTeams: 12, weeksLeft: 13, survival: [1, 1 / 3, 0],
      liveFaab: 300, wireValue: 30, releaseValue: 30, lineupLabel: '1 FLEX, 1 SUPER_FLEX',
    },
  }),
  loadZombiePlayerContext: async (league: unknown) => (h.zombieLoads.push(league), {
    ok: true,
    ctx: {
      board: [
        { id: 'puka', name: 'Puka Nacua', position: 'WR', perGame: 20, sampleGames: 5, aliases: ['p1'] },
        { id: 'drake', name: 'Drake London', position: 'WR', perGame: 16, sampleGames: 5, aliases: ['p2'] },
      ],
      seats: [{ slot: 'FLEX', eligible: ['RB', 'WR', 'TE'] }],
      replacementBySlot: new Map([['FLEX', { name: 'Best Free Agent', perGame: 12 }]]),
      weeksLeft: 10, lineupLabel: '1 FLEX',
    },
  }),
}))
vi.mock('@/lib/fantasycalc-db', () => ({
  getFantasyCalcValuesDbFirst: async () => h.chart,
  // The chart now carries its sync time, so every grade line can date its market value.
  getFantasyCalcChartDbFirst: async () => ({ players: h.chart, syncedAt: '2026-09-28T14:27:28.097Z' }),
}))
vi.mock('@/lib/league-values/leagueTradeValues', () => ({ loadLeagueTradeValues: async () => null }))
vi.mock('@/lib/data/players', () => ({ getPlayer: async () => null, searchPlayers: async () => [] }))
vi.mock('@/lib/shared-services/player-identity/PlayerIdentityResolver', () => ({ resolvePlayer: async () => ({ confidence: 'none' }) }))
vi.mock('@/lib/trade-value/viewerNeedFactors', () => ({
  loadViewerNeedFactors: async (a: { give: unknown[]; get: unknown[] }) => {
    h.needCalls += 1
    return {
      give: a.give.map(() => h.needFactor === 1 ? null : { kind: 'need', factor: h.needFactor, reason: 'after this trade you have surplus WR depth' }),
      get: a.get.map(() => null), gap: null,
    }
  },
  loadRosterNeedFactors: async (a: { give: unknown[]; get: unknown[]; playerData: unknown }) => {
    h.rosterNeedCalls.push(a.playerData)
    return { give: a.give.map(() => null), get: a.get.map(() => ({ kind: 'need', factor: 1.2, reason: 'fills a starting hole' })), gap: null }
  },
}))
vi.mock('@/lib/hybrid-valuation', () => {
  const asset = (name: string, mv: number, extra: Record<string, unknown> = {}) => ({
    name,
    type: 'player',
    value: mv,
    assetValue: { marketValue: mv, impactValue: Math.round(mv * 0.5), vorpValue: 50, volatility: 0.1 },
    source: 'fantasycalc',
    position: 'WR',
    ...extra,
  })
  return {
    compositeScore: (v: { marketValue: number }) => v.marketValue,
    pricePlayer: async (name: string) => {
      h.pricePlayerCalls += 1
      const mv = h.prices.get(name)
      return mv == null ? { ...asset(name, 0), unpriced: true, source: 'unknown' } : asset(name, mv)
    },
    // The historical pick file: deliberately a different number from the live chart below.
    pricePick: async (p: { year: number; round: number }) => {
      h.pricePickCalls += 1
      return asset(`${p.year} Round ${p.round}`, 999, { type: 'pick', position: 'PICK', source: 'excel' })
    },
  }
})

import { createLeagueTradeGrader, gradeDeal } from '@/lib/decision-os/trade/leagueTradeGrader'
import { oneGradeForCompletedTrade } from '@/lib/decision-os/trade/completedTradeGrade'
import { buildTradeGradeEmail } from '@/lib/trade-intel/tradeGradeEmail'
import type { GradedTrade } from '@/lib/trade-intel/sleeperTradeGradeService'
import { marketView } from '@/lib/decision-os/trade/tradeGrade'
import { projectedLetterFor } from '@/lib/trade-intel/gradeScale'

beforeEach(() => {
  h.leagueType = 'dynasty'
  h.prices = new Map([
    ['Puka Nacua', 6000],
    ['Drake London', 4000],
    ['Jaxon Smith-Njigba', 5000],
  ])
  h.chart = [
    { player: { name: '2027 Pick 1.01', position: 'PICK' }, value: 3000 },
    { player: { name: '2027 Pick 1.12', position: 'PICK' }, value: 1000 },
    { player: { name: '2027 Round 2', position: 'PICK' }, value: 700 },
  ]
  h.needCalls = 0
  h.pricePickCalls = 0
  h.pricePlayerCalls = 0
  h.needFactor = 1
  h.rosterNeedCalls = []
  h.sport = 'NFL'
  h.guillotineLoads = []
  h.zombieLoads = []
  h.dynastySettings = false
  h.overlayCalls = []
  h.overlayResult = undefined
  h.teams = null
  h.teamRequests = []
  delete process.env.TRADE_MARKET_IN_GRADES
})

const graded = <T extends { graded: boolean }>(v: T) => {
  if (!v.graded) throw new Error(`withheld: ${JSON.stringify(v)}`)
  return v as Extract<T, { graded: true }>
}

describe('createLeagueTradeGrader', () => {
  it('takes the viewer’s letter on the roster utility and keeps the league-value letter beside it (2026-10-10)', async () => {
    h.prices.set('DK Metcalf', 1774)
    h.chart = [{ player: { name: '2027 2nd', position: 'PICK' }, value: 1574 }]
    h.needFactor = 0.96
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const deal = { give: [{ kind: 'player' as const, name: 'DK Metcalf' }],
      get: [{ kind: 'pick' as const, year: 2027, round: 2 }] }
    const proposal = graded(await grader.grade({ ...deal, viewerSide: true }))
    const completion = graded(await grader.grade({ ...deal, viewerSide: false }))
    expect(proposal.rosterFit).toMatchObject({ giveValue: 1703, getValue: 1574, percentDiff: -8 })
    // For your team: -8 is even. On league value alone: -11, a D — and that is what the partner sees.
    expect([proposal.letterBasis, proposal.letter, proposal.percentDiff, proposal.partnerLetter]).toEqual(['your_team', 'C', -8, 'B'])
    expect(proposal.market).toMatchObject({ letter: 'D', partnerLetter: 'B', percentDiff: -11 })
    // The totals stay the league values the lines add up to.
    expect([proposal.giveValue, proposal.getValue]).toEqual([completion.giveValue, completion.getValue])
    expect([completion.letter, completion.partnerLetter, completion.percentDiff, completion.letterBasis]).toEqual(['D', 'B', -11, undefined])
  })
  it('keeps DK Metcalf for a 2027 second D/B across proposal, completion and email despite surplus WR utility', async () => {
    h.prices.set('DK Metcalf', 1766)
    h.chart = [{ player: { name: '2027 Round 2', position: 'PICK' }, value: 1584 }]
    h.needFactor = 0.96
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const proposal = graded(await grader.grade({
      give: [{ kind: 'player', name: 'DK Metcalf' }],
      get: [{ kind: 'pick', year: 2027, round: 2 }], viewerSide: true,
    }))
    const trade = {
      id: 'L:T', season: '2026', week: 3, multiTeam: false,
      sides: [
        { rosterId: 1, ownerId: 'you', managerName: 'TheCiege24', teamName: null,
          playersIn: [], playersOut: [{ name: 'DK Metcalf', position: 'WR' }],
          picksIn: [{ season: '2027', round: 2, label: '2027 second', resolved: null }], picksOut: [] },
        { rosterId: 2, ownerId: 'other', managerName: 'sharpshoooter', teamName: null,
          playersIn: [{ name: 'DK Metcalf', position: 'WR' }], playersOut: [], picksIn: [], picksOut: [] },
      ],
    } as unknown as GradedTrade
    const completion = graded(await oneGradeForCompletedTrade('L1', trade, 2026, { graderFor: async () => grader }))
    // The Metcalf guarantee (2026-09-28), in its 2026-10-10 form: the LEAGUE-VALUE letter is one letter across
    // proposal, completion and email. The proposal adds the your-team letter beside it; it never replaces it.
    for (const read of [marketView(proposal), completion]) {
      if (!read.graded) throw new Error('withheld')
      expect([read.letter, read.partnerLetter, read.percentDiff, read.giveValue, read.getValue]).toEqual(['D', 'B', -10, 1766, 1584])
      expect(read.lines.map(line => line.leagueValue)).toEqual([1766, 1584])
      expect(read.needApplied).toBe(false)
      expect(read.moves).toEqual([])
    }
    // Surplus WR depth makes Metcalf worth less to this roster: -7 for your team, an even C.
    expect([proposal.letterBasis, proposal.letter, proposal.percentDiff, proposal.partnerLetter]).toEqual(['your_team', 'C', -7, 'B'])
    expect(proposal.rosterFit).toMatchObject({ giveValue: 1695, getValue: 1584, percentDiff: -7 })
    expect(proposal.rosterFit?.moves[0]?.reasons).toContain('after this trade you have surplus WR depth')
    expect(completion.rosterFit).toBeNull()
    const email = buildTradeGradeEmail({ leagueName: 'ForMySleeperFriends', trade,
      grade: completion, viewerOwnerId: 'you', ledgerUrl: 'https://allfantasy.ai/core/trades' })
    expect(email.subject).toContain('you D, sharpshoooter B')
    expect(email.html).toContain('1,766')
    expect(email.html).toContain('1,584')
    expect(email.html).toContain('How it fits your roster is shown separately')
    expect(email.html).not.toContain('a bad season by the team that owes one moves this grade')
  })
  // Changed 2026-12-22 (trade engine audit step 3): a keeper league missing its costs was refused. It is graded on
  // player value and says what was left out.
  it('grades a keeper league without its terms on player value, and rejects a prohibited format', async () => {
    const deal = { give: [{ kind: 'player' as const, name: 'Drake London' }], get: [{ kind: 'player' as const, name: 'Puka Nacua' }], viewerSide: false }
    h.leagueType = 'keeper'
    const keeper = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    expect(await keeper.grade(deal)).toMatchObject({ graded: true, basis: expect.stringContaining('keeper costs are not on file, so this grade leaves out what each player costs to keep') })
    h.leagueType = 'survivor_guillotine'
    const prohibited = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const result = await prohibited.grade(deal)
    expect(result.graded).toBe(false)
    if (!result.graded) expect(result.reason).toContain('trades are not permitted')
  })
  it('grades a 1.5x deal A for the receiver and F for the sender, on the league chart', async () => {
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = graded(
      await g.grade({ give: [{ kind: 'player', name: 'Drake London' }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: true }),
    )
    expect([v.letter, v.partnerLetter]).toEqual(['A', 'F'])
    expect([v.giveValue, v.getValue]).toEqual([4000, 6000])
    // The learned market's lineup sentence, exactly as the console shows it: no factor table is stored here.
    expect(v.basis).toBe('Dynasty · 1QB · 12 teams · PPR. Lineup adjustments are not measured yet.')
    expect(v.lines.map((l) => [l.side, l.name, l.leagueValue])).toEqual([
      ['give', 'Drake London', 4000],
      ['get', 'Puka Nacua', 6000],
    ])
  })

  it('the learned market reaches every grade on today\'s chart: loaded on the league\'s book and lineup, shown per line', async () => {
    h.overlayResult = {
      tradeMarket: { give: [{ kind: 'tradeMarket', factor: 1.1, reason: 'AllFantasy trade market +10%: what managers actually paid' }], get: [null] },
      lineup: { give: [null], get: [null] },
      lineupNote: null,
    }
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = graded(await g.grade({ give: [{ kind: 'player', name: 'Drake London' }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: true }))
    expect(h.overlayCalls).toHaveLength(1)
    expect(h.overlayCalls[0]).toMatchObject({ effectiveSport: 'NFL', chartIsDynasty: true, isSuperFlex: false, lineup: expect.objectContaining({ qbClass: expect.anything() }) })
    // Drake London moves by what managers paid; Puka Nacua, unmeasured, stays on the chart.
    expect(v.lines.map((l) => [l.name, l.leagueValue])).toEqual([['Drake London', 4400], ['Puka Nacua', 6000]])
    // Said beside the letter, never a silent rewrite.
    expect(v.basis).toBe('Dynasty · 1QB · 12 teams · PPR · 1 player adjusted by the AllFantasy trade market (completed trades)')
  })

  it('TRADE_MARKET_IN_GRADES=off grades on the bare chart and reads no market', async () => {
    process.env.TRADE_MARKET_IN_GRADES = 'off'
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = graded(await g.grade({ give: [{ kind: 'player', name: 'Drake London' }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: true }))
    expect(h.overlayCalls).toHaveLength(0)
    expect(v.basis).toBe('Dynasty · 1QB · 12 teams · PPR')
  })

  it('never on a past day: a dated grade (atMarket) and a marketless grader read no market', async () => {
    const deal = { give: [{ kind: 'player' as const, name: 'Drake London' }], get: [{ kind: 'player' as const, name: 'Puka Nacua' }], viewerSide: false }
    const today = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    expect(today.atMarket).toBeDefined()
    const dated = today.atMarket!({
      capturedOn: '2026-09-01',
      book: { format: 'DYNASTY', qbFormat: 'ONE_QB' },
      players: [
        { player: { name: 'Drake London', position: 'WR' }, value: 3500 },
        { player: { name: 'Puka Nacua', position: 'WR' }, value: 5500 },
      ] as never,
    })
    await dated.grade(deal)
    expect(h.overlayCalls).toHaveLength(0)
    const marketless = (await createLeagueTradeGrader({ leagueId: 'L1', marketless: true }))!
    await marketless.grade(deal)
    expect(h.overlayCalls).toHaveLength(0)
    // The control: the same grader on today's chart does read it.
    await today.grade(deal)
    expect(h.overlayCalls).toHaveLength(1)
  })

  it('every line records WHICH evidence priced it and WHEN — through the real grader (2026-09-28)', async () => {
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = graded(
      await g.grade({ give: [{ kind: 'player', name: 'Drake London' }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: true }),
    )
    expect(v.lines.map((l) => [l.name, l.valueSource, l.valueAsOf])).toEqual([
      ['Drake London', 'af_completed_trades', '2026-09-28T14:27:28.097Z'],
      ['Puka Nacua', 'af_completed_trades', '2026-09-28T14:27:28.097Z'],
    ])
  })

  it('a named roster prices roster fit for THAT roster — the partner’s side, with no user to look up', async () => {
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1' }))!
    const view = graded(await grader.grade({
      give: [{ kind: 'player', name: 'Drake London' }],
      get: [{ kind: 'player', name: 'Jaxon Smith-Njigba' }],
      viewerSide: true,
      needRoster: { playerData: { players: ['p1'] } },
    }))
    expect(h.rosterNeedCalls).toEqual([{ players: ['p1'] }])
    expect(h.needCalls).toBe(0)
    expect(view.rosterFit?.percentDiff).toBeGreaterThan(0)
  })

  describe('each team’s own letter (2026-12-22)', () => {
    const seat = (rosterId: string, ids: string[], window: unknown = null) => ({ rosterId, playerData: { players: ids }, ids, activeIds: ids, window })
    const contending = { status: 'contending', nowWeight: 1.25, standing: '1st of 12, 4 games clear of the last playoff spot', source: 'standings' }
    const rebuilding = { status: 'rebuilding', nowWeight: 0.75, standing: '12th of 12, 5 games behind the last playoff spot', source: 'standings' }
    const deal = { give: [{ kind: 'player' as const, name: 'Drake London', playerId: 'NFL:2', providerIdentity: { provider: 'sleeper' as const, id: '2' } }], get: [{ kind: 'player' as const, name: 'Jaxon Smith-Njigba', playerId: 'NFL:3', providerIdentity: { provider: 'sleeper' as const, id: '3' } }], viewerSide: true }

    it('prices the other roster from ITS side: what they receive is what you send', async () => {
      h.teams = { you: seat('r1', ['2']), others: [], partner: seat('r2', ['3']), nflSeasonLeft: 0.5 }
      const v = graded(await (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!.grade({ ...deal, partner: 'r2' }))
      expect(h.teamRequests).toEqual([{ needRoster: null, partner: 'r2' }])
      expect(h.rosterNeedCalls).toEqual([{ players: ['3'] }])
      // The stub pays 20% more for what a roster RECEIVES, so Drake London is worth 4,800 to them.
      expect(v.partnerFit).toMatchObject({ giveValue: 5000, getValue: 4800, percentDiff: -4 })
      expect(v.partnerFit!.moves.map((m) => [m.side, m.name])).toEqual([['get', 'Drake London']])
      expect([v.partnerLetter, v.partnerLetterBasis]).toEqual(['C', 'their_team'])
    })

    it('weighs a veteran up for a contender and down for a rebuilder, off his one-season price', async () => {
      h.chart = [
        { player: { name: 'Drake London', position: 'WR', sleeperId: '2' }, value: 4000, redraftValue: 6000 },
        { player: { name: 'Jaxon Smith-Njigba', position: 'WR', sleeperId: '3' }, value: 5000, redraftValue: 500 },
      ]
      h.prices.set('Jaxon Smith-Njigba', 4000)
      h.teams = { you: seat('r1', ['2'], rebuilding), others: [], partner: seat('r2', ['3'], contending), nflSeasonLeft: 1 }
      const v = graded(await (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!.grade(deal))
      const [veteran, young] = v.lines
      expect(veteran!.nowShare!).toBeGreaterThan(young!.nowShare! * 5)
      expect(v.rosterFit!.giveValue).toBeLessThan(4000)
      expect(v.partnerFit!.getValue).toBeGreaterThan(4800)
      expect(v.standingNotes?.you).toMatch(/^You’re outside the playoff spots/)
      expect(v.standingNotes?.partner).toMatch(/^They’re contending/)
      expect(v.market!.letter).toBe('C')
    })

    it('counts what the crown could cost a King of the Hill, from either seat, and leaves the other team’s price alone', async () => {
      const week = new Map([['2', { points: 30, isStarter: true }], ['3', { points: 2, isStarter: true }], ['5', { points: 9, isStarter: true }]])
      const crown = {
        kingRosterId: 'king', lose: 0.8, lostShare: 1, dropCount: 1, sport: 'NFL', weeks: Array.from({ length: 9 }, () => week),
        positions: new Map([['2', 'WR'], ['3', 'WR'], ['5', 'RB']]), held: ['3', '5'],
      }
      const grade = async (crownOn: boolean) => {
        // The other team is the King: they hold Smith-Njigba, and would receive Drake London, the league's top scorer.
        h.teams = { you: seat('r1', ['2']), others: [], partner: { ...seat('r2', ['3']), ...(crownOn ? { crown } : {}) }, nflSeasonLeft: 0.5 }
        return graded(await (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!.grade({ ...deal, partner: 'r2' }))
      }
      const [plain, v] = [await grade(false), await grade(true)]
      expect(v.partnerFit!.getValue).toBeLessThan(plain.partnerFit!.getValue)
      expect(v.partnerFit!.giveValue).toBe(plain.partnerFit!.giveValue)
      expect(v.partnerFit!.moves.find((m) => m.name === 'Drake London')!.reasons).toContain('this player could go to waivers if they lose the crown')
      expect(v.standingNotes).toEqual({ partner: 'They wear the crown, and the chance of losing it each week is about 80%. Losing it sends their top scorer to waivers, so big scorers are worth a little less to them.' })
      // Nothing about the viewer's own grade or the league's own value moves.
      expect([v.letter, v.percentDiff, v.rosterFit, v.market]).toEqual([plain.letter, plain.percentDiff, plain.rosterFit, plain.market])
    })

    it('never reads the teams for a completed trade or a grade with no viewer', async () => {
      h.teams = { you: seat('r1', ['2'], contending), others: [], partner: seat('r2', ['3'], rebuilding), nflSeasonLeft: 1 }
      const v = graded(await (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!.grade({ ...deal, viewerSide: false }))
      expect(h.teamRequests).toEqual([])
      expect([v.partnerFit, v.standingNotes]).toEqual([undefined, undefined])
    })
  })

  it('roster need is priced only when the graded side is the viewer', async () => {
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const deal = { give: [{ kind: 'player' as const, name: 'Drake London' }], get: [{ kind: 'player' as const, name: 'Puka Nacua' }] }
    await g.grade({ ...deal, viewerSide: false })
    expect(h.needCalls).toBe(0)
    await g.grade({ ...deal, viewerSide: true })
    expect(h.needCalls).toBe(1)
  })

  it('🛑 a pick is priced off the LIVE chart, not the February pick file', async () => {
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = graded(
      await g.grade({ give: [{ kind: 'pick', year: 2027, round: 1 }], get: [{ kind: 'player', name: 'Drake London' }], viewerSide: false }),
    )
    // Round average of the chart's own 2027 1st rows — 3000 and 1000 — never the file's 999.
    expect(v.giveValue).toBe(2000)
    expect(h.pricePickCalls).toBe(1) // still asked, for the pick's shape; its price is replaced
  })

  it('🛑 a pick the chart does not carry WITHHOLDS the letter — never the old pricer (2026-09-28)', async () => {
    // The old pricer's fallback (the historical file, else the formula curve) priced a 2027 1st at
    // 7,360 against FantasyCalc's ~2,900 in guillotine/survivor/zombie leagues (price coverage audit).
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = await g.grade({ give: [{ kind: 'pick', year: 2029, round: 3 }], get: [{ kind: 'player', name: 'Drake London' }], viewerSide: false })
    expect(v).toMatchObject({ graded: false, reason: expect.stringMatching(/no value on this league's chart/) })
    // [control] a pick the chart DOES carry still grades, from the chart.
    const charted = graded(
      await g.grade({ give: [{ kind: 'pick', year: 2027, round: 2 }], get: [{ kind: 'player', name: 'Drake London' }], viewerSide: false }),
    )
    expect(charted.giveValue).toBe(700)
  })

  it('an unpriced player withholds the letter rather than grading him as worthless', async () => {
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = await g.grade({
      give: [{ kind: 'player', name: 'Nobody McUnknown' }],
      get: [{ kind: 'player', name: 'Puka Nacua' }],
      viewerSide: false,
    })
    expect(v.graded).toBe(false)
  })

  /*
   * 🛑 EVERY GRADE SAYS WHICH LEAGUE TYPE IT WAS PRICED UNDER, AND HOW WE KNOW (2026-09-25) — the
   * surfaces print it beside the letter. Withheld grades carry it too.
   */
  it('carries the league type on the grader and on every grade, graded or withheld', async () => {
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    // The fixture's column says dynasty, but its settings carry no provider flag and no confirmation.
    const expected = { type: 'dynasty', label: 'Dynasty', source: 'assumed', platform: null }
    expect(g.leagueType).toEqual(expected)
    const graded1 = await g.grade({ give: [{ kind: 'player', name: 'Drake London' }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: false })
    expect(graded1.leagueType).toEqual(expected)
    const withheld = await g.grade({ give: [{ kind: 'player', name: 'Nobody McUnknown' }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: false })
    expect(withheld.graded).toBe(false)
    expect(withheld.leagueType).toEqual(expected)
  })
})

describe('gradeDeal', () => {
  it('a league that could not be read is withheld, not graded', async () => {
    const v = await gradeDeal(null, { give: { assets: [], unpriceable: [] }, get: { assets: [], unpriceable: [] }, viewerSide: true })
    expect(v).toMatchObject({ graded: false, reason: expect.stringMatching(/could not be loaded/) })
  })

  it('an asset that cannot be priced withholds before anything is priced', async () => {
    const g = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const v = await gradeDeal(g, {
      give: { assets: [{ kind: 'player', name: 'Drake London' }], unpriceable: [] },
      get: { assets: [], unpriceable: ['Future pick'] },
      viewerSide: true,
    })
    expect(v).toMatchObject({ graded: false, reason: expect.stringMatching(/^Future pick cannot be priced/) })
  })
})

describe('P0 package and team-direction regression through the shared league grader', () => {
  it('counts players separately from picks and requests review for a favorable 2-for-1 package', async () => {
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const view = graded(await grader.grade({
      give: [{ kind: 'player', name: 'Jaxon Smith-Njigba' }],
      get: [{ kind: 'player', name: 'Drake London' }, { kind: 'player', name: 'Puka Nacua' }],
      viewerSide: true,
    }))
    expect(view.letter).toBe('A')
    expect(view.action).toBe('review')
    expect(view.recommendation).toContain('you’ll have to drop someone')
    expect(view.lines.map(line => line.assetKind)).toEqual(['player', 'player', 'player'])
  })
  it.each([0.85, 1.2])('roster utility factor %s moves the your-team letter and leaves the market letter alone', async factor => {
    h.needFactor = factor
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!
    const assets = {
      give: [{ kind: 'player' as const, name: 'Drake London' }],
      get: [{ kind: 'player' as const, name: 'Jaxon Smith-Njigba' }],
    }
    const withRoster = graded(await grader.grade({ ...assets, viewerSide: true }))
    const shared = graded(await grader.grade({ ...assets, viewerSide: false }))
    expect(withRoster.rosterFit?.giveValue).toBe(Math.round(4000 * factor))
    // The headline is taken on the fit, on the same bands as any letter.
    expect(withRoster.letter).toBe(projectedLetterFor({ percentDiff: withRoster.rosterFit!.percentDiff, hasSignal: true }))
    expect(withRoster.percentDiff).toBe(withRoster.rosterFit!.percentDiff)
    // The market letter, the partner's letter and the totals are the shared grade's, untouched.
    expect(withRoster.market).toMatchObject({ letter: shared.letter, partnerLetter: shared.partnerLetter, percentDiff: shared.percentDiff })
    expect([withRoster.partnerLetter, withRoster.giveValue, withRoster.getValue]).toEqual([shared.partnerLetter, shared.giveValue, shared.getValue])
    expect([shared.letter, shared.partnerLetter]).toEqual(['B', 'D'])
  })

  it('grades a Guilly league on points over the free level and FAAB’s purchasing power, never the market chart (2026-10-11)', async () => {
    h.leagueType = 'guillotine'
    const grader = await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' })
    const view = graded(await grader!.grade({ give: [{ kind: 'player', name: 'Puka Nacua' }], get: [{ kind: 'faab', amount: 50 }], viewerSide: false }))
    // Puka: (20 − 12) a week × W(0) = 1 week = 8. $50 of $300 live FAAB × (30 + 30) = 10.
    expect(view.lines.map((l) => [l.name, l.leagueValue, l.valueSource])).toEqual([
      ['Puka Nacua', 8, 'guillotine_points'],
      ['$50 FAAB', 10, 'guillotine_faab'],
    ])
    expect(view.basis).toMatch(/^Guilly value/)
    expect(view.leagueType).toMatchObject({ type: 'guillotine' })
  })

  it('grades an NBA Guilly league on the guillotine basis too — ahead of the NBA whole-season points grade', async () => {
    h.leagueType = 'guillotine'
    h.sport = 'NBA'
    const grader = await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' })
    const view = graded(await grader!.grade({ give: [{ kind: 'player', name: 'Puka Nacua' }], get: [{ kind: 'faab', amount: 50 }], viewerSide: false }))
    expect(view.lines.map((l) => l.valueSource)).toEqual(['guillotine_points', 'guillotine_faab'])
    expect(h.guillotineLoads).toEqual([expect.objectContaining({ id: 'L1', sport: 'NBA' })])
  })

  /*
   * Concept registry fixes (owner-approved, 2026-11-26). Each was a row the registry author flagged:
   * the deal reached a sub-grader whose basis does not fit the concept.
   */
  // 'keeper' joined this list 2026-12-02: it was withheld outright (`NCAAF_KEEPER_REASON`), the gap the owner asked to close.
  it.each(['keeper', 'best_ball', 'guillotine', 'pirate', 'devy', 'c2c'])('an NCAAF %s deal is graded by the college grader, never the NFL chart', async (type) => {
    h.sport = 'NCAAF'
    h.leagueType = type
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' }))!
    const view = await grader.grade({ give: [{ kind: 'player', name: 'Drake London' }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: false })
    // The college base reads the (stubbed, empty) database and refuses — the college grader's own answer.
    expect(view).toMatchObject({ graded: false, reason: expect.stringMatching(/college values could not be loaded/) })
    expect(h.pricePlayerCalls).toBe(0)
  })

  it.each(['NCAAB', 'SOCCER'])('a %s Guilly league is graded on the guillotine survival basis, not whole-season points', async (sport) => {
    h.leagueType = 'guillotine'
    h.sport = sport
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' }))!
    const view = graded(await grader.grade({ give: [{ kind: 'player', name: 'Puka Nacua' }], get: [{ kind: 'faab', amount: 50 }], viewerSide: false }))
    // Survival-weighted: (20 − 12) a week × W(0) = 1 expected week = 8 — not a season of points.
    expect(view.lines.map((l) => [l.leagueValue, l.valueSource])).toEqual([[8, 'guillotine_points'], [10, 'guillotine_faab']])
    expect(h.guillotineLoads).toEqual([expect.objectContaining({ id: 'L1', sport })])
  })

  it('uses the Zombie free-agent replacement basis and withholds unpriced item deals', async () => {
    h.leagueType = 'zombie'
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' }))!
    const view = graded(await grader.grade({
      give: [{ kind: 'player', name: 'Drake London' }],
      get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: false,
    }))
    expect(view.lines.map((line) => [line.leagueValue, line.valueSource])).toEqual([[40, 'zombie_points'], [80, 'zombie_points']])
    expect(view.action).toBe('review')
    expect(view.basis).toContain('Infection, weapons, serums')
    expect(grader.book).toBeNull()
    expect(h.zombieLoads).toHaveLength(1)
    const pickDeal = await grader.grade({ give: [{ kind: 'pick', year: 2027, round: 1 }], get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: false })
    expect(pickDeal.graded).toBe(false)
  })

  it('withholds a one-season Zombie grade when the league has a proven dynasty base', async () => {
    h.leagueType = 'zombie'
    h.dynastySettings = true
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' }))!
    const result = await grader.grade({
      give: [{ kind: 'player', name: 'Drake London' }],
      get: [{ kind: 'player', name: 'Puka Nacua' }], viewerSide: false,
    })
    expect(result).toMatchObject({ graded: false, reason: expect.stringContaining('future seasons') })
    expect(h.zombieLoads).toHaveLength(0)
  })

  it('withholds a league type with no registered grading rule instead of pricing it on the default chart (Phase 5)', async () => {
    h.leagueType = 'mystery_format'
    const grader = (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' }))!
    const view = await grader.grade({ give: [{ kind: 'player', name: 'Puka Nacua' }], get: [{ kind: 'player', name: 'Drake London' }], viewerSide: false })
    expect(view).toMatchObject({ graded: false, reason: expect.stringContaining('“mystery_format”') })
    expect(view.leagueType).toMatchObject({ type: 'mystery_format' })
    // Nothing was priced: the market overlay and the chart are never reached.
    expect(h.overlayCalls).toHaveLength(0)
    expect(h.needCalls).toBe(0)
  })

  it('leaves every other league on the market chart', async () => {
    h.leagueType = 'redraft'
    const grader = await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u1' })
    const view = graded(await grader!.grade({ give: [{ kind: 'player', name: 'Puka Nacua' }], get: [{ kind: 'player', name: 'Drake London' }], viewerSide: false }))
    expect(view.lines.every((l) => l.valueSource === 'af_completed_trades')).toBe(true)
  })
})
