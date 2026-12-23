/**
 * THE grade for a 3, 4 or 5 team trade (owner, 2026-12-02: "build the grading system for 3 or more team trades.
 * i would say up to 5 teams"). Each team is graded by the league's one grader on what it sends against what it
 * gets, and one line says whether the deal is even across all of them.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  gradeMultiTeamDeal,
  gradeTeamWith,
  letterForTotals,
  MAX_TRADE_TEAMS,
  multiTeamFairness,
  multiTeamSides,
  TOO_MANY_TEAMS_REASON,
  type MultiTeamSide,
} from '@/lib/decision-os/trade/multiTeamTradeGrade'
import { gradeTrade, withYourTeamLetter, type TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import type { GradeInputs } from '@/lib/decision-os/trade/tradeGradeInputs'

/** The league's grader, stood in for: every asset is worth the number in its name ("p:1200"). */
const valueOf = (g: GradeInputs) => g.assets.reduce((s, a) => s + (a.kind === 'player' ? Number(String(a.name).split(':')[1]) : a.kind === 'faab' ? a.amount : 0), 0)
const grade = async (side: MultiTeamSide): Promise<TradeGradeView> =>
  gradeTrade({
    giveValue: valueOf(side.give), getValue: valueOf(side.get), giveMarket: valueOf(side.give), getMarket: valueOf(side.get), unpriced: 0,
    giveCount: side.give.assets.length, getCount: side.get.assets.length, basis: 'Test chart', scoringApplied: false, needApplied: false, needGap: null, lines: [], moves: [],
  })

type Move = { fromRosterId: string; toRosterId: string; name: string }
const move = (fromRosterId: string, toRosterId: string, value: number): Move => ({ fromRosterId, toRosterId, name: `p:${value}` })
const toInputs = (moves: Move[]): GradeInputs => ({ assets: moves.map((m) => ({ kind: 'player' as const, name: m.name })), unpriceable: [] })
const run = (teams: string[], moves: Move[]) => gradeMultiTeamDeal({ sides: multiTeamSides(teams, moves, toInputs), grade })
const letters = (out: Awaited<ReturnType<typeof run>>) => out.teams.map((t) => (t.grade.graded ? t.grade.letter : null))

describe('multiTeamSides', () => {
  it('gives each team everything it sends and everything it gets, whoever the other team is', () => {
    const sides = multiTeamSides(['a', 'b', 'c'], [move('a', 'b', 100), move('a', 'c', 50), move('b', 'c', 70), move('c', 'a', 120)], toInputs)
    expect(sides.map((s) => [s.rosterId, valueOf(s.give), valueOf(s.get)])).toEqual([['a', 150, 120], ['b', 70, 100], ['c', 120, 120]])
  })

  it('ignores a move to itself or to a team outside the deal', () => {
    const sides = multiTeamSides(['a', 'b', 'c'], [move('a', 'a', 999), move('a', 'z', 999), move('z', 'b', 999), move('a', 'b', 10)], toInputs)
    expect(sides.map((s) => [valueOf(s.give), valueOf(s.get)])).toEqual([[10, 0], [0, 10], [0, 0]])
  })
})

