import { describe, expect, it, vi } from 'vitest'
import { compareLegalTradeLineups, loadTradeAdvice } from '@/lib/decision-os/trade/loadTradeAdvice'
import { completeRemainingSchedule, estimateTradePlayoffChange } from '@/lib/decision-os/trade/tradeSeasonOutlook'
import { importedTradeRosterSlots, importedTradeSlotPositions } from '@/lib/decision-os/trade/importedPlayoffRules'
import { tradeAdviceFor, tradeAdviceSchema, type TradeAdviceTeam } from '@/lib/decision-os/trade/tradeAdvice'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import type { SimInput } from '@/lib/core-app/outlookSim'

const { db, board } = vi.hoisted(() => ({
  db: { league: { findUnique: vi.fn() }, roster: { findMany: vi.fn() }, leagueTeam: { findMany: vi.fn() },
    sportsDataCache: { findUnique: vi.fn(async () => null) }, playerIdentityMap: { findMany: vi.fn(async () => []) } },
  board: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/trade-intel/viewerLeagueRoster', () => ({
  resolveViewerLeagueRoster: vi.fn(async () => ({ ok: true, roster: { id: 'mine' } })),
}))
vi.mock('@/lib/league-trade-engine/managerStrategy', () => ({ getTradeManagerStrategy: vi.fn(async () => null) }))
vi.mock('@/lib/decision-os/trade/sportPointsContext', () => ({ loadSportPointsBase: board }))

const grade = (percentDiff: number) => ({ graded: true, percentDiff } as TradeGradeView)
const season = { label: 'Near the playoff cut', detail: '5–5 · 2 matchups left', eliminated: false, currentPlayoffPct: null }
const team: TradeAdviceTeam = {
  name: 'My team', season, futureAssets: -1, rosterGap: null,
  lineup: { before: 50, after: 55, delta: 5, unit: 'fantasy points per game', period: 'League scoring', starts: ['New starter'], leaves: ['Old starter'] },
}

