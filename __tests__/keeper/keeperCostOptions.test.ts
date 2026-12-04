/**
 * Owner, 2026-12-02: "the options are keep the player for the same round they were drafted in, a round
 * before or a round after. 2 players in the same round should either be 1 player in the round before or
 * the round after depending on the commish pick for option 1. waiver players are the last round and the
 * round before if 2 or more waiver players are kept."
 *
 * Stored on the columns that already existed: keeperCostSystem 'round_based' + keeperRoundPenalty
 * 0 (same) / 1 (earlier) / -1 (later); the tie direction for "same round" in keeperConflictRule.
 */
import { describe, expect, it } from 'vitest'
import {
  keeperCostOption,
  keeperCostOptionPatch,
  keeperCostRound,
  placeTeamKeepers,
  resolveKeeperRules,
  sameRoundRuleForOption,
  stackWaiverKeeperCosts,
  type KeeperCostOption,
} from '@/lib/keeper/keeperRules'
import { keeperBoardDirection, placeKeepersOnBoard } from '@/lib/keeper/keeperBoardPlacement'

const TOTAL = 15
const league = (option: KeeperCostOption, tie?: 'earlier' | 'later') => keeperCostOptionPatch(option, tie)
const rulesFor = (option: KeeperCostOption, tie?: 'earlier' | 'later') => resolveKeeperRules(league(option, tie))
const cost = (option: KeeperCostOption, lastRound: number | null, totalRounds = TOTAL) => {
  const out = keeperCostRound(rulesFor(option), { lastRound, yearsKept: 0, totalRounds })
  if (!out.ok) throw new Error('refused')
  return out.costRound
}
const place = (option: KeeperCostOption, costs: number[], tie?: 'earlier' | 'later', totalRounds = TOTAL) => {
  const out = placeTeamKeepers(rulesFor(option, tie), costs.map((costRound, i) => ({ playerId: `p${i}`, costRound })), { totalRounds })
  expect(out.refused).toEqual([])
  return out.placed.map((p) => p.round)
}

describe('the three keeper cost options', () => {
  it('are stored on the existing columns, and read back', () => {
    expect(league('same')).toEqual({ keeperCostSystem: 'round_based', keeperRoundPenalty: 0, keeperConflictRule: 'lose_round_before' })
    expect(league('earlier')).toEqual({ keeperCostSystem: 'round_based', keeperRoundPenalty: 1, keeperConflictRule: 'lose_round_before' })
    expect(league('later')).toEqual({ keeperCostSystem: 'round_based', keeperRoundPenalty: -1, keeperConflictRule: 'lose_round_after' })
    for (const option of ['same', 'earlier', 'later'] as const) expect(keeperCostOption(league(option))).toBe(option)
    // No value stored at all: the column default, one round earlier.
    expect(keeperCostOption({})).toBe('earlier')
  })

  it('same round: drafted in Round 5 costs Round 5', () => {
    expect(cost('same', 5)).toBe(5)
    expect(cost('same', 1)).toBe(1)
    expect(cost('same', 15)).toBe(15)
  })

  it('one round earlier: Round 5 costs Round 4; Round 1 stays Round 1', () => {
    expect(cost('earlier', 5)).toBe(4)
    expect(cost('earlier', 2)).toBe(1)
    expect(cost('earlier', 1)).toBe(1)
  })

  it('one round later: Round 5 costs Round 6; the last round stays the last round', () => {
    expect(cost('later', 5)).toBe(6)
    expect(cost('later', 14)).toBe(15)
    expect(cost('later', 15)).toBe(15)
    expect(cost('later', 10, 10)).toBe(10)
  })
})