describe('gradeMultiTeamDeal', () => {
  it('grades three teams each on value in against value out, on the two-team scale', async () => {
    // a sends 1000, gets 1300 (+23%, B). b sends 1300, gets 1000 (the mirror, D). c sends 500, gets 500 (C).
    const out = await run(['a', 'b', 'c'], [move('a', 'b', 1000), move('b', 'a', 800), move('b', 'c', 500), move('c', 'a', 500)])
    expect(letters(out)).toEqual(['B', 'D', 'C'])
    expect(out.teams[0]!.grade).toMatchObject({ graded: true, giveValue: 1000, getValue: 1300 })
    // The same totals grade the same letter in a two-team deal.
    expect(letterForTotals(1000, 1300)).toBe('B')
    expect(out.fairness).toMatchObject({ kind: 'uneven', label: 'Favors 1 team, costs 1 team', aheadRosterIds: ['a'], behindRosterIds: ['b'] })
  })

  it('grades four and five teams, and calls an even ring fair', async () => {
    for (const n of [4, 5]) {
      const teams = Array.from({ length: n }, (_, i) => `t${i}`)
      const ring = teams.map((t, i) => move(t, teams[(i + 1) % n]!, 1000))
      const out = await run(teams, ring)
      expect(letters(out)).toEqual(Array(n).fill('C'))
      expect(out.fairness).toMatchObject({ kind: 'fair', label: `Even for all ${n} teams`, spreadPct: 0 })
    }
  })

  it('an A or an F anywhere makes the deal lopsided', async () => {
    const out = await run(['a', 'b', 'c'], [move('a', 'b', 1000), move('b', 'c', 1000), move('c', 'a', 2000)])
    expect(letters(out)).toEqual(['A', 'C', 'F'])
    expect(out.fairness).toMatchObject({ kind: 'lopsided', label: 'Favors 1 team, costs 1 team' })
    expect(out.fairness.spreadPct).toBe(100)
  })

  it('a team that only gives or only gets has no letter, and the deal has no fairness line', async () => {
    const out = await run(['a', 'b', 'c'], [move('a', 'b', 1000), move('b', 'a', 1000), move('a', 'c', 200)])
    expect(letters(out)).toEqual(['D', 'C', null])
    expect(out.teams[2]!.grade).toMatchObject({ graded: false, reason: expect.stringContaining('sends nothing') })
    expect(out.fairness).toMatchObject({ kind: 'incomplete', label: null })
  })

  it('one team’s grade failing leaves the others graded', async () => {
    const failing = vi.fn(async (side: MultiTeamSide) => {
      if (side.rosterId === 'b') throw new Error('boom')
      return grade(side)
    })
    const out = await gradeMultiTeamDeal({ sides: multiTeamSides(['a', 'b', 'c'], [move('a', 'b', 1000), move('b', 'c', 1000), move('c', 'a', 1000)], toInputs), grade: failing })
    expect(letters(out)).toEqual(['C', null, 'C'])
    expect(out.fairness.kind).toBe('incomplete')
  })

  it(`refuses more than ${MAX_TRADE_TEAMS} teams in plain words, without asking the grader`, async () => {
    const teams = ['a', 'b', 'c', 'd', 'e', 'f']
    const asked = vi.fn(grade)
    const out = await gradeMultiTeamDeal({ sides: multiTeamSides(teams, teams.map((t, i) => move(t, teams[(i + 1) % 6]!, 1000)), toInputs), grade: asked })
    expect(asked).not.toHaveBeenCalled()
    expect(out.teams).toHaveLength(6)
    for (const t of out.teams) expect(t.grade).toEqual({ graded: false, reason: TOO_MANY_TEAMS_REASON, basis: null })
    expect(TOO_MANY_TEAMS_REASON).toBe('A trade can include up to 5 teams. Remove a team to see the grade.')
    expect(out.fairness.kind).toBe('incomplete')
  })
})

describe('gradeTeamWith', () => {
  const side = (rosterId: string): MultiTeamSide => ({ rosterId, give: toInputs([move(rosterId, 'x', 1)]), get: toInputs([move('x', rosterId, 1)]) })
  it('grades the viewer’s side as the viewer, and every other team as itself (2026-12-23)', async () => {
    const asked = vi.fn(async () => ({ graded: false as const, reason: 'x', basis: null }))
    const run = gradeTeamWith(asked as never, null, 'a')
    await run(side('a'))
    await run(side('b'))
    expect(asked.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      expect.objectContaining({ viewerSide: true }),
      expect.objectContaining({ viewerSide: false, ownTeam: 'b' }),
    ])
    expect((asked.mock.calls[0] as unknown[])[1]).not.toHaveProperty('ownTeam')
  })
  it('with no viewer in the deal, every team is graded as itself', async () => {
    const asked = vi.fn(async () => ({ graded: false as const, reason: 'x', basis: null }))
    await gradeTeamWith(asked as never, null, null)(side('a'))
    expect((asked.mock.calls[0] as unknown[])[1]).toMatchObject({ viewerSide: false, ownTeam: 'a' })
  })
})

describe('multiTeamFairness', () => {
  it('reads the LEAGUE-VALUE letter, never a viewer’s your-team letter', async () => {
    const even = await grade({ rosterId: 'a', give: toInputs([move('a', 'b', 1000)]), get: toInputs([move('b', 'a', 1000)]) })
    if (!even.graded) throw new Error('control')
    // The viewer's roster need turns their own headline into an A; the deal itself is still even.
    const yourTeam = withYourTeamLetter({ ...even, rosterFit: { giveValue: 1000, getValue: 2000, percentDiff: 50, moves: [] } })
    expect(yourTeam.graded && yourTeam.letter).toBe('A')
    expect(multiTeamFairness([{ rosterId: 'a', grade: yourTeam }, { rosterId: 'b', grade: even }, { rosterId: 'c', grade: even }]))
      .toMatchObject({ kind: 'fair', label: 'Even for all 3 teams' })
  })
})
