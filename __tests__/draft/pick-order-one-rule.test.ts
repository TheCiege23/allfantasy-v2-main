/**
 * The one pick-order rule (lib/draft-order/pickOrder.ts, step 4b part 1). Pins snake, linear, 3RR and reversal at any
 * round, and pins that the engine's helper agrees with it pick for pick.
 */
import { describe, expect, it } from 'vitest'
import { isRoundReversed, picksUntilSlot, reversalRoundFrom, slotForOverall, slotForRoundPick } from '@/lib/draft-order/pickOrder'
import { getSlotInRoundForOverall } from '@/lib/live-draft-engine/DraftOrderService'

const dirs = (spec: Parameters<typeof isRoundReversed>[1], rounds = 8) =>
  Array.from({ length: rounds }, (_, i) => (isRoundReversed(i + 1, spec) ? '←' : '→')).join('')

describe('round directions', () => {
  it('linear never reverses; snake reverses even rounds', () => {
    expect(dirs({ snake: false })).toBe('→→→→→→→→')
    expect(dirs({ snake: true })).toBe('→←→←→←→←')
  })
  it('3RR: round 3 repeats round 2, then the snake carries on', () => {
    expect(dirs({ snake: true, reversalRound: 3 })).toBe('→←←→←→←→')
  })
  it('reversal at any round R: round R repeats round R-1', () => {
    expect(dirs({ snake: true, reversalRound: 4 })).toBe('→←→→←→←→')
    expect(dirs({ snake: true, reversalRound: 7 })).toBe('→←→←→←←→')
    expect(dirs({ snake: true, reversalRound: 2 })).toBe('→→←→←→←→')
  })
  it('a reversal on a linear draft, or a nonsense round, changes nothing', () => {
    expect(dirs({ snake: false, reversalRound: 3 })).toBe('→→→→→→→→')
    expect(dirs({ snake: true, reversalRound: 1 })).toBe('→←→←→←→←')
    expect(dirs({ snake: true, reversalRound: 0 })).toBe('→←→←→←→←')
  })
})

describe('slots', () => {
  it('12 teams, 3RR: pick 25 (3.01) is slot 12, pick 37 (4.01) is slot 1', () => {
    expect(slotForOverall(25, 12, { snake: true, reversalRound: 3 })).toBe(12)
    expect(slotForOverall(37, 12, { snake: true, reversalRound: 3 })).toBe(1)
    expect(slotForRoundPick(3, 1, 12, { snake: true, reversalRound: 3 })).toBe(12)
  })
  it('picks until a slot is on the clock, through a reversal', () => {
    // 4 teams, 3RR. Picks 5-8 are round 2 (4,3,2,1), 9-12 round 3 (4,3,2,1). Slot 1 picks at 8, then 12.
    expect(picksUntilSlot(8, 1, 4, { snake: true, reversalRound: 3 })).toBe(0)
    expect(picksUntilSlot(9, 1, 4, { snake: true, reversalRound: 3 })).toBe(3)
    // Plain snake: round 3 runs forward, so slot 1 is up at pick 9 itself.
    expect(picksUntilSlot(9, 1, 4, { snake: true })).toBe(0)
  })
  it('the stored 3RR flag means round 3; an explicit round wins', () => {
    expect(reversalRoundFrom({ thirdRoundReversal: true })).toBe(3)
    expect(reversalRoundFrom({ thirdRoundReversal: false })).toBeNull()
    expect(reversalRoundFrom({ thirdRoundReversal: true, reversalRound: 7 })).toBe(7)
    expect(reversalRoundFrom({ reversalRound: 1 })).toBeNull()
  })
})

describe('the engine agrees with the one rule, pick for pick', () => {
  for (const teams of [4, 10, 12, 14]) {
    for (const thirdRoundReversal of [false, true]) {
      for (const draftType of ['snake', 'linear'] as const) {
        it(`${teams} teams, ${draftType}${thirdRoundReversal ? ' 3RR' : ''}`, () => {
          for (let overall = 1; overall <= teams * 16; overall += 1) {
            expect(getSlotInRoundForOverall({ overall, teamCount: teams, draftType, thirdRoundReversal })).toBe(
              slotForOverall(overall, teams, { snake: draftType === 'snake', reversalRound: thirdRoundReversal ? 3 : null }),
            )
          }
        })
      }
    }
  }
})

describe('Chimmy’s planning follows 3RR (it used to plan as plain snake)', () => {
  it('picks until the next turn, and the plan for the next own pick, through round 3', async () => {
    const { picksUntilNextTurn } = await import('@/lib/draft-helper/draftContextSignals')
    const { planOwnNextPick } = await import('@/lib/shared-services/draft/planForOwnPick')
    // 4 teams, slot 1, now at pick 9 (round 3). Plain snake: slot 1 is up now. 3RR: round 3 runs 4,3,2,1 → pick 12.
    expect(picksUntilNextTurn({ currentOverall: 9, targetSlot: 1, totalTeams: 4, snake: true })).toBe(0)
    expect(picksUntilNextTurn({ currentOverall: 9, targetSlot: 1, totalTeams: 4, snake: true, reversalRound: 3 })).toBe(3)
    const plan = planOwnNextPick({ status: 'in_progress', draftType: 'snake', currentOverall: 9, ownSlot: 1, totalTeams: 4, rounds: 15, reversalRound: 3 })
    expect(plan).toMatchObject({ overall: 12, round: 3, pickInRound: 4 })
  })
})

describe('the draft-room helper that reversed round 4 with 3RR on', () => {
  it('now follows the one rule', async () => {
    const { getSlotInRound } = await import('@/lib/draft-room/DraftBoardRenderer')
    // 4 teams, 3RR: pick 13 is 4.01 and round 4 runs forward (0-based slot 0); pick 9 is 3.01, reversed (slot 3).
    expect(getSlotInRound(13, 4, 'snake', true)).toBe(0)
    expect(getSlotInRound(9, 4, 'snake', true)).toBe(3)
    expect(getSlotInRound(5, 4, 'snake', false)).toBe(3)
  })
})

describe('every order consumer follows the chosen reversal round, not "any reversal = 3RR"', () => {
  // 12 teams, 5RR. Round 4 is where 5RR and 3RR disagree: 5RR keeps it reversed (slot 12 first),
  // 3RR has already flipped it forward (slot 1 first). These consumers used to read the flag only.
  it('the draft runtime order (getDraftOrderEntry)', async () => {
    const { getDraftOrderEntry } = await import('@/lib/draft-runtime/canonicalDraftRuntime')
    const slotOrder = Array.from({ length: 12 }, (_, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName: `T${i + 1}` }))
    const at = (reversalRound: number | null) =>
      getDraftOrderEntry({ overall: 37, teamCount: 12, draftType: 'snake', thirdRoundReversal: true, reversalRound, slotOrder }).slot
    expect(at(5)).toBe(12)
    expect(at(null)).toBe(1)
  })
})