describe('received trade recommendations', () => {
  it('calls a fair starting-lineup improvement worth accepting, even with a pick cost', () => {
    const advice = tradeAdviceFor({ grade: grade(-3), you: team, partner: null, canBuild: true })
    expect(advice.action).toBe('accept')
    expect(advice.reasons.join(' ')).toContain('5.00 fantasy points per game higher')
  })

  it('asks for a counter when the offer hurts a team still in the race', () => {
    const weaker = { ...team, lineup: { ...team.lineup!, before: 55, after: 50, delta: -5 } }
    expect(tradeAdviceFor({ grade: grade(5), you: weaker, partner: team, canBuild: true }).action).toBe('counter')
  })

  it('asks for a counter when the schedule model shows a meaningful playoff cost despite a stronger lineup', () => {
    const cheaperPath = { ...team, season: { ...season, currentPlayoffPct: 54, offerPlayoffPct: 49 } }
    const advice = tradeAdviceFor({ grade: grade(4), you: cheaperPath, partner: null, canBuild: true })
    expect(advice.action).toBe('counter')
    expect(advice.reasons.join(' ')).toContain('down 5 percentage points')
  })

  it('prices a rebuild differently when the manager confirms it', () => {
    const rebuild = { ...team, futureAssets: 2, lineup: null, rosterGap: 'Missing projection' }
    expect(tradeAdviceFor({ grade: grade(4), you: rebuild, partner: null, canBuild: true, strategy: 'rebuild' }).action).toBe('accept')
    expect(tradeAdviceFor({ grade: grade(-30), you: rebuild, partner: null, canBuild: true, strategy: 'rebuild' }).action).toBe('decline')
  })

  it('withholds a recommendation when ownership fails verification', () => {
    expect(tradeAdviceFor({ grade: grade(30), you: team, partner: null, canBuild: true,
      blockers: ['Outgoing player is on the other team.'] }).action).toBe('review')
  })

  it.each([
    { provider: 'ESPN', flex: 'OP' },
    { provider: 'Yahoo', flex: 'Q/W/R/T' },
    { provider: 'Fantrax', flex: 'SFX' },
  ])('keeps $provider superflex optional and counts an empty required QB slot', ({ flex }) => {
    const before = [
      { playerId: 'q1', name: 'Starting QB', position: 'QB', projectedPoints: 20 },
      { playerId: 'r1', name: 'Flex RB', position: 'RB', projectedPoints: 16 },
    ]
    const after = [...before, { playerId: 'q2', name: 'Incoming QB', position: 'QB', projectedPoints: 14 }]
    const compare = (slots: string[]) => compareLegalTradeLineups({ before, after, slots,
      eligibility: Object.fromEntries(slots.map((slot) => [slot, importedTradeSlotPositions('NFL', slot)])),
      unit: 'fantasy points', period: 'League scoring' })
    const required = importedTradeRosterSlots('NFL', { roster_positions: ['QB:2'] }, null)
    const superflex = importedTradeRosterSlots('NFL', { roster_positions: ['QB:1', flex + ':1'] }, null)
    const lineup = compare(required)
    expect(lineup).toMatchObject({ before: 20, after: 34, delta: 14, slotChanges: [
      { slot: 'QB', before: ['Starting QB'], after: ['Incoming QB', 'Starting QB'], vacanciesBefore: 1, vacanciesAfter: 0 },
    ] })
    const advice = tradeAdviceFor({ grade: grade(0), you: { ...team, lineup }, partner: null, canBuild: false })
    expect(tradeAdviceSchema.parse(advice).you?.lineup?.slotChanges).toEqual(lineup?.slotChanges)
    expect(compare(superflex)).toMatchObject({ before: 36, after: 36, delta: 0 })
  })

  it('withholds the lineup impact when an unprojected player might fill the empty slot', () => {
    const qb = { playerId: 'one', name: 'Starting QB', position: 'QB', projectedPoints: 20 }
    const unknown = { playerId: 'two', name: 'Backup QB', position: 'QB', projectedPoints: null }
    expect(compareLegalTradeLineups({ before: [qb, unknown], after: [qb, { ...unknown, projectedPoints: 10 }],
      slots: ['QB', 'QB'], eligibility: { QB: ['QB'] }, unit: 'fantasy points', period: 'League scoring' })).toBeNull()
  })

  it('withholds the lineup impact when a custom slot has no known eligibility', () => {
    const player = { playerId: 'one', name: 'Starting QB', position: 'QB', projectedPoints: 20 }
    expect(compareLegalTradeLineups({ before: [player], after: [player], slots: ['QB', 'CUSTOM'],
      eligibility: { QB: ['QB'], CUSTOM: ['CUSTOM'] }, unit: 'fantasy points', period: 'League scoring' })).toBeNull()
  })

  it('uses multi-position eligibility and reports category trade-offs', () => {
    const player = (id: string, position: string, projectedPoints: number, categories: Record<string, number>) =>
      ({ playerId: id, position, name: id, projectedPoints, categories, eligiblePositions: position.split('/') })
    const guard = player('guard', 'PG', 2, { AST: 2 })
    const before = [guard, player('wing', 'SG/SF', 3, { REB: 3 })]
    const after = [guard, player('forward', 'PF/SF', 5, { REB: 1, STL: 4 })]
    expect(compareLegalTradeLineups({ before, after, slots: ['PG', 'SF'], eligibility: { PG: ['PG'], SF: ['SF'] },
      unit: 'category index units per game', period: 'League categories' })).toMatchObject({
      delta: 2, starts: ['forward'], leaves: ['wing'], categories: [{ label: 'STL', delta: 4 }, { label: 'REB', delta: -2 }],
    })
  })
})

