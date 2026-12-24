import { describe, expect, it } from 'vitest'
import {
  assembleBracket, gamesFromPairings, projectedGames, roundWeeks, yourPathIn, type BoardTeam, type WeekState,
} from '@/lib/core-app/playoffBoardModel'
import { postseasonFromBoard, warPlan } from '@/lib/core-app/postseason'
import { board } from './playoffBoardFixtures'

const teamsOf = (ids: string[], you = '2', seeded = true) =>
  new Map<string, BoardTeam>(ids.map((id) => [id, { id, name: `Team ${id}`, avatarUrl: null, record: null, seed: seeded ? Number(id) : null, isYou: id === you }]))

describe('the playoff bracket', () => {
  const games = [
    { key: '1', round: 1, weeks: [15], a: '1', b: '4' },
    { key: '2', round: 1, weeks: [15], a: '2', b: '3' },
    { key: '3', round: 2, weeks: [16], a: null, b: null, fromA: { kind: 'winner' as const, game: '1' }, fromB: { kind: 'winner' as const, game: '2' }, place: 1 },
    { key: '4', round: 2, weeks: [16], a: null, b: null, fromA: { kind: 'loser' as const, game: '1' }, fromB: { kind: 'loser' as const, game: '2' }, place: 3 },
  ]
  const build = (week15: WeekState, scoreOf = (id: string): number | null => 100 + Number(id), seeded = true) =>
    assembleBracket({ games, teams: teamsOf(['1', '2', '3', '4'], '2', seeded), weekState: (w) => (w === 15 ? week15 : 'upcoming'), scoreOf, advanceFromScores: true })!

  it('moves a winner on only once the game is final, and keeps the line back to where they came from', () => {
    const live = build('live').rounds[1]!.games[0]!
    expect([live.a.team, live.b.team]).toEqual([null, null])
    const done = build('final').rounds[1]!.games[0]!
    expect([done.a.team?.id, done.b.team?.id]).toEqual(['4', '3'])
    expect(done.sources).toEqual(['1', '2'])
  })

  it('never draws the third-place game as the final', () => {
    const b = build('final')
    expect(b.rounds[1]!.games.map((g) => g.key)).toEqual(['3'])
    expect(b.placements.map((g) => g.place)).toEqual([3])
  })

  it('gives a level game to the better seed, and to nobody when no seeds are known', () => {
    expect(build('final', () => 100).rounds[0]!.games.map((g) => g.winnerId)).toEqual(['1', '2'])
    expect(build('final', () => 100, false).rounds[0]!.games.map((g) => g.winnerId)).toEqual([null, null])
  })

  it('shows no score before kickoff, where the platform stores a 0', () => {
    expect(build('upcoming', () => 0).rounds[0]!.games[0]!.a.score).toBeNull()
  })
})

describe('today’s standings as a bracket', () => {
  it('six teams: two rest, and the best seed is drawn away from the second best', () => {
    const games = projectedGames(['1', '2', '3', '4', '5', '6'], 15, [1, 1, 2])
    expect(games.map((g) => [g.a, g.b, g.weeks])).toEqual([
      ['4', '5', [15]], ['3', '6', [15]], ['1', null, [16]], [null, '2', [16]], [null, null, [17, 18]],
    ])
    expect(roundWeeks(15, 3, [2, 2, 2])).toEqual([19, 20])
  })
})

describe('a bracket read from the pairings', () => {
  const score: Record<string, Record<string, number>> = { 15: { 1: 100, 4: 90, 2: 80, 3: 95, 5: 70, 6: 60 }, 16: {} }
  const read = (over: Partial<Parameters<typeof gamesFromPairings>[0]> = {}) => gamesFromPairings({
    field: ['1', '2', '3', '4'], startWeek: 15, roundLengths: [1, 1],
    pairs: new Map([[15, [['1', '4'], ['2', '3'], ['5', '6']]], [16, [['1', '3'], ['2', '4']]]]),
    weekState: (w) => (w === 15 ? 'final' : 'live'),
    scoreOf: (id, weeks) => score[weeks[0]!]?.[id] ?? null, ...over,
  })

  it('tells the final from the game for third by who has lost', () => {
    const { championship, lower } = read()!
    expect(championship.filter((g) => g.place === 1).map((g) => [g.a, g.b])).toEqual([['1', '3']])
    expect(championship.filter((g) => g.offPath).map((g) => [g.a, g.b])).toEqual([['2', '4']])
    expect(lower.map((g) => [g.a, g.b])).toEqual([['5', '6']])
  })

  it('a level semifinal still leads to the final it was played for', () => {
    const { championship } = read({ scoreOf: (id, weeks) => (weeks[0] === 15 ? (['2', '3'].includes(id) ? 88 : score[15]![id]!) : null),
      pairs: new Map([[15, [['1', '4'], ['2', '3']]], [16, [['1', '2'], ['3', '4']]]]) })!
    expect(championship.find((g) => g.place === 1)).toMatchObject({ a: '1', b: '2' })
  })

  it('🛑 says nothing when round one contradicts the standings', () => {
    // 5 is in and 4 is not: a tiebreak or a division winner the standings cannot show.
    expect(read({ pairs: new Map([[15, [['1', '5'], ['2', '3'], ['4', '6']]]]) })).toBeNull()
    // Six qualify, so two must rest; three games among them means the field is wrong.
    expect(read({ field: ['1', '2', '3', '4', '5', '6'] })).toBeNull()
  })
})

describe('what the page is told', () => {
  it('a projection is never an outcome', () => {
    const data = postseasonFromBoard(board('projected'))
    expect(data).toMatchObject({ championship: [], consolation: [], status: null, standing: null, projected: { seed: 2, bye: true, spots: 6 } })
    expect(warPlan({ ...data, week: 11, start: 15, seed: 2, spots: 6, deadline: null })[0]).toBe('Seed #2 · Top 6 qualify')
  })

  it('in the bracket, in the lower one, and out', () => {
    expect(postseasonFromBoard(board('playing')).status).toBe('competing')
    expect(postseasonFromBoard(board('missed')).status).toBe('eliminated')
  })

  it('🛑 only a published bracket can say you are out', () => {
    const missing = { ...board('playing'), you: yourPathIn({ championship: board('playing').championship, consolation: null, you: { id: '9', name: 'Team 9', avatarUrl: null, record: null, seed: 9, isYou: true } }) }
    expect(postseasonFromBoard({ ...missing, published: true }).status).toBe('eliminated')
    expect(postseasonFromBoard({ ...missing, published: false })).toMatchObject({ status: null, standing: null })
  })
})
