import { describe, expect, it } from 'vitest'
import { likelyWins, sideSpread, winChance, type SideSpread, type StarterState } from '@/lib/core-app/winChance'
import { projectedStdDev } from '@/lib/projections/winProbability'

/* The "Now 45%, after the swap 59%" on the /core home, and "2 or 3 wins" over every game. */

const line = (points: Array<number | null>, state: StarterState = 'upcoming') => sideSpread(points.map((p) => ({ points: p, state })))
const side = (spread: SideSpread | null, score = 0) => ({ score, spread })

describe('sideSpread', () => {
  it('adds up the points, and the spread of each player on his own', () => {
    const s = line([20, 10])!
    expect(s.all.points).toBe(30)
    expect(s.all.variance).toBeCloseTo(projectedStdDev(20) ** 2 + projectedStdDev(10) ** 2)
    expect(s.left).toEqual(s.all)
  })

  it('has no answer when a starter has no projection, and none for an empty lineup', () => {
    expect(line([20, null])).toBeNull()
    expect(sideSpread([])).toBeNull()
  })

  it('a starter on a bye adds nothing and hides nothing', () => {
    const s = sideSpread([{ points: 20, state: 'upcoming' }, { points: null, state: 'bye' }])
    expect(s?.all.points).toBe(20)
  })

  it('knows what is left only when nobody is on the field', () => {
    expect(sideSpread([{ points: 20, state: 'final' }, { points: 10, state: 'upcoming' }])?.left?.points).toBe(10)
    expect(sideSpread([{ points: 20, state: 'live' }, { points: 10, state: 'upcoming' }])?.left).toBeNull()
    expect(sideSpread([{ points: 20, state: 'unknown' }])?.left).toBeNull()
    // Ruled out: zero points left whatever his club is doing.
    expect(sideSpread([{ points: 0, state: 'live' }, { points: 10, state: 'upcoming' }])?.left?.points).toBe(10)
  })
})

describe('winChance', () => {
  const even = line([15, 15, 15])

  it('two equal lineups are a coin flip, and the better one is the favorite', () => {
    expect(winChance({ you: side(even), them: side(even), scored: false })).toBe(50)
    const better = winChance({ you: side(line([20, 20, 20])), them: side(even), scored: false })!
    expect(better).toBeGreaterThan(50)
    expect(winChance({ you: side(even), them: side(line([20, 20, 20])), scored: false })).toBe(100 - better)
  })

  it('goes up with the players about to be started, never past 99', () => {
    const hole = line([15, 15, 0])
    const now = winChance({ you: side(hole), them: side(even), scored: false })!
    expect(winChance({ you: side(hole), them: side(even), scored: false, adding: [15] })!).toBeGreaterThan(now)
    expect(winChance({ you: side(line([60, 60, 60])), them: side(line([1])), scored: false })).toBe(99)
  })

  it('once somebody has scored it is the score plus who is left', () => {
    const final = line([15, 15, 15], 'final')
    const last = line([10])
    expect(winChance({ you: side(last, 90), them: side(last, 90), scored: true })).toBe(50)
    expect(winChance({ you: side(last, 100), them: side(last, 90), scored: true })!).toBeGreaterThan(50)
    // Nothing left to play is a result, not a chance.
    expect(winChance({ you: side(final, 100), them: side(final, 90), scored: true })).toBeNull()
  })

  it('says nothing while a game that matters is being played, or when a side is unknown', () => {
    expect(winChance({ you: side(line([15], 'live'), 40), them: side(even, 30), scored: true })).toBeNull()
    expect(winChance({ you: side(null), them: side(even), scored: false })).toBeNull()
  })
})

describe('likelyWins', () => {
  it('is the likeliest number of wins and the next likeliest beside it', () => {
    expect(likelyWins([50, 50, 50])).toEqual({ from: 1, to: 2 })
    expect(likelyWins([70, 59, 24, 39, 52, 58])).toEqual({ from: 3, to: 4 })
  })
  it('is one number when that alone is more likely than not', () => {
    expect(likelyWins([99, 99, 1])).toEqual({ from: 2, to: 2 })
  })
  it('one game has no range', () => {
    expect(likelyWins([70])).toBeNull()
  })
})
