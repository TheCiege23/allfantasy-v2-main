import { describe, expect, it } from 'vitest'
import { buildLineupFixes, compareFixes, pickWatchGame, type LineupFix, type OpenSpot } from '@/lib/core-app/lineupFixes'
import type { CoverOptions } from '@/lib/core-app/lineupCover'

/* What the /core home tells you to change in one lineup, and the game it tells you to watch. */

const EARLY = new Date('2027-01-03T18:00:00Z')
const LATE = new Date('2027-01-03T21:25:00Z')
const people: Record<string, { name: string; position: string; team: string; imageUrl: null; kickoff: Date | null }> = {
  willis: { name: 'Malik Willis', position: 'QB', team: 'MIA', imageUrl: null, kickoff: EARLY },
  higbee: { name: 'Tyler Higbee', position: 'TE', team: 'LAR', imageUrl: null, kickoff: LATE },
  bench1: { name: 'Bench One', position: 'TE', team: 'PIT', imageUrl: null, kickoff: LATE },
  bench2: { name: 'Bench Two', position: 'TE', team: 'BUF', imageUrl: null, kickoff: EARLY },
}
const out = (index: number, id: string, slot = 'TE'): OpenSpot => ({ index, slot, out: { id, status: 'Out' } })
const cover = (...direct: Array<[id: string, points: number | null]>): CoverOptions =>
  ({ direct: direct.map(([id, points]) => ({ id, name: people[id]!.name, points })), chain: null }) as unknown as CoverOptions
const build = (spots: OpenSpot[], coverOf: (s: OpenSpot) => CoverOptions, canName = true) =>
  buildLineupFixes({ spots, canName, coverOf, player: (id) => people[id] ?? null })

describe('buildLineupFixes', () => {
  it('names who to sit, who to start, and the earlier of their two kickoffs', () => {
    const [fix] = build([out(0, 'higbee')], () => cover(['bench2', 9.2]))
    expect(fix).toMatchObject({
      kind: 'out', slot: 'TE', benchEmpty: false, slide: null,
      sit: { name: 'Tyler Higbee', status: 'Out' }, start: { name: 'Bench Two', points: 9.2 },
      // He kicks off first, so the swap has to be made before HIS game.
      lockAt: EARLY.toISOString(),
    })
  })

  it('never offers one bench player for two spots', () => {
    const fixes = build([out(0, 'willis'), out(1, 'higbee')], () => cover(['bench1', 11], ['bench2', 7]))
    expect(fixes.map((f) => f.start?.name).sort()).toEqual(['Bench One', 'Bench Two'])
  })

  it('skips a bench player projected for zero, and says the bench is empty when nobody is left', () => {
    const [fix] = build([out(0, 'willis')], () => cover(['bench1', 0]))
    expect(fix).toMatchObject({ start: null, benchEmpty: true })
  })

  it('an empty spot has nobody to sit', () => {
    const [fix] = build([{ index: 2, slot: 'RB', out: null }], () => cover(['bench1', 8.4]))
    expect(fix).toMatchObject({ kind: 'empty', slot: 'RB', sit: null, start: { name: 'Bench One' } })
  })

  it('says who moves first when only a two-step swap works', () => {
    const chain = { direct: [], chain: { move: 'Slot Man', toSlot: 'WR', fromSlot: 'FLEX', fill: 'Bench One', fillId: 'bench1', fillPoints: 10, gain: null } } as unknown as CoverOptions
    const [fix] = build([out(0, 'higbee', 'WR')], () => chain)
    expect(fix!.slide).toEqual({ name: 'Slot Man', toSlot: 'WR', fromSlot: 'FLEX' })
    expect(fix!.start?.name).toBe('Bench One')
  })

  it('locks with whoever plays first, the starter who slides over included', () => {
    const chain = { direct: [], chain: { move: 'Malik Willis', moveId: 'willis', toSlot: 'WR', fromSlot: 'FLEX', fill: 'Bench One', fillId: 'bench1', fillPoints: 10, gain: null } } as unknown as CoverOptions
    const [fix] = build([out(0, 'higbee', 'WR')], () => chain)
    // Both the player leaving and the one coming in play late. The one who changes spots plays early.
    expect(fix).toMatchObject({ lockAt: EARLY.toISOString(), sitAt: LATE.toISOString() })
  })

  it('names no swap in a sport whose games it cannot read, and does not blame the bench for it', () => {
    const [fix] = build([out(0, 'willis')], () => { throw new Error('asked for cover it cannot give') }, false)
    expect(fix).toMatchObject({ sit: { name: 'Malik Willis' }, start: null, benchEmpty: false })
  })

  it('puts what locks first on top, then the swap worth most, then a spot with no time', () => {
    const at = (lockAt: string | null, points: number | null) => ({ lockAt, start: points == null ? null : { points } }) as LineupFix
    const list = [at(null, 30), at(LATE.toISOString(), 4), at(EARLY.toISOString(), 2), at(LATE.toISOString(), 9)]
    expect(list.sort(compareFixes).map((f) => [f.lockAt, f.start?.points])).toEqual([
      [EARLY.toISOString(), 2], [LATE.toISOString(), 9], [LATE.toISOString(), 4], [null, 30],
    ])
  })
})

describe('pickWatchGame', () => {
  const now = new Date('2027-01-03T14:00:00Z')
  const games = [
    { away: 'BUF', home: 'MIA', startsAt: EARLY },
    { away: 'DAL', home: 'NYG', startsAt: LATE },
    { away: 'KC', home: 'DEN', startsAt: new Date('2027-01-03T12:00:00Z') },
    { away: 'SEA', home: 'SF', startsAt: new Date('2027-01-20T18:00:00Z') },
  ]
  const start = (leagueId: string, playerId: string, club: string | null) => ({ leagueId, playerId, club })

  it('is the next game with the most of your starters, each player counted once', () => {
    const game = pickWatchGame([
      start('a', 'allen', 'BUF'), start('b', 'allen', 'BUF'), start('b', 'hill', 'MIA'), start('c', 'cook', 'BUF'), start('a', 'lamb', 'DAL'),
    ], games, now)
    expect(game).toEqual({ away: 'BUF', home: 'MIA', startsAt: EARLY.toISOString(), players: 3, leagues: 3 })
  })

  it('skips a game already going and one more than a week away', () => {
    expect(pickWatchGame([start('a', '1', 'KC'), start('a', '2', 'DEN'), start('a', '3', 'SEA'), start('a', '4', 'SF')], games, now)).toBeNull()
  })

  it('one starter is not a game to watch', () => {
    expect(pickWatchGame([start('a', 'allen', 'BUF'), start('a', 'free agent', null)], games, now)).toBeNull()
  })
})
