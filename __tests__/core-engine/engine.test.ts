import { describe, expect, it } from 'vitest'
import { categoryScores, forecastRosters, optimizeProjectedLineup, replacementLevel, rescore, simulateSeason,
  teamScoreDistribution, type Projection, type Season } from '@/lib/core/engine'

const v = (mean: number, sd = 1) => ({ mean, sd })
const player = (id: string, mean: number, ...positions: string[]) => ({ id, positions, ...v(mean) })
const slot = (slot: string, ...eligible: string[]) => ({ slot, eligible, count: 1 })
const qb = slot('QB', 'QB')
const flex = slot('SUPER_FLEX', 'QB', 'RB', 'TE', 'WR')
const receiving = { rec: v(6), yards: v(85, 10), td: v(1), fumbles: v(1) }
const receiver: Projection = { id: 'tight', positions: ['TE'], components: receiving }
const standard = { rec: 0, yards: 0.1, td: 6, fumbles: -2 }
const ppr = { ...standard, rec: 1 }

describe('NFL scoring and replacement', () => {
  it.each([['standard', standard, 12.5], ['PPR', ppr, 18.5]] as const)('%s scores the same stat line', (_, weights, expected) => {
    expect(rescore({ weights }, [receiver])[0].mean).toBe(expected)
  })
  it('adds tight end premium only for the eligible position', () => {
    const scored = rescore({ weights: ppr, positionBonus: { TE: { rec: 0.5 } } },
      [receiver, { ...receiver, id: 'wide', positions: ['WR'] }])
    expect(scored.map(p => p.mean)).toEqual([21.5, 18.5])
    expect(scored[0].sd ** 2).toBeCloseTo(2.25 + 1 + 36 + 4)
  })
  it('scores IDP sacks, tackles and a forced fumble in a flex seat', () => {
    const scored = rescore({ weights: { sack: 4, tackle: 1.5, ff: 3 } },
      [{ id: 'edge', positions: ['DL', 'LB'], components: { sack: v(2), tackle: v(5), ff: v(1) } }])
    expect(optimizeProjectedLineup(scored, [slot('IDP_FLEX', 'LB', 'DB')]).total).toBe(18.5)
  })
  it('reassigns superflex and honors byes and injuries', () => {
    const roster = [player('q', 30, 'QB'), player('r', 25, 'RB'), player('b', 5, 'QB'),
      ...rescore({ weights: ppr }, [{ ...receiver, games: 0 }, { ...receiver, id: 'ir', unavailable: true }])]
    expect(optimizeProjectedLineup(roster, [flex, qb]).total).toBe(55)
    expect(optimizeProjectedLineup(roster, [slot('TE', 'TE')]).unfilledSlots).toHaveLength(1)
    expect(() => teamScoreDistribution(roster, [slot('TE', 'TE')])).toThrow(/Incomplete/)
  })
  it('respects games per week and multiple positions, including a forced negative starter', () => {
    const roster = rescore({ weights: { pts: 1 } }, [
      { id: 'a', positions: ['F', 'C'], games: 3, components: { pts: v(7, 2) } },
      { id: 'b', positions: ['C'], games: 2, components: { pts: v(-1) } },
    ])
    expect(roster[0].sd).toBeCloseTo(Math.sqrt(12))
    expect(optimizeProjectedLineup(roster, [slot('C', 'C'), slot('F', 'F')]).total).toBe(19)
    expect(categoryScores({ era: v(2, 3) }, { era: { ...v(4, 4), lowerWins: true } }).era).toBeCloseTo(0.4)
  })
  it('computes league-specific demand and preserves the actual free-agent pool', () => {
    const pool = [player('fa', 24, 'QB'), player('fb', 12, 'QB'), player('fc', 5, 'QB')]
    const calc = (teamCount: number) => replacementLevel({ slots: [qb], teamCount }, [player('a', 30, 'QB')], pool)[0]
    expect(calc(2)).toMatchObject({ replacement: 12, bestAvailable: 24 })
    expect(calc(3).replacement).toBe(5)
    expect(calc(4).replacement).toBeNull()
    expect(() => calc(5)).toThrow()
  })
  it('models positive stack covariance without counting a benched receiver', () => {
    const roster = [player('a', 12, 'QB'), player('b', 8, 'WR'), player('c', 6, 'WR')].map(p => ({ ...p, team: 'IND' }))
    expect(teamScoreDistribution(roster, [flex, qb], 0.5).sd).toBeCloseTo(Math.sqrt(3))
  })
  it('rejects unknown uncertainty, missing stats and duplicate players', () => {
    expect(() => rescore({ weights: ppr }, [{ ...receiver, components: {} }])).toThrow()
    expect(() => rescore({ weights: { rec: 1 } }, [{ ...receiver, components: { rec: { mean: 4, sd: null } } }])).toThrow()
    expect(() => rescore({ weights: ppr }, [receiver, receiver])).toThrow()
  })
})