describe('two keepers whose cost lands in the same round', () => {
  it('"one round earlier": one keeps the round, the other moves a round EARLIER', () => {
    expect(rulesFor('earlier').sameRoundRule).toBe('lose_round_before')
    expect(place('earlier', [5, 5])).toEqual([4, 5])
  })

  it('"one round later": the other moves a round LATER', () => {
    expect(rulesFor('later').sameRoundRule).toBe('lose_round_after')
    expect(place('later', [5, 5])).toEqual([5, 6])
  })

  it('"same round": the commissioner chooses the direction; the default is earlier', () => {
    expect(sameRoundRuleForOption('same')).toBe('lose_round_before')
    expect(place('same', [5, 5])).toEqual([4, 5])
    expect(place('same', [5, 5], 'earlier')).toEqual([4, 5])
    expect(place('same', [5, 5], 'later')).toEqual([5, 6])
  })

  it('the option decides the direction even when the other rule is what the league has stored', () => {
    // A league created under the old default (round after) that costs "one round earlier".
    expect(resolveKeeperRules({ keeperRoundPenalty: 1, keeperConflictRule: 'lose_round_after' }).sameRoundRule).toBe('lose_round_before')
    expect(resolveKeeperRules({ keeperRoundPenalty: -1, keeperConflictRule: 'lose_round_before' }).sameRoundRule).toBe('lose_round_after')
    // "Same round" is the one option with a choice, so the stored rule stands.
    expect(resolveKeeperRules({ keeperRoundPenalty: 0, keeperConflictRule: 'lose_round_after' }).sameRoundRule).toBe('lose_round_after')
  })

  it('cascades until every keeper has a round of his own', () => {
    expect(place('earlier', [5, 5, 5])).toEqual([3, 4, 5])
    expect(place('later', [5, 5, 5])).toEqual([5, 6, 7])
    // The round next door is taken too: the walk goes past it.
    expect(place('earlier', [5, 5, 4])).toEqual([3, 4, 5])
    expect(place('later', [5, 5, 6])).toEqual([5, 6, 7])
  })

  it('a direction that runs out of rounds continues the other way', () => {
    // Round 1 has nothing earlier.
    expect(place('earlier', [1, 1])).toEqual([1, 2])
    expect(place('earlier', [1, 1, 2])).toEqual([1, 2, 3])
    // The last round has nothing later.
    expect(place('later', [15, 15])).toEqual([14, 15])
    expect(place('later', [15, 15, 14])).toEqual([13, 14, 15])
  })

  it('a first- and a second-rounder under "one round earlier" both cost Round 1: they take Rounds 1 and 2', () => {
    expect([cost('earlier', 1), cost('earlier', 2)]).toEqual([1, 1])
    expect(place('earlier', [1, 1])).toEqual([1, 2])
  })

  it('the draft board walks the same way as the save', () => {
    expect(keeperBoardDirection(rulesFor('earlier'))).toBe('earlier')
    expect(keeperBoardDirection(rulesFor('later'))).toBe('later')
    expect(keeperBoardDirection(rulesFor('same'))).toBe('earlier')
    expect(keeperBoardDirection(rulesFor('same', 'later'))).toBe('later')
    const shape = { slotOrder: [{ slot: 1, rosterId: 'A', displayName: 'Alpha' }, { slot: 2, rosterId: 'B', displayName: 'Bravo' }], tradedPicks: [], rounds: TOTAL }
    const keeper = (playerName: string, costRound: number) => ({ rosterId: 'A', playerId: playerName, playerName, position: 'RB', team: null, costRound })
    const board = (option: KeeperCostOption) =>
      placeKeepersOnBoard(rulesFor(option), [keeper('One', 5), keeper('Two', 5)], shape).selections.map((s) => s.roundCost)
    expect(board('earlier')).toEqual([4, 5])
    expect(board('later')).toEqual([5, 6])
  })
})

