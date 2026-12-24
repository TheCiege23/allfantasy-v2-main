/**
 * The league's own rules on every suggestion, run through the real advice loader on a sample league: who can be traded
 * with, whether a team has room for what a counter adds, and nothing at all once no trade can be sent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { db, plan, options, tribes, cap } = vi.hoisted(() => ({
  db: { league: { findUnique: vi.fn() }, roster: { findMany: vi.fn() }, leagueTeam: { findMany: vi.fn() },
    sportsDataCache: { findUnique: vi.fn(async () => null) }, playerIdentityMap: { findMany: vi.fn(async () => []) } },
  plan: vi.fn(), options: vi.fn(), tribes: vi.fn(), cap: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/trade-intel/viewerLeagueRoster', () => ({ resolveViewerLeagueRoster: vi.fn(async () => ({ ok: true, roster: { id: 'mine' } })) }))
vi.mock('@/lib/league-trade-engine/managerStrategy', () => ({ getTradeManagerStrategy: vi.fn(async () => null) }))
vi.mock('@/lib/decision-os/trade/sportPointsContext', () => ({ loadSportPointsBase: vi.fn(async () => ({ ok: true, ctx: { scoringBasis: 'league', valueKind: 'points', rosterIndex: new Map(
  ['m1', 'm2', 'a1', 'a2', 'b1', 'b2'].map((id) => [id, { id, name: id, position: 'PG', perGame: 10, sampleGames: 20 }])) } })) }))
vi.mock('@/lib/decision-os/trade/loadCounterPlan', () => ({ loadCounterPlan: plan }))
vi.mock('@/lib/decision-os/trade/loadTradeOptions', () => ({ loadTradeOptions: options }))
vi.mock('@/lib/trade-value-console/proposalCap', () => ({ prepareProposalCap: async () => cap }))
vi.mock('@/lib/decision-os/trade/tradeAgent', () => ({ readSurvivorTradeGroups: tribes }))

import { loadTradeAdvice } from '@/lib/decision-os/trade/loadTradeAdvice'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'

const league = { id: 'nba', sport: 'NBA', season: 2026, leagueSize: 3, status: 'in_season', platform: 'yahoo', leagueType: 'redraft', rosterSize: 2, settings: { roster_positions: ['PG:1', 'BN:1'] } }
const offer = { leagueId: 'nba', userId: 'u', alternatives: {}, grade: { graded: true, percentDiff: -20, letter: 'D' } as unknown as TradeGradeView, opponentTeamExternalId: '2',
  give: [{ kind: 'player' as const, rosterPlayerId: 'm1', name: 'm1' }], get: [{ kind: 'player' as const, rosterPlayerId: 'a1', name: 'a1' }] }

beforeEach(() => {
  vi.clearAllMocks()
  db.league.findUnique.mockResolvedValue(league)
  db.roster.findMany.mockResolvedValue([['mine', 'u'], ['ally', 'o'], ['rival', 'r']].map(([id, user], i) =>
    ({ id, platformUserId: user, redraftRosterId: null, faabRemaining: 50, playerData: { players: [['m1', 'm2'], ['a1', 'a2'], ['b1', 'b2']][i] } })))
  db.leagueTeam.findMany.mockResolvedValue([['mine', 'u', 'Mine'], ['ally', 'o', 'Ally'], ['rival', 'r', 'Rival']].map(([id, user, teamName], i) =>
    ({ id: `l${i}`, externalId: String(i + 1), legacyRosterId: id, platformUserId: user, claimedByUserId: user, teamName, currentRank: i + 1 })))
  plan.mockResolvedValue({ partner: 'Ally', partnerRosterId: 'ally', note: { kind: 'none' }, counters: [] })
  options.mockResolvedValue({ goal: 'balanced', unit: 'x', period: 'x', note: null, injuries: [], alternatives: [], waiver: null })
  tribes.mockResolvedValue(new Map())
})

const offeredTeams = () => options.mock.calls[0]![0].teams.map((team: { id: string }) => team.id)

describe('the league’s rules on every suggestion', () => {
  it('plans counters with the other team’s own players', async () => {
    const advice = await loadTradeAdvice(offer)
    expect(advice?.counterPlan).toMatchObject({ partner: 'Ally' })
    expect(plan.mock.calls[0]![0]).toMatchObject({ partner: 'Ally', partnerRosterId: 'ally', giveIds: ['m1'], getIds: ['a1'], theirFaab: 50 })
    expect(plan.mock.calls[0]![0].theirs.map((player: { id: string }) => player.id).sort()).toEqual(['a1', 'a2'])
    expect(offeredTeams()).toEqual(['ally', 'rival'])
  })

  const deals = async () => {
    await loadTradeAdvice(offer)
    const { allowed } = plan.mock.calls[0]![0]
    return (sends: string[], receives: string[]) => allowed({ give: [], get: [], sends, receives })
  }

  it('on full rosters you may drop one player to take one more, never two, and the other team is not asked to drop anybody', async () => {
    const deal = await deals()
    expect(await deal(['m1'], ['a1'])).toEqual({ drops: 0 })
    expect(await deal(['m1'], ['a1', 'a2'])).toEqual({ drops: 1 })
    expect(await deal(['m1'], ['a1', 'a2', 'b1'])).toBe(false)
    expect(await deal(['m1', 'm2'], ['a1'])).toBe(false)
  })

  it('in a cap league a counter must pass the cap, unless the league has no contracts saved to check it with', async () => {
    db.league.findUnique.mockResolvedValue({ ...league, leagueType: 'salary_cap' })
    const ran = { status: 'evaluated', contracts: [], impact: { years: [], errors: [], fromFutureLegal: true, toFutureLegal: true } }
    const checked = async (result: unknown) => {
      vi.clearAllMocks()
      cap.mockResolvedValue(result)
      plan.mockImplementation(async (args) => ({ partner: 'Ally', partnerRosterId: 'ally', note: null, counters: [],
        fits: await args.allowed({ give: [], get: [], sends: ['m1'], receives: ['a1'] }) }))
      const advice = await loadTradeAdvice(offer)
      return { fits: (advice?.counterPlan as unknown as { fits: unknown }).fits, unchecked: advice?.counterPlan?.capUnchecked,
        elsewhere: await options.mock.calls[0]![0].checkCap('rival', [], []) }
    }
    expect(await checked({ ...ran, legal: true })).toEqual({ fits: { drops: 0 }, unchecked: undefined, elsewhere: true })
    expect(await checked({ ...ran, legal: false })).toEqual({ fits: false, unchecked: undefined, elsewhere: false })
    expect(await checked({ status: 'unavailable', reason: 'One contract did not match.' })).toEqual({ fits: false, unchecked: undefined, elsewhere: false })
    expect(await checked({ status: 'unavailable', reason: 'None saved.', noContracts: true })).toEqual({ fits: { drops: 0 }, unchecked: true, elsewhere: 'unchecked' })
  })

  it('needs no drop where the league has room, and does not guess at a limit nobody saved', async () => {
    db.league.findUnique.mockResolvedValue({ ...league, rosterSize: 5 })
    expect(await (await deals())(['m1'], ['a1', 'a2'])).toEqual({ drops: 0 })
    plan.mockClear()
    db.league.findUnique.mockResolvedValue({ ...league, rosterSize: null })
    const unknown = await deals()
    expect(await unknown(['m1'], ['a1'])).toEqual({ drops: 0 })
    expect(await unknown(['m1'], ['a1', 'a2'])).toBe(false)
  })

  it('searches for nothing once the trade deadline has passed, and says why', async () => {
    db.league.findUnique.mockResolvedValue({ ...league, settings: { ...league.settings, trade_deadline: 5, leg: 9, week: 9 } })
    const advice = await loadTradeAdvice(offer)
    expect(advice?.eligibility).toMatchObject({ status: 'blocked', notes: expect.arrayContaining(['The configured trade deadline has passed.']) })
    expect(options).toHaveBeenCalled()
    expect(plan).not.toHaveBeenCalled()
    expect(advice?.counterPlan).toBeUndefined()
  })

  it('searches for nothing while roster moves are locked', async () => {
    db.league.findUnique.mockResolvedValue({ ...league, lockAllMoves: true })
    await loadTradeAdvice(offer)
    expect(options).toHaveBeenCalled()
    expect(plan).not.toHaveBeenCalled()
  })

  it('names only teams in your own tribe in a Survivor league', async () => {
    db.league.findUnique.mockResolvedValue({ ...league, leagueType: 'survivor' })
    tribes.mockResolvedValue(new Map([['u', 'red'], ['o', 'red'], ['r', 'blue']]))
    await loadTradeAdvice(offer)
    expect(tribes).toHaveBeenCalledWith('nba')
    expect(offeredTeams()).toEqual(['ally'])
  })

  it('names nobody when the tribes cannot be read', async () => {
    db.league.findUnique.mockResolvedValue({ ...league, leagueType: 'survivor' })
    tribes.mockRejectedValue(new Error('down'))
    await loadTradeAdvice(offer)
    expect(offeredTeams()).toEqual([])
  })
})
