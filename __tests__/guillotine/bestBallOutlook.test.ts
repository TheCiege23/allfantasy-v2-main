/**
 * What a best ball Guilly team still has to come (lib/guillotine/bestBallOutlook.ts). Nobody sets its lineup, so its
 * stored starters are empty until its players have played: read as a lineup, that is "done for the week".
 */
import { describe, expect, it } from 'vitest'
import { bestBallTeamOutlook, importedBestBallSlots, type BestBallPlayer } from '@/lib/guillotine/bestBallOutlook'

const SLOTS = importedBestBallSlots({ roster_positions: ['FLEX', 'FLEX', 'FLEX', 'FLEX', 'SUPER_FLEX', 'BN', 'BN', 'BN', 'BN', 'BN'] }, 'NFL')!

const player = (playerId: string, position: string, projection: number | null, over: Partial<BestBallPlayer['weeks'][number]> = {}): BestBallPlayer => ({
  playerId, position, weeks: [{ banked: 0, projection, games: 1, left: 1, ...over }],
})

/** A real team in a real best ball Guilly league, week 16 of 2026, before any of its players had played. */
const RIDGEWALKER = [
  player('Josh Allen', 'QB', 23.67), player('Bryce Young', 'QB', 17.2),
  player('Tony Pollard', 'RB', 18.44), player('Matthew Golden', 'WR', 18.37), player('Parker Washington', 'WR', 16.98),
  player('Bhayshul Tuten', 'RB', 16.61), player('Jonathan Taylor', 'RB', 16.49), player('Tetairoa McMillan', 'WR', 15.85),
  player('Josh Jacobs', 'RB', 15.73), player('George Kittle', 'TE', 13.81),
]

describe('the slots', () => {
  it('counts each kind of starting slot and leaves the bench out', () => {
    expect(SLOTS.map((s) => [s.slot, s.count])).toEqual([['FLEX', 4], ['SFLEX', 1]])
    expect(SLOTS[0]!.eligible).toEqual(['RB', 'WR', 'TE'])
    expect(SLOTS[1]!.eligible).toEqual(['QB', 'RB', 'WR', 'TE'])
  })
  it('a league that stores no slots, or one we do not know, has no odds rather than wrong ones', () => {
    expect(importedBestBallSlots({}, 'NFL')).toBeNull()
    expect(importedBestBallSlots({ roster_positions: ['QB', 'MYSTERY'] }, 'NFL')).toBeNull()
  })
})

describe('what is still to come', () => {
  it('🛑 a team whose players are all still to play is not done for the week', () => {
    const o = bestBallTeamOutlook(RIDGEWALKER, SLOTS, { current: 0 })
    // Allen in the superflex, then the best four of the rest that a flex can hold: 23.67 + 18.44 + 18.37 + 16.98 + 16.61.
    expect(o).toEqual({ playersLeft: 10, starters: 10, gamesLeft: 10, remainingProjection: 94.1, partial: false })
  })

  it('🛑 counts the best lineup, never the whole roster', () => {
    const everyone = RIDGEWALKER.reduce((n, p) => n + p.weeks[0]!.projection!, 0)
    expect(everyone).toBeGreaterThan(170)
    expect(bestBallTeamOutlook(RIDGEWALKER, SLOTS, { current: 0 }).remainingProjection).toBeLessThan(everyone * 0.6)
  })

  it('a player who has played adds what he scored, and the finish is measured from the score on the board', () => {
    const played = RIDGEWALKER.map((p) => (p.playerId === 'Tony Pollard' ? player(p.playerId, 'RB', 18.44, { banked: 30, left: 0 }) : p))
    const o = bestBallTeamOutlook(played, SLOTS, { current: 30 })
    // The finish is 30 + 23.67 + 18.37 + 16.98 + 16.61 = 105.63, of which 30 is on the board.
    expect(o).toMatchObject({ playersLeft: 9, gamesLeft: 9, remainingProjection: 75.6 })
  })

  it('a bad game already played is replaced, so the bench still matters', () => {
    const slots = importedBestBallSlots({ roster_positions: ['FLEX'] }, 'NFL')!
    const o = bestBallTeamOutlook([player('bust', 'RB', 15, { banked: 2, left: 0 }), player('bench', 'WR', 12)], slots, { current: 2 })
    expect(o.remainingProjection).toBe(10)
  })

  it('a player in the middle of his game finishes at his projection or his score, whichever is higher', () => {
    const slots = importedBestBallSlots({ roster_positions: ['FLEX'] }, 'NFL')!
    expect(bestBallTeamOutlook([player('a', 'RB', 15, { banked: 6 })], slots, { current: 6 }).remainingProjection).toBe(9)
    expect(bestBallTeamOutlook([player('a', 'RB', 15, { banked: 22 })], slots, { current: 22 }).remainingProjection).toBe(0)
  })

  it('a player nobody projects is not counted as to play, and a team of them has an unknown remainder', () => {
    const o = bestBallTeamOutlook([...RIDGEWALKER, player('stash', 'WR', null)], SLOTS, { current: 0 })
    expect(o).toMatchObject({ playersLeft: 10, partial: true, remainingProjection: 94.1 })
    expect(bestBallTeamOutlook([player('stash', 'WR', null)], SLOTS)).toMatchObject({ playersLeft: 1, remainingProjection: null })
  })

  it('everybody has played: nothing left', () => {
    const over = RIDGEWALKER.map((p) => player(p.playerId, p.position!, p.weeks[0]!.projection, { banked: 10, left: 0 }))
    expect(bestBallTeamOutlook(over, SLOTS, { current: 50 })).toMatchObject({ playersLeft: 0, gamesLeft: 0, remainingProjection: 0 })
  })
})

describe('a sport that plays several games a week', () => {
  const G = importedBestBallSlots({ roster_positions: ['G'] }, 'NBA')!
  it('🛑 adds the share of the projection still to play to the points already scored', () => {
    // 40 a week over 4 games, 2 left: 20 still to come on top of the 25 he has.
    const o = bestBallTeamOutlook([player('g', 'PG', 40, { banked: 25, games: 4, left: 2 })], G, { current: 25 })
    expect(o).toMatchObject({ playersLeft: 1, gamesLeft: 2, remainingProjection: 20 })
  })
  it('counts tonight on its own', () => {
    const o = bestBallTeamOutlook([player('g', 'PG', 40, { banked: 25, games: 4, left: 2, leftToday: 1 })], G, { current: 25, tonight: true })
    expect(o).toMatchObject({ playersTonight: 1, gamesTonight: 1, tonightProjection: 10 })
  })
  it('🛑 scores each week of a two-week period as its own lineup', () => {
    const two = (id: string, a: number, b: number): BestBallPlayer => ({ playerId: id, position: 'PG', weeks: [a, b].map((projection) => ({ banked: 0, projection, games: 3, left: 3 })) })
    // One guard counts each week: the best of week one (30) and the best of week two (35), never one player's 50.
    expect(bestBallTeamOutlook([two('x', 30, 20), two('y', 10, 35)], G).remainingProjection).toBe(65)
  })
})