describe('players picked up from waivers or free agency (never drafted)', () => {
  const waiver = (n: number, drafted: number[] = []) =>
    stackWaiverKeeperCosts(
      [
        ...drafted.map((costRound) => ({ costRound, waiver: false })),
        ...Array.from({ length: n }, () => ({ costRound: cost('same', null), waiver: true })),
      ],
      { totalRounds: TOTAL },
    ).filter((k) => k.waiver).map((k) => k.costRound)

  it('one costs the LAST round, under every option', () => {
    for (const option of ['same', 'earlier', 'later'] as const) expect(cost(option, null)).toBe(15)
    expect(cost('earlier', null, 12)).toBe(12)
    expect(waiver(1)).toEqual([15])
  })

  it('two: the last round and the round before', () => {
    expect(waiver(2)).toEqual([15, 14])
  })

  it('three: the last round, the round before, and the round before that', () => {
    expect(waiver(3)).toEqual([15, 14, 13])
  })

  it('a pickup never lands on a round a drafted keeper already costs', () => {
    expect(waiver(2, [14])).toEqual([15, 13])
    expect(waiver(1, [15])).toEqual([14])
  })

  it('end to end: a drafted keeper and two pickups each get their own pick', () => {
    const priced = stackWaiverKeeperCosts(
      [
        { playerId: 'drafted', costRound: cost('earlier', 5), waiver: false },
        { playerId: 'w1', costRound: cost('earlier', null), waiver: true },
        { playerId: 'w2', costRound: cost('earlier', null), waiver: true },
      ],
      { totalRounds: TOTAL },
    )
    const out = placeTeamKeepers(rulesFor('earlier'), priced, { totalRounds: TOTAL })
    expect(out.refused).toEqual([])
    expect(Object.fromEntries(out.placed.map((p) => [p.playerId, p.round]))).toEqual({ drafted: 4, w1: 15, w2: 14 })
  })
})

describe('a league that stored something else keeps working as it did', () => {
  it('is not one of the three options', () => {
    expect(keeperCostOption({ keeperCostSystem: 'inflation', keeperRoundPenalty: 1 })).toBeNull()
    expect(keeperCostOption({ keeperCostSystem: 'round_based', keeperRoundPenalty: 3 })).toBeNull()
    expect(keeperCostOption({ keeperCostSystem: 'free' })).toBeNull()
    expect(keeperCostOption({ keeperCostSystem: 'auction_value' })).toBeNull()
  })

  it('a bigger round shift still prices and still uses its stored same-round rule', () => {
    const rules = resolveKeeperRules({ keeperCostSystem: 'round_based', keeperRoundPenalty: 3, keeperConflictRule: 'lose_round_after' })
    expect(keeperCostRound(rules, { lastRound: 8, yearsKept: 0, totalRounds: TOTAL })).toMatchObject({ ok: true, costRound: 5 })
    expect(rules.sameRoundRule).toBe('lose_round_after')
  })

  // Owner's rule (2026-12-02): a tie always moves one keeper, so an old refusing rule reads as the option's direction.
  it('a stored refusing rule now moves the second keeper the way the cost option says', () => {
    const expected: Record<number, { rule: string; rounds: number[] }> = {
      1: { rule: 'lose_round_before', rounds: [4, 5] }, // one round earlier
      0: { rule: 'lose_round_before', rounds: [4, 5] }, // same round: the default direction, earlier
      [-1]: { rule: 'lose_round_after', rounds: [5, 6] }, // one round later
    }
    for (const keeperRoundPenalty of [1, 0, -1]) {
      for (const keeperConflictRule of ['player_chooses', 'reject_both']) {
        const rules = resolveKeeperRules({ keeperRoundPenalty, keeperConflictRule })
        expect(rules.sameRoundRule).toBe(expected[keeperRoundPenalty].rule)
        const out = placeTeamKeepers(rules, [{ playerId: 'a', costRound: 5 }, { playerId: 'b', costRound: 5 }], { totalRounds: TOTAL })
        expect(out.refused).toEqual([])
        expect(out.placed.map((p) => p.round).sort((x, y) => x - y)).toEqual(expected[keeperRoundPenalty].rounds)
      }
    }
  })
})