describe('league-scoped offer evaluation', () => {
  it('shows each side’s lineup change and asks for category totals before judging an imported roto offer', async () => {
    db.league.findUnique.mockResolvedValue({ id: 'nba', sport: 'NBA', season: 2026, leagueSize: 2, status: 'in_season',
      platform: 'yahoo', leagueType: 'redraft', settings: { scoring_mode: 'roto', roster_positions: ['PG:1', 'SF:1', 'BN:1'] } })
    db.roster.findMany.mockResolvedValue([
      { id: 'mine', platformUserId: 'm', redraftRosterId: null, faabRemaining: 70, playerData: { players: ['one', 'two'] } },
      { id: 'other', platformUserId: 'o', redraftRosterId: null, faabRemaining: 20, playerData: { players: ['three', 'four'] } },
    ])
    db.leagueTeam.findMany.mockResolvedValue([
      { id: 'l1', externalId: '1', legacyRosterId: 'mine', platformUserId: 'm', teamName: 'First team', currentRank: 1 },
      { id: 'l2', externalId: '2', legacyRosterId: 'other', platformUserId: 'o', teamName: 'Second team', currentRank: 2 },
    ])
    board.mockResolvedValue({ ok: true, ctx: { scoringBasis: 'league', valueKind: 'categories', rosterIndex: new Map([
      ['one', { id: 'one', name: 'Guard A', position: 'PG', perGame: 3, sampleGames: 20 }],
      ['two', { id: 'two', name: 'Wing A', position: 'SG/SF', perGame: 4, sampleGames: 20, categoryContributions: { REB: 4 } }],
      ['three', { id: 'three', name: 'Guard B', position: 'PG', perGame: 3, sampleGames: 20 }],
      ['four', { id: 'four', name: 'Wing B', position: 'SF/PF', perGame: 6, sampleGames: 20, categoryContributions: { REB: 4, STL: 2 } }],
    ]) } })
    const offer = { leagueId: 'nba', userId: 'u', grade: grade(2), opponentTeamExternalId: '2',
      give: [{ kind: 'player' as const, rosterPlayerId: 'two', name: 'Wing A' }],
      get: [{ kind: 'player' as const, rosterPlayerId: 'four', name: 'Wing B' }] }
    expect(await loadTradeAdvice(offer)).toMatchObject({ action: 'review', rotoGap: expect.stringContaining('season totals for every team'),
      you: { name: 'First team', season: { label: 'Rotisserie standings' }, lineup: { delta: 2, starts: ['Wing B'], categories: [{ label: 'STL', delta: 2 }] } },
      partner: { name: 'Second team', lineup: { delta: -2, starts: ['Wing A'] } },
    })
    expect(await loadTradeAdvice({ ...offer, give: offer.get, get: offer.give })).toMatchObject({ action: 'review' })
  })
})

describe('trade playoff scenarios', () => {
  const ids = ['a', 'b', 'c', 'd']
  const sim: SimInput = {
    teams: ids.map((id) => ({ rosterId: id, wins: 6, losses: 6, pointsFor: 1200, profile: { mu: 100, sigma: 15, n: 12 } })),
    remaining: [{ a: 'a', b: 'b', week: 13 }, { a: 'c', b: 'd', week: 13 }, { a: 'a', b: 'c', week: 14 }, { a: 'b', b: 'd', week: 14 }],
    playoffTeams: 2, byeTeams: 0,
  }

  it('withholds a forecast when any remaining pairing is missing', () => {
    const partial = sim.remaining.slice(0, 3)
    expect(completeRemainingSchedule(ids, partial, 13, 14)).toBeNull()
    expect(estimateTradePlayoffChange({ ...sim, remaining: partial }, 42, 13, 14, [{ rosterId: 'a', points: 15 }])).toBeNull()
  })

  it('applies each roster shift independently to the verified week', () => {
    const result = estimateTradePlayoffChange(sim, 42, 13, 14, [{ rosterId: 'a', points: 15 }, { rosterId: 'b', points: -15 }])!
    expect(result.get('a')!.offerPlayoffPct).toBeGreaterThan(result.get('a')!.currentPlayoffPct)
    expect(result.get('b')!.offerPlayoffPct).toBeLessThan(result.get('b')!.currentPlayoffPct)
  })
})
