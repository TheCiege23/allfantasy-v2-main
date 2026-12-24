/**
 * Who may start where, in basketball, baseball and hockey.
 *
 * The lineup screens asked football's table, which knows no other sport's seats, so every hockey and baseball starter
 * was called out of position in his own seat and no swap was ever offered.
 */
import { describe, expect, it } from 'vitest'

import { canStartIn, isOutOfPosition } from '@/lib/core-app/seatEligibility'
import { canFillSlotFromList, knowsSlotForSport } from '@/lib/core-app/sportSlotEligibility'
import { importedSeats, readImportedRosterMetadata } from '@/lib/league-import/importedPlayerMetadata'
import { assignLineupToSlots, expandSlotCountTemplate, orderStartingSlots } from '@/lib/core-app/rosterSlots'

describe('canStartIn / isOutOfPosition', () => {
  it.each([
    ['NHL', 'LW', 'LW'],
    ['NHL', 'Util', 'D'],
    ['NHL', 'G', 'G'],
    ['MLB', 'SS', 'SS'],
    ['MLB', 'SP', 'P'],
    ['MLB', 'Util', '1B'],
    ['MLB', 'OF', 'CF'],
    ['NBA', 'G', 'PG'],
  ])('%s: a player in his own %s seat (%s) is fine', (sport, slot, position) => {
    expect(canStartIn(slot, { position }, sport)).toBe(true)
    expect(isOutOfPosition(slot, { position }, sport)).toBe(false)
  })

  it.each([
    ['NHL', 'G', 'C'],
    ['MLB', 'SS', 'P'],
    ['NBA', 'C', 'PG'],
    ['NFL', 'QB', 'RB'],
  ])('%s: a %s seat holding a %s is out of position', (sport, slot, position) => {
    expect(canStartIn(slot, { position }, sport)).toBe(false)
    expect(isOutOfPosition(slot, { position }, sport)).toBe(true)
  })

  it('goes by the list his own platform keeps for him, over the one position we store', () => {
    const guard = { position: 'PG', eligibleSlots: ['PG', 'SG', 'G', 'Util'] }
    expect(canStartIn('SG', guard, 'NBA')).toBe(true)
    expect(canStartIn('SG', { position: 'PG' }, 'NBA')).toBe(false)
    expect(isOutOfPosition('SF', guard, 'NBA')).toBe(true)
  })

  it('never claims "out of position" without a rule to break', () => {
    expect(isOutOfPosition('Unheard Of', { position: 'PG' }, 'NBA')).toBe(false)
    expect(isOutOfPosition('PG', { position: null }, 'NBA')).toBe(false)
    expect(isOutOfPosition('GK', { position: 'FW' }, 'SOCCER')).toBe(false)
    expect(canStartIn('', { position: 'PG' }, 'NBA')).toBe(false)
  })

  it('leaves football to its own table', () => {
    expect(canStartIn('FLEX', { position: 'TE' }, 'NFL')).toBe(true)
    expect(canStartIn('FLEX', { position: 'QB', eligibleSlots: ['FLEX'] }, 'NFL')).toBe(false)
  })
})

describe('canFillSlotFromList — reading the seats a platform lists for a player', () => {
  it('takes a seat it names', () => {
    expect(canFillSlotFromList('NBA', 'Util', ['PG', 'G', 'Util'])).toBe(true)
    // A seat our own table has never heard of.
    expect(canFillSlotFromList('NBA', 'Wing', ['Wing'])).toBe(true)
  })

  it('fills in a flex from a list of positions only, as Fantrax sends', () => {
    expect(canFillSlotFromList('NBA', 'G', ['PG', 'SG'])).toBe(true)
    expect(canFillSlotFromList('NHL', 'F', ['LW'])).toBe(true)
  })

  it('🛑 does not read a wide seat as a position: "P" beside "SP" is not a reliever', () => {
    expect(canFillSlotFromList('MLB', 'RP', ['SP', 'P'])).toBe(false)
    expect(canFillSlotFromList('NBA', 'SG', ['PG', 'G', 'Util'])).toBe(false)
    // On its own it is all we know about him.
    expect(canFillSlotFromList('MLB', 'RP', ['P'])).toBe(true)
  })

  it('knows which seats have a rule at all', () => {
    expect([['NBA', 'util'], ['MLB', 'CI'], ['NHL', 'PG'], ['SOCCER', 'GK']].map(([s, slot]) => knowsSlotForSport(s, slot!))).toEqual([
      true, true, false, false,
    ])
  })
})