const season: Season = {
  playoffTeams: 3,
  weeks: [{ week: 14, games: [['a', 'b'], ['c', 'd']] }],
  teams: ['a', 'b', 'c', 'd'].map((id, i) => ({
    id, wins: 0, losses: 0, ties: 0, pointsFor: 0, allPlayWins: 0,
    weekly: [v(40 - 10 * i, 0), v(20 + i, 0), v(15 + i, 0)],
  })),
}

describe('seeded season model', () => {
  it('honors the real matchups, points tiebreaker, bye and bracket', () => {
    const out = simulateSeason(season, 9, 100)
    expect(out[0]).toMatchObject({ winOdds: 1, byeOdds: 1, playoffOdds: 1, titleOdds: 0 })
    expect(out[1].expectedSeed).toBe(3)
    expect(out[2].titleOdds).toBe(1)
    expect(out[3].playoffOdds).toBe(0)
  })
  it('scores median, normalized all-play and ties', () => {
    const weeks = [{ ...season.weeks[0], median: true, allPlay: true }]
    const out = simulateSeason({ ...season, weeks }, 5, 10)
    expect(out[0].expectedWins).toBe(3)
    expect(out[1].expectedWins).toBeCloseTo(1 + 2 / 3)
    const teams = season.teams.map(t => ({ ...t, weekly: Array(3).fill(v(1, 0)) }))
    expect(simulateSeason({ ...season, weeks, teams }, 2, 10)[0].expectedWins).toBe(1.5)
  })
  it('is deterministic across input order and conserves all probabilities', () => {
    const teams = season.teams.map(t => ({ ...t, weekly: Array(4).fill(v(105, 18)) }))
    const input = { ...season, reseed: true, roundLengths: [1, 2], teams }
    const out = simulateSeason(input, 100)
    expect(simulateSeason({ ...input, teams: [...teams].reverse() }, 100)).toEqual(out)
    expect(simulateSeason(input, 101, 500)).not.toEqual(out)
    for (const key of ['playoffOdds', 'byeOdds', 'titleOdds'] as const) {
      expect(out.reduce((a, b) => a + b[key], 0)).toBeCloseTo(key === 'playoffOdds' ? 3 : 1)
    }
    for (const t of out) expect(t.titleOdds).toBeCloseTo(0.25, 1)
  })
  it('rejects broken schedules and missing playoff weeks', () => {
    expect(() => simulateSeason({ ...season, weeks: [{ week: 1, games: [['a', 'a']] }] }, 1)).toThrow()
    expect(() => simulateSeason({ ...season, roundLengths: [1, 2] }, 1)).toThrow()
  })
  it('propagates a lineup change through rescoring into odds using common draws', () => {
    const project = (mean: number) => forecastRosters({
      ...season, slots: [qb], scoring: { weights: { pass: 1 } },
      teams: season.teams.map(t => ({ ...t, rosters: t.weekly.map(() => [{
        id: t.id, positions: ['QB'], components: { pass: v(t.id === 'a' ? mean : 20, 2) },
      }]) })),
    }, 42, 500)
    expect(project(50)[0].titleOdds).toBe(1)
    expect(project(10)[0].winOdds).toBe(0)
    expect(project(10)[2].winOdds).toBe(project(50)[2].winOdds)
  })
})
