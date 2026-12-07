import { describe, expect, it, vi } from 'vitest'
import { bestTradeWaiver, shortlistTradeOptions, type TradeOptionPlayer } from '@/lib/decision-os/trade/tradeAlternatives'
import { simulateDailyTradeWindow } from '@/lib/decision-os/trade/dailyTradeSchedule'
import type { ScheduleGame } from '@/lib/sports-data/riScheduleCache'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

const player = (id: string, position: string, projectedPoints: number, young = false): TradeOptionPlayer =>
  ({ id, playerId: id, name: id, position, projectedPoints, young })
const slots = ['C', 'D']
const eligibility = { C: ['C'], D: ['D'] }
const mine = { id: 'my', name: 'My team', players: [player('injured', 'C', 10), player('defender', 'D', 10), player('reserve D', 'D', 8)] }
const team = { id: 'other', name: 'Other team', players: [player('replacement C', 'C', 7), player('starter C', 'C', 11), player('their D', 'D', 6)] }
const input = { mine, teams: [team], slots, eligibility, offeredGiveIds: new Set<string>(), focusPositions: [] }

describe('trade alternatives', () => {
  it('finds a rostered injury replacement while improving the other team’s lineup', () => {
    const choices = shortlistTradeOptions({ ...input, goal: 'win-now',
      injured: [{ id: 'injured', name: 'injured', position: 'C', status: 'Out' }] })
    expect(choices).toContainEqual(expect.objectContaining({ give: expect.objectContaining({ id: 'reserve D' }),
      get: expect.objectContaining({ id: 'replacement C' }), team: expect.objectContaining({ id: 'other' }),
      openingFilled: true, lineupGain: 7, partnerGain: 2 }))
    expect(choices.some((pair) => pair.give.id === 'injured')).toBe(false)
  })

  it('looks for a verified young player when the manager chooses a rebuild', () => {
    const prospect = player('prospect D', 'D', 5, true)
    const choices = shortlistTradeOptions({ ...input, goal: 'rebuild', injured: [],
      teams: [{ ...team, players: [...team.players, prospect] }] })
    expect(choices[0]?.get.id).toBe('prospect D')
  })

  it('finds a waiver claim that preserves the starting lineup and names a legal drop candidate', () => {
    const choices = bestTradeWaiver({ mine: mine.players.slice(1), available: [player('waiver C', 'C', 5)],
      slots, eligibility, hasSpace: false, droppableIds: new Set(['reserve D']) })
    expect(choices).toMatchObject({ player: { id: 'waiver C' }, drop: { id: 'reserve D' }, openingFilled: true, lineupGain: 5 })
    expect(bestTradeWaiver({ mine: mine.players.slice(1), available: [player('waiver C', 'C', 5)],
      slots, eligibility, hasSpace: false, droppableIds: new Set(['defender']) })).toBeNull()
  })
})

describe('daily trade schedule', () => {
  const game = (id: string, day: string, homeTeam: string, awayTeam: string): ScheduleGame =>
    ({ gameId: id, day, homeTeam, awayTeam, startTime: null, status: 'scheduled', seasonType: 'regular', eventName: null, replacedBy: null })

  it('starts an eligible player on each available day and keeps raw totals for ratio calculations', () => {
    const a = player('wing', 'C', 4)
    const b = player('goalie', 'G', 6)
    const games = [game('1', '2026-12-07', 'Boston Bruins', 'Ottawa Senators'),
      game('2', '2026-12-08', 'New York Rangers', 'Toronto Maple Leafs'),
      game('3', '2026-12-09', 'Toronto Maple Leafs', 'Boston Bruins')]
    const result = simulateDailyTradeWindow({ sport: 'NHL', games, start: '2026-12-07', slots: ['C', 'G'],
      eligibility: { C: ['C'], G: ['G'] }, teamsByPlayer: new Map([['wing', 'BOS'], ['goalie', 'TOR']]),
      players: [a, { ...b, appearanceShare: 0.5, statsPerTeamGame: { g_toi: 30, ga: 1 } }] })
    expect(result).toMatchObject({ points: 20, starterGames: 4, goalieAppearances: 1, possibleGoalieGames: 2,
      totals: { g_toi: 60, ga: 2 } })
  })
})