describe('the seats an import stored for a player', () => {
  const blob = { source_provider: 'yahoo', players: ['a'], player_metadata: { a: { name: 'Pat Point', position: 'PG', team: 'BOS', eligiblePositions: ['PG', 'SG'] } } }

  it('are read only for the platform that wrote them', () => {
    expect(importedSeats(readImportedRosterMetadata(blob, 'yahoo').a)).toEqual(['PG', 'SG'])
    expect(readImportedRosterMetadata(blob, 'espn')).toEqual({})
  })

  it('come from either list a platform keeps', () => {
    expect(importedSeats({ name: 'Pat Point', position: 'PG', team: 'BOS', eligibleSlots: ['G'] } as never)).toEqual(['G'])
    expect(importedSeats(undefined)).toEqual([])
  })
})

describe('Yahoo’s slot names', () => {
  /** As an import stores them: a count per slot, bench and injured spots included. */
  const football = { roster_positions: ['QB:1', 'WR:2', 'RB:2', 'TE:1', 'W/R/T:1', 'K:1', 'DEF:1', 'BN:6', 'IR:1', 'IR+:1'] }

  it('reads "W/R/T" as the flex and "Q/W/R/T" as the superflex, and starts nobody in an injured spot', () => {
    expect(expandSlotCountTemplate(football)).toEqual(['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'DEF', 'K'])
    expect(expandSlotCountTemplate({ roster_positions: ['Q/W/R/T:1', 'QB:1'] })).toEqual(['QB', 'SFLEX'])
  })

  it('🛑 seats the flex starter in that row, not on a row of his own under an empty one', () => {
    const slots = expandSlotCountTemplate(football)!
    const starters = ['QB', 'RB', 'RB', 'RB', 'WR', 'WR', 'TE', 'K', 'DEF'].map((pos, i) => ({ id: i, pos }))
    const out = assignLineupToSlots(slots, starters, () => null, (p) => p.pos, 'NFL')
    expect(out.extra).toEqual([])
    expect(out.slots[slots.indexOf('FLEX')]).toMatchObject({ id: 3, pos: 'RB' })
    // The label Yahoo stores beside a player reads the same way.
    const stored = assignLineupToSlots(['RB', 'FLEX'], [{ pos: 'RB', slot: 'W/R/T' }, { pos: 'RB', slot: 'RB' }], (p) => p.slot, (p) => p.pos, 'NFL')
    expect(stored.slots.map((p) => p?.slot)).toEqual(['RB', 'W/R/T'])
  })
})

describe('placing a lineup by a rule that knows the players', () => {
  it('seats a guard at SG when his platform says he may play there', () => {
    const players = [
      { id: 'point', pos: 'PG', list: ['PG', 'G', 'Util'] },
      { id: 'combo', pos: 'PG', list: ['PG', 'SG', 'G', 'Util'] },
    ]
    const place = (byList: boolean) => assignLineupToSlots(['SG', 'PG'], players, () => null, (p) => p.pos, 'NBA',
      byList ? (slot, p) => canStartIn(slot, { position: p.pos, eligibleSlots: p.list }, 'NBA') : undefined)
    expect(place(true).slots.map((p) => p?.id)).toEqual(['combo', 'point'])
    // By position alone, two point guards cannot fill SG and PG, and one is left over.
    expect(place(false).extra.map((p) => p.id)).toEqual(['combo'])
  })

  it('orders seats as the league lists them when it is not football', () => {
    const seats = [{ slotLabel: 'P' }, { slotLabel: 'C' }, { slotLabel: '1B' }]
    expect(orderStartingSlots(seats, ['C', '1B', 'P']).map((s) => s.slotLabel)).toEqual(['C', '1B', 'P'])
  })
})
