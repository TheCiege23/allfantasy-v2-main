/**
 * Owner 2026-11-30: a rookie draft shows rookies ONLY, in every sport.
 * Proof first; where a sport has no experience data, the age rule (MLB 24 and under, NHL 22 and
 * under, soccer 21 and under, college first-year players); anyone still unknown is blocked.
 *
 * Measured on production that day: only NFL and NBA store years of experience. Before this change a
 * rookies-only board KEPT every player the data could not classify (`partial_rookie_data` /
 * `fallback_no_rookie_data`) and the pick check accepted them, so MLB, NHL, soccer and both college
 * sports offered veterans in a rookie draft.
 */
import { describe, expect, it } from 'vitest'

import { applyDraftModePoolFiltersWithState } from '@/lib/draft-room/getResolvedDraftPoolForLeague'
import { buildRookieStatusResolver } from '@/lib/live-draft-engine/serverRookieStatus'

type Entry = Parameters<typeof applyDraftModePoolFiltersWithState>[0][number]
const rookieDraft = { draftModeLabel: 'rookie', playerPool: 'rookies_only' }
const e = (name: string, extra: Partial<Entry> = {}): Entry => ({ name, position: 'X', team: 'T', playerId: name, ...extra }) as Entry
const board = (sport: string, entries: Entry[]) => {
  const r = applyDraftModePoolFiltersWithState(entries.map((x) => ({ ...x, sport })), rookieDraft, [], sport)
  return { names: r.entries.map((x) => x.name).sort(), state: r.rookieFilterState, strict: r.strictRookieBoard }
}

describe('a rookies-only board holds rookies only, in every sport', () => {
  it('NFL: proven rookies stay; veterans and unknowns go', () => {
    expect(board('NFL', [e('rook', { isRookie: true, yearsExp: 0 }), e('vet', { yearsExp: 4 }), e('unknown')]))
      .toEqual({ names: ['rook'], state: 'applied', strict: true })
  })

  it('NBA: a verdict pool no longer keeps the unknowns', () => {
    expect(board('NBA', [
      e('rook', { rookieVerdict: 'rookie' }), e('vet', { rookieVerdict: 'not_rookie' }), e('unknown', { rookieVerdict: 'unknown', age: 21 }),
    ]).names).toEqual(['rook'])
  })

  it.each([
    ['MLB', 24, 25],
    ['NHL', 22, 23],
    ['SOCCER', 21, 22],
  ] as const)('%s: unknown experience falls back to the age rule (%i and under)', (sport, maxAge, tooOld) => {
    expect(board(sport, [
      e('young', { age: maxAge }), e('old', { age: tooOld }), e('no-age'),
      e('proven-vet', { age: 19, rookieVerdict: 'not_rookie' }), e('prospect', { isRookie: true, age: 30 }),
    ]).names).toEqual(['prospect', 'young'])
  })

  it.each(['NCAAF', 'NCAAB'])('%s: first-year players only', (sport) => {
    expect(board(sport, [
      e('fr', { classYear: 'FR' }), e('rs-fr', { classYearLabel: 'Redshirt Freshman' }), e('one', { classYear: '1' }),
      e('so', { classYear: 'SO' }), e('sr', { classYear: 'Senior' }), e('unknown'),
    ]).names).toEqual(['fr', 'one', 'rs-fr'])
  })

  it('a sport with no data at all gives an empty board, never the full pool', () => {
    expect(board('NCAAB', [e('a'), e('b')])).toEqual({ names: [], state: 'applied', strict: true })
  })

  it('CONTROL: an "all players" draft is untouched', () => {
    const r = applyDraftModePoolFiltersWithState([e('vet', { sport: 'MLB', age: 33 })], { playerPool: 'all' }, [], 'MLB')
    expect(r.entries.map((x) => x.name)).toEqual(['vet'])
    expect(r.strictRookieBoard).toBeUndefined()
  })
})

describe('the pick check agrees with the strict board', () => {
  it('on the board is a rookie; absent is not', () => {
    const resolve = buildRookieStatusResolver([{ playerId: 'r1', name: 'Rook One', isRookie: true }], [], { strictRookieBoard: true })
    expect(resolve({ playerId: 'r1', playerName: 'Rook One' })).toBe(true)
    expect(resolve({ playerId: 'vet', playerName: 'Old Vet' })).toBe(false)
  })

  it('an empty strict board refuses everyone, where the old check accepted everyone', () => {
    expect(buildRookieStatusResolver([], [], { strictRookieBoard: true })({ playerId: 'x', playerName: 'Anyone' })).toBe(false)
    expect(buildRookieStatusResolver([], [])({ playerId: 'x', playerName: 'Anyone' })).toBeNull()
  })
})
