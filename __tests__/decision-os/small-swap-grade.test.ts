/**
 * 🛑 A 26-POINT BENCH PLAYER FOR A 27-POINT ONE GRADED A AND F (trade engine audit, 2026-12-21).
 *
 * Every sport but the NFL prices a player by what he adds over the best free agent. With a 25-point free agent
 * one of them adds 1 and the other 2, so the gap read "50%" — a landslide between two players nobody starts.
 * A deal where both sides are worth less than a typical starter is measured against that starter instead.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { gradeSportPointsDeal, typicalStarterValue, type BoardPlayer, type SportPointsContext } from '@/lib/decision-os/trade/sportPointsValue'
import { gradeSportDynastyDeal, type DynastyGradedSport, type SportDynastyContext } from '@/lib/decision-os/trade/sportDynastyValue'
import { gradeNcaafRedraftDeal, type NcaafRedraftContext } from '@/lib/decision-os/trade/ncaafRedraftValue'
import { signedGapPct } from '@/lib/trade-intel/gradeScale'
import { SMALL_DEAL_BASIS } from '@/lib/decision-os/trade/tradeGrade'

const p = (id: string, perGame: number): BoardPlayer => ({ id, name: id, position: 'PG', perGame, sampleGames: 60, aliases: [] })
// Ten teams starting two guards each: 20 starters from 60 down to 41, then the bench.
const board: BoardPlayer[] = [
  ...Array.from({ length: 20 }, (_, i) => p(`starter${i + 1}`, 60 - i)),
  p('low', 34), p('bench27', 27), p('bench26', 26), p('wire', 25),
]
type Ctx = SportPointsContext & { sport: DynastyGradedSport }
const ctx = (over: Partial<Ctx> = {}): Ctx => ({
  sport: 'NBA', board, teams: 10, startersPerTeam: 2, scoringBasis: 'league',
  replacementByPosition: new Map([['PG', { name: 'wire', perGame: 25 }]]),
  window: { season: 2026, seasonLabel: '2026-27', gamesRemaining: 50 },
  ...over,
})
const ids = (...list: string[]) => list.map((playerId) => ({ kind: 'player' as const, playerId, name: playerId }))
const grade = (give: string[], get: string[], over: Partial<Ctx> = {}) => {
  const g = gradeSportPointsDeal({ give: ids(...give), get: ids(...get), ctx: ctx(over) })
  if (!g.graded) throw new Error(g.reason)
  return g
}

describe('two bench-level sides grade close to even', () => {
  it('🛑 a 26-point player for a 27-point one is a C for both teams, and the basis says why', () => {
    const g = grade(['bench26'], ['bench27'])
    expect([g.letter, g.partnerLetter]).toEqual(['C', 'C'])
    expect(g.basis).toContain(SMALL_DEAL_BASIS)
    // The values on the lines are untouched: 1 and 2 points over the wire for 50 games.
    expect([g.giveValue, g.getValue]).toEqual([50, 100])
  })

  it('both managers still read one gap from their own side', () => {
    const mine = grade(['bench26'], ['low'])
    const theirs = grade(['low'], ['bench26'])
    expect(theirs.percentDiff).toBe(-mine.percentDiff)
    expect([theirs.letter, theirs.partnerLetter]).toEqual([mine.partnerLetter, mine.letter])
    // A real difference below the starter line still shows: 9 points a game against 1.
    expect(mine.percentDiff).toBeGreaterThan(25)
  })

  it('[control] a deal holding a typical starter or better grades exactly as before', () => {
    for (const [give, get] of [[['starter12'], ['starter5']], [['low', 'bench27'], ['starter1']], [['starter20'], ['starter10']]]) {
      const now = grade(give!, get!)
      const before = grade(give!, get!, { startersPerTeam: undefined })
      expect(now.percentDiff).toBe(before.percentDiff)
      expect(now.gapScale).toBeUndefined()
      expect(now.basis).not.toContain(SMALL_DEAL_BASIS)
    }
  })

  it('a league whose lineup is not known keeps the plain gap', () => {
    expect(grade(['bench26'], ['bench27'], { startersPerTeam: undefined }).percentDiff).toBe(50)
  })

  it('🛑 the same holds in a dynasty league', () => {
    const dynasty: SportDynastyContext = { ages: new Map(board.map((b) => [b.id, 25])), nextDraftYear: 2027 }
    const g = gradeSportDynastyDeal({ give: ids('bench26'), get: ids('bench27'), ctx: ctx(), dynasty })
    expect(g).toMatchObject({ graded: true, letter: 'C', partnerLetter: 'C' })
    const star = gradeSportDynastyDeal({ give: ids('starter20'), get: ids('starter1'), ctx: ctx(), dynasty })
    expect(star).toMatchObject({ graded: true, letter: 'A', partnerLetter: 'F' })
  })

  it('🛑 and in a college football league', () => {
    const rostered = board.filter((b) => b.id !== 'wire').map((b) => ({ rosterPlayerId: b.id, name: b.name, position: 'RB' }))
    const college: NcaafRedraftContext = {
      rostered, perGameByRosterId: new Map(rostered.map((r) => [r.rosterPlayerId, { perGame: board.find((b) => b.id === r.rosterPlayerId)!.perGame, position: 'RB' }])),
      replacementByPosition: new Map([['RB', { name: 'wire', perGame: 25 }]]),
      window: { season: 2026, weeks: 6, throughWeek: 14 } as NcaafRedraftContext['window'],
      starters: 20,
    }
    const one = (id: string) => [{ kind: 'player' as const, name: id, rosterPlayerId: id }]
    expect(gradeNcaafRedraftDeal({ give: one('bench26'), get: one('bench27'), ctx: college })).toMatchObject({ graded: true, letter: 'C', partnerLetter: 'C' })
    expect(gradeNcaafRedraftDeal({ give: one('starter20'), get: one('starter1'), ctx: college })).toMatchObject({ graded: true, letter: 'A', partnerLetter: 'F' })
  })
})

describe('the pieces', () => {
  it('a typical starter is the middle one, not the average a few stars pull up', () => {
    expect(typicalStarterValue([1000, 100, 90, 80, 70, 1, 0, 0], 5)).toBe(90)
    expect(typicalStarterValue([], 5)).toBeNull()
    expect(typicalStarterValue([10, 5], 0)).toBeNull()
    expect(typicalStarterValue([0, 0, 0], 3)).toBeNull()
  })

  it('the gap is an exact mirror at any scale, and a scale below the deal changes nothing', () => {
    for (const [a, b, scale] of [[50, 100, 900], [3, 8, 11], [700, 500, 750], [0.01, 95, 1000]] as const) {
      expect(signedGapPct(b, a, scale)).toBe(-signedGapPct(a, b, scale))
    }
    expect(signedGapPct(700, 1000, 900)).toBe(signedGapPct(700, 1000))
  })
})
