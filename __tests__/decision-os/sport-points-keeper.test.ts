/**
 * KEEPER leagues in the points sports (owner, 2026-11-30, keeper list item 1). Before: every NBA / NHL / MLB / college
 * basketball / soccer keeper deal was refused ("this grade counts this season only"), so the one real NBA keeper league
 * had no grade. Now: this season over replacement plus the NFL keeper grade's one-season option — 85% of full-season
 * surplus over what the keeper round buys — on the points grade's own scale, and withheld whenever a cost is not on file.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { gradeSportPointsDeal, type BoardPlayer, type SportPointsContext } from '@/lib/decision-os/trade/sportPointsValue'
import { FULL_SEASON_TEAM_GAMES, KEEPER_OPTION_SHARE, keeperCostChart, keeperOptionValue, type KeeperCost } from '@/lib/decision-os/trade/sportPointsKeeper'
import { createSportPointsGrader } from '@/lib/decision-os/trade/sportPointsGrader'
import { loadPointsKeeperCosts } from '@/lib/decision-os/trade/sportPointsKeeperCosts'
import { roundCostOnChart } from '@/lib/keeper/roundCostOnChart'
import { roundCostOnChart as reExported } from '@/lib/keeper/tradeKeeperCosts'

const p = (id: string, name: string, position: string, perGame: number, extra: Partial<BoardPlayer> = {}): BoardPlayer => ({ id, name, position, perGame, sampleGames: 60, aliases: [], ...extra })
const board: BoardPlayer[] = [
  p('pim-jokic', 'Nikola Jokic', 'C', 63, { aliases: ['114'] }),
  p('pim-sga', 'Shai Gilgeous-Alexander', 'PG', 50, { aliases: ['200'] }),
  p('pim-c2', 'Second Center', 'C', 30, { aliases: ['300'] }),
  p('pim-pg2', 'Second Guard', 'PG', 28),
  p('pim-c3', 'Waiver Center', 'C', 20),
  p('pim-pg3', 'Waiver Guard', 'PG', 18),
]
// Two teams, so a round is two picks: round 1 buys the 2nd player, round 2 the 4th, round 3 the 6th.
const ctx: SportPointsContext = {
  sport: 'NBA', board, teams: 2, scoringBasis: 'league',
  replacementByPosition: new Map([['C', { name: 'Waiver Center', perGame: 20 }], ['PG', { name: 'Waiver Guard', perGame: 18 }]]),
  window: { season: 2026, seasonLabel: '2026-27', gamesRemaining: 79 },
}
const player = (rosterPlayerId: string, name: string) => ({ kind: 'player' as const, rosterPlayerId, name })
const cost = (round: number | null, over: Partial<KeeperCost> = {}): KeeperCost => ({ eligible: true, round, free: false, ...over })

describe('the keeper option, on the points scale', () => {
  it('prices a round as the middle pick of that round on the board ranked by full-season value', () => {
    const chart = keeperCostChart(ctx)
    expect(chart).toEqual([43 * 82, 32 * 82, 10 * 82, 10 * 82, 0, 0])
    expect(roundCostOnChart(1, 2, chart)).toBe(32 * 82)
    expect(roundCostOnChart(2, 2, chart)).toBe(10 * 82)
    expect(reExported).toBe(roundCostOnChart) // one rule, still importable from its old home
  })

  it('85% of positive full-season surplus over the round; nothing below it; free costs nothing; ineligible has no option', () => {
    const chart = keeperCostChart(ctx)
    const opt = (asset: { rosterPlayerId: string }, who: BoardPlayer, c: KeeperCost, repl: number) =>
      keeperOptionValue({ asset, player: who, replacementPerGame: repl, ctx, costs: new Map([[asset.rosterPlayerId, c]]), chart })
    expect(opt({ rosterPlayerId: '114' }, board[0]!, cost(2), 20)).toEqual({ ok: true, value: KEEPER_OPTION_SHARE * (43 * 82 - 10 * 82) })
    expect(opt({ rosterPlayerId: '200' }, board[1]!, cost(1), 18)).toEqual({ ok: true, value: 0 })
    expect(opt({ rosterPlayerId: '200' }, board[1]!, cost(null, { free: true }), 18)).toEqual({ ok: true, value: KEEPER_OPTION_SHARE * 32 * 82 })
    expect(opt({ rosterPlayerId: '200' }, board[1]!, cost(1, { eligible: false }), 18)).toEqual({ ok: true, value: 0 })
    expect(FULL_SEASON_TEAM_GAMES).toMatchObject({ NBA: 82, NHL: 82, MLB: 162 })
  })
})

describe('the grade', () => {
  const costs = new Map([['114', cost(2)], ['200', cost(1)]])

  it('adds each player’s keeper option to his this-season value, and says so in the basis', () => {
    const view = gradeSportPointsDeal({ give: [player('114', 'Nikola Jokic')], get: [player('200', 'Shai Gilgeous-Alexander')], ctx, keeperCosts: costs })
    if (!view.graded) throw new Error(view.reason)
    const jokic = view.lines.find((l) => l.name === 'Nikola Jokic')!
    const sga = view.lines.find((l) => l.name === 'Shai Gilgeous-Alexander')!
    expect(jokic.leagueValue).toBeCloseTo(43 * 79 + 0.85 * (43 * 82 - 10 * 82), 0)
    expect(sga.leagueValue).toBeCloseTo(32 * 79, 0)
    expect(view.basis).toMatch(/one-season keeper option/)
  })

  it('CONTROL: the same deal with no keeper costs is the plain this-season grade', () => {
    const view = gradeSportPointsDeal({ give: [player('114', 'Nikola Jokic')], get: [player('200', 'Shai Gilgeous-Alexander')], ctx })
    if (!view.graded) throw new Error(view.reason)
    expect(view.lines.find((l) => l.name === 'Nikola Jokic')!.leagueValue).toBeCloseTo(43 * 79, 0)
    expect(view.basis).not.toMatch(/keeper option/)
  })

  it('a missing cost is never read as free, and does not cancel a deal it cannot change', () => {
    const view = gradeSportPointsDeal({ give: [player('114', 'Nikola Jokic')], get: [player('300', 'Second Center')], ctx, keeperCosts: costs })
    if (!view.graded) throw new Error(view.reason)
    expect(view.lines.find((l) => l.name === 'Second Center')!.leagueValue).toBeCloseTo(10 * 79, 0) // his season, no option
    expect(view.basis).toMatch(/The cost to keep Second Center is not on file, and the letter is the same whatever it is/)
  })

  it('a missing cost that could change the letter leaves keeper value out for both teams', () => {
    const view = gradeSportPointsDeal({ give: [player('114', 'Nikola Jokic')], get: [player('200', 'Shai Gilgeous-Alexander')], ctx, keeperCosts: new Map([['114', cost(1)]]) })
    if (!view.graded) throw new Error(view.reason)
    expect(view.lines.map((l) => l.leagueValue)).toEqual([43 * 79, 32 * 79])
    expect(view.basis).toMatch(/cost to keep Shai Gilgeous-Alexander is not on file, so keeper value is left out for both teams/)
    expect(view.basis).not.toMatch(/keeper option/)
  })

  it('an auction league’s price is turned into points by what its own dollars bought', () => {
    // $100 of open buys got 42 a game over the wire for 82 games.
    const auction = { season: 2026, raise: 5, openBuys: [{ playerId: '200', price: 60 }, { playerId: '300', price: 40 }] }
    const perDollar = (42 * 82) / 100
    const view = gradeSportPointsDeal({ give: [player('114', 'Nikola Jokic')], get: [player('200', 'Shai Gilgeous-Alexander')], ctx, keeperAuction: auction,
      keeperCosts: new Map([['114', cost(null, { price: 45 })], ['200', cost(null, { price: 65 })]]) })
    if (!view.graded) throw new Error(view.reason)
    expect(view.lines[0]!.leagueValue).toBeCloseTo(43 * 79 + 0.85 * (43 * 82 - 45 * perDollar), 0)
    expect(view.basis).toMatch(/last season’s price plus \$5/)
  })

  // Changed 2026-12-02: this pinned "a keeper pick is withheld", the gap the owner asked to close.
  it('a keeper league’s pick is priced at what its round buys on the board, 85% a season, and FAAB by the NFL rule', () => {
    // Two teams: round 1's middle pick is #2 on the full-season chart (32 × 82), the same number a round-1 keeper costs.
    const next = gradeSportPointsDeal({ give: [{ kind: 'pick', year: 2027, round: 1 }], get: [player('200', 'Shai Gilgeous-Alexander')], ctx, keeperCosts: costs })
    if (!next.graded) throw new Error(next.reason)
    expect(next.lines.find((l) => l.side === 'give')).toMatchObject({ valueSource: 'pick_curve', assetKind: 'pick', leagueValue: Math.round(KEEPER_OPTION_SHARE * 32 * 82 * 10) / 10 })
    expect(next.basis).toMatch(/A draft pick is worth/)
    const later = gradeSportPointsDeal({ give: [{ kind: 'pick', year: 2028, round: 1 }], get: [player('200', 'Shai Gilgeous-Alexander')], ctx, keeperCosts: costs })
    expect(later.graded && later.giveValue).toBe(Math.round(KEEPER_OPTION_SHARE ** 2 * 32 * 82))
    const faab = gradeSportPointsDeal({ give: [{ kind: 'faab', amount: 50 }], get: [player('200', 'Shai Gilgeous-Alexander')], ctx, keeperCosts: costs })
    expect(faab.graded && faab.giveValue).toBe(Math.round((900 * (79 / 82) / 10000) * 43 * 82))
    // A pick with no season on file is refused, never priced.
    expect(gradeSportPointsDeal({ give: [{ kind: 'pick', season: 2027, round: 1 } as never], get: [player('200', 'Shai Gilgeous-Alexander')], ctx, keeperCosts: costs }))
      .toMatchObject({ graded: false, reason: expect.stringMatching(/no season or round on file/) })
  })
})

describe('the grader', () => {
  const league = (leagueType: string) => ({ id: 'L', platform: 'sleeper', settings: {}, leagueType, leagueSize: 2, season: 2026 })
  const deal = [[player('114', 'Nikola Jokic')], [player('200', 'Shai Gilgeous-Alexander')]] as const

  it('🛑 a keeper league is graded with the option when costs are on file, and on this season with the reason when not', async () => {
    const loadBase = vi.fn(async () => ({ ok: true as const, ctx }))
    const ok = createSportPointsGrader({ sport: 'NBA', league: league('keeper') }, { loadBase, loadKeeperCosts: async () => ({ ok: true, byId: new Map([['114', cost(2)], ['200', cost(1)]]), source: 'sleeper_measured' }) })!
    const graded = await ok.grade(...deal)
    expect(graded.graded && graded.basis).toMatch(/keeper option/)
    const none = createSportPointsGrader({ sport: 'NBA', league: league('keeper') }, { loadBase, loadKeeperCosts: async () => ({ ok: false, reason: 'No draft on file for this league yet.' }) })!
    const plain = await none.grade(...deal)
    if (!plain.graded) throw new Error(plain.reason)
    expect(plain.lines.map((l) => l.leagueValue)).toEqual([43 * 79, 32 * 79])
    expect(plain.basis).toMatch(/Keeper value is not counted in this grade\. No draft on file/)
    // A pick in a keeper league is still priced: the draft happens whatever a keeper costs.
    expect(await none.grade([{ kind: 'pick', year: 2027, round: 1 }], [player('200', 'Shai Gilgeous-Alexander')])).toMatchObject({ graded: true })
  })

  it('a redraft league never reads keeper costs', async () => {
    const loadKeeperCosts = vi.fn()
    const g = createSportPointsGrader({ sport: 'NBA', league: league('redraft') }, { loadBase: async () => ({ ok: true as const, ctx }), loadKeeperCosts })!
    const view = await g.grade(...deal)
    expect(view.graded).toBe(true)
    expect(loadKeeperCosts).not.toHaveBeenCalled()
  })
})

describe('keeper costs on file', () => {
  const fact = (playerId: string, season: number, round: number, isKeeper = false) => ({ playerId, season, round, metadata: { isKeeper } })
  const sleeperDb = (facts: ReturnType<typeof fact>[]) => ({ draftFact: { findMany: vi.fn(async () => facts) }, keeperEligibility: { findMany: vi.fn(async () => []) } })

  it('Sleeper: the measured same-round rule gives next season’s round; too few keepers gives the rule’s reason', async () => {
    const kept = ['a', 'b', 'c', 'd', 'e'].flatMap((id, i) => [fact(id, 2025, i + 1), fact(id, 2026, i + 1, true)])
    const got = await loadPointsKeeperCosts({ id: 'L', platform: 'sleeper', season: 2026 }, sleeperDb([...kept, fact('z', 2026, 9)]) as never)
    expect(got.ok && got.byId.get('z')).toEqual({ eligible: true, round: 9, free: false })
    const thin = await loadPointsKeeperCosts({ id: 'L', platform: 'sleeper', season: 2026 }, sleeperDb([fact('z', 2026, 9)]) as never)
    expect(thin).toMatchObject({ ok: false, reason: expect.stringMatching(/No keepers are flagged/) })
    const none = await loadPointsKeeperCosts({ id: 'L', platform: 'sleeper', season: 2026 }, sleeperDb([]) as never)
    expect(none).toMatchObject({ ok: false, reason: expect.stringMatching(/No draft on file/) })
  })

  it('native: keeper eligibility rows, Free and ineligible carried; another platform has none on file', async () => {
    const db = { draftFact: { findMany: vi.fn() }, keeperEligibility: { findMany: vi.fn(async () => [
      { playerId: 'p1', isEligible: true, projectedCostRound: 4, projectedCost: 'Round 4' },
      { playerId: 'p2', isEligible: true, projectedCostRound: null, projectedCost: 'Free' },
      { playerId: 'p3', isEligible: false, projectedCostRound: null, projectedCost: null },
    ]) } }
    const got = await loadPointsKeeperCosts({ id: 'L', platform: 'manual', season: 2026 }, db as never)
    expect(got.ok && [...got.byId]).toEqual([['p1', { eligible: true, round: 4, free: false }], ['p2', { eligible: true, round: null, free: true }], ['p3', { eligible: false, round: null, free: false }]])
    expect(await loadPointsKeeperCosts({ id: 'L', platform: 'espn', season: 2026 }, db as never)).toMatchObject({ ok: false, reason: expect.stringMatching(/espn/) })
  })
})
