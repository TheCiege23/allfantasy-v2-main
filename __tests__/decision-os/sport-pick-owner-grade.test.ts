/**
 * 🛑 THE LAST-PLACE TEAM'S 1ST AND THE CHAMPION'S 1ST WERE ONE PRICE OUTSIDE THE NFL (trade engine audit, 2026-12-21).
 *
 * An NFL dynasty pick follows its original owner's finish. An NBA, NHL, MLB, soccer or college one was always the
 * middle of its round, so swapping your last-place 1st for the champion's graded as an even deal.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { gradeSportDynastyDeal, pickDynastyValue, youngPlayerPool, type DynastyGradedSport, type SportDynastyContext } from '@/lib/decision-os/trade/sportDynastyValue'
import type { BoardPlayer, SportPointsContext } from '@/lib/decision-os/trade/sportPointsValue'
import { createSportPointsGrader } from '@/lib/decision-os/trade/sportPointsGrader'
import { gamesPerWeekFrom, projectionFromOrder, projectPickSlots, weeklyRecords, type StandingsTeam } from '@/lib/trade-value/pickSlotProjection'

type Ctx = SportPointsContext & { sport: DynastyGradedSport }
// Twelve teams, and enough young guards that every pick of a round is a different one.
const board: BoardPlayer[] = Array.from({ length: 40 }, (_, i) => (
  { id: `g${i + 1}`, name: `Guard ${i + 1}`, position: 'PG', perGame: 60 - i, sampleGames: 60, aliases: [] }))
const ctx: Ctx = {
  sport: 'NBA', board, teams: 12, scoringBasis: 'league',
  replacementByPosition: new Map([['PG', { name: 'wire', perGame: 18 }]]),
  window: { season: 2026, seasonLabel: '2026-27', gamesRemaining: 50 },
}
const ages = new Map(board.map((b) => [b.id, 20]))
const TEAMS = Array.from({ length: 12 }, (_, i) => `t${i + 1}`) // t1 finishes last, t12 is the champion
const dynasty = (over: Partial<SportDynastyContext> = {}): SportDynastyContext => ({ ages, nextDraftYear: 2027, ...over })
const pick = (owner: string | undefined, over: Record<string, unknown> = {}) =>
  ({ kind: 'pick' as const, year: 2027, round: 1, ...(owner ? { originalRosterId: owner } : {}), ...over })
const swap = (give: ReturnType<typeof pick>, get: ReturnType<typeof pick>, d: SportDynastyContext) => {
  const g = gradeSportDynastyDeal({ give: [give], get: [get], ctx, dynasty: d })
  if (!g.graded) throw new Error(g.reason)
  return g
}
// Sixteen of twenty weeks played: t1 has won 1, t12 has won 15.
const standings: StandingsTeam[] = TEAMS.map((id, i) => ({ id, wins: 1 + Math.round((i * 14) / 11), losses: 15 - Math.round((i * 14) / 11), ties: 0, pointsFor: 16 * (900 + i * 30) }))
const inSeason = projectPickSlots({ teams: standings, seasonWeeks: 20, season: 2026, playoffTeams: 6, simulations: 400 })!
const pool = youngPlayerPool(ctx, dynasty())
const at = (over: Record<string, unknown>) => {
  const v = pickDynastyValue({ sport: 'NBA', pick: { ...pick(undefined), ...over }, pool, teams: 12, nextDraftYear: 2027 })
  if (!v.ok) throw new Error(v.reason)
  return v.value
}

describe('a pick outside the NFL follows its original owner', () => {
  it('🛑 the last-place team’s 1st is worth more than the champion’s, and the grade says where each lands', () => {
    const g = swap(pick('t1'), pick('t12'), dynasty({ pickSlots: inSeason }))
    expect(g.giveValue).toBeGreaterThan(g.getValue)
    expect(['D', 'F']).toContain(g.letter)
    expect(g.basis).toMatch(/2027 1st projected early \(\d+%\); 2027 1st projected late \(\d+%\)/)
    // Never outside the round's own early and late prices.
    expect(g.giveValue).toBeLessThanOrEqual(Math.round(at({ tier: 'early' })) + 1)
    expect(g.getValue).toBeGreaterThanOrEqual(Math.round(at({ tier: 'late' })) - 1)
  })

  it('[control] with no standings to read, both are the middle of the round, as before', () => {
    const g = swap(pick('t1'), pick('t12'), dynasty())
    expect([g.giveValue, g.getValue, g.letter]).toEqual([Math.round(at({})), Math.round(at({})), 'C'])
  })

  it('a draft order the league has set prices the exact slot', () => {
    const set = projectionFromOrder({ order: TEAMS, source: 'draft_order_set', draftYear: 2027 })!
    const g = swap(pick('t1'), pick('t12'), dynasty({ pickSlots: set }))
    expect([g.giveValue, g.getValue]).toEqual([Math.round(at({ roundPick: 1 })), Math.round(at({ roundPick: 12 }))])
    expect(g.basis).toContain('2027 1st pick 1.01, the draft order the league set')
  })

  it('only the next draft, a known owner and no named slot are placed', () => {
    const d = dynasty({ pickSlots: inSeason })
    const middle = Math.round(at({}))
    expect(swap(pick('t1', { tier: 'late' }), pick(undefined), d)).toMatchObject({ giveValue: Math.round(at({ tier: 'late' })), getValue: middle })
    expect(swap(pick('nobody'), pick(undefined), d)).toMatchObject({ giveValue: middle, getValue: middle })
    const later = swap(pick('t1', { year: 2028 }), pick('t12', { year: 2028 }), d)
    expect(later.giveValue).toBe(later.getValue)
  })

  it('the league grader reads the standings once, for its own sport, and only when a deal needs them', async () => {
    const loadPickSlots = vi.fn().mockResolvedValue(inSeason)
    const league = { id: 'l1', platform: 'sleeper', settings: {}, leagueType: 'dynasty', leagueSize: 12, season: 2026 }
    const grader = createSportPointsGrader({ sport: 'NBA', league }, {
      loadBase: vi.fn().mockResolvedValue({ ok: true, ctx: { ...ctx, dynasty: dynasty() } }), loadPickSlots,
    })!
    await grader.grade([{ kind: 'player', playerId: 'g1', name: 'Guard 1' }], [{ kind: 'player', playerId: 'g2', name: 'Guard 2' }])
    expect(loadPickSlots).not.toHaveBeenCalled()
    const g = await grader.grade([pick('t1')], [pick('t12')])
    expect(g.graded && g.giveValue > g.getValue).toBe(true)
    await grader.grade([pick('t12')], [pick('t1')])
    expect(loadPickSlots).toHaveBeenCalledExactlyOnceWith({ league, sport: 'NBA' })
    // A failed read prices the middle of the round rather than withholding the grade.
    const failing = createSportPointsGrader({ sport: 'NBA', league }, {
      loadBase: vi.fn().mockResolvedValue({ ok: true, ctx: { ...ctx, dynasty: dynasty() } }), loadPickSlots: vi.fn().mockRejectedValue(new Error('down')),
    })!
    expect(await failing.grade([pick('t1')], [pick('t12')])).toMatchObject({ graded: true, letter: 'C' })
  })
})

describe('records from a league that scores each category', () => {
  it('🛑 nine decisions a week are not nine weeks', () => {
    const each = standings.map((t) => ({ ...t, wins: t.wins * 9, losses: t.losses * 9 }))
    const weekly = weeklyRecords(each, 16, 20)!
    expect(weekly.map((t) => Math.round(t.wins + t.losses))).toEqual(standings.map(() => 16))
    expect(weekly[0]!.wins).toBeLessThan(weekly[11]!.wins)
    // Four weeks are still to play, as in the head-to-head league with the same standings.
    const slots = projectPickSlots({ teams: weekly, seasonWeeks: 20, season: 2026, playoffTeams: 6, simulations: 200, gamesPerWeek: gamesPerWeekFrom(16, 16, 20) })!
    expect(slots.weeksLeft).toBe(4)
    expect(weeklyRecords(each, null, 20)).toBeNull()
  })

  it('[control] one or two games a week are left alone', () => {
    expect(weeklyRecords(standings, 16, 20)).toEqual(standings)
    const median = standings.map((t) => ({ ...t, wins: t.wins * 2, losses: t.losses * 2 }))
    expect(weeklyRecords(median, 16, 20)).toEqual(median)
    expect(weeklyRecords(standings, null, 20)).toEqual(standings)
  })
})
