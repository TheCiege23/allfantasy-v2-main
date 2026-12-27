/**
 * A pick has one name (2026-12-27). An offer stores a pick as round + draft slot; the board and the clock name it by its
 * place in the round. Offers printed the slot, so in every reversed round an offer and the board called one pick by two
 * names: in a 10-team snake draft the offer said 4.07 for the pick the board called 4.04.
 */
import { describe, expect, it } from 'vitest'
import { pickName, reversalRoundFrom, slotForOverall } from '@/lib/draft-order/pickOrder'
import { formatPickLabel } from '@/lib/live-draft-engine/DraftOrderService'
import { draftPickLabel, draftPositionFact } from '@/lib/live-draft-engine/draftPickTradeCanonicalReview'

const DRAFTS = [
  ['snake', { draftType: 'snake' }],
  ['snake with third-round reversal', { draftType: 'snake', thirdRoundReversal: true }],
  ['snake reversed at round 7', { draftType: 'snake', reversalRound: 7 }],
  ['linear', { draftType: 'linear' }],
  ['auction', { draftType: 'auction' }],
] as const

describe('an offer names a pick as the board does', () => {
  it('the reported pick: slot 7 in round 4 of a 10-team snake draft is 4.04', () => {
    expect(pickName({ round: 4, slot: 7 }, { teamCount: 10, draftType: 'snake' })).toBe('4.04')
    // Round 3 runs forward, so its slot and its place are the same.
    expect(pickName({ round: 3, slot: 7 }, { teamCount: 10, draftType: 'snake' })).toBe('3.07')
  })

  it.each(DRAFTS)('every pick of a %s draft, at 2 to 32 teams', (_name, draft) => {
    for (const teamCount of [2, 9, 10, 12, 32]) {
      const spec = { snake: draft.draftType === 'snake', reversalRound: reversalRoundFrom(draft) }
      for (let overall = 1; overall <= teamCount * 9; overall += 1) {
        const pick = { round: Math.ceil(overall / teamCount), slot: slotForOverall(overall, teamCount, spec) }
        expect(pickName(pick, { teamCount, ...draft })).toBe(formatPickLabel(overall, teamCount))
      }
    }
  })

  it('a draft whose type was never stored is a snake, as the draft engine reads it', () => {
    expect(pickName({ round: 2, slot: 1 }, { teamCount: 12, draftType: null })).toBe('2.12')
  })

  it('the offer review and its position line use the same name', () => {
    const session = { teamCount: 10, draftType: 'snake', thirdRoundReversal: false } as Parameters<typeof draftPickLabel>[0]
    expect(draftPickLabel(session, { round: 4, slot: 7 })).toBe('4.04')
    expect(draftPositionFact(session, { give: { round: 4, slot: 7 }, get: { round: 3, slot: 7 } } as Parameters<typeof draftPositionFact>[1]))
      .toBe('You send 4.04 (#34) and get 3.07 (#27) — up 7 picks.')
  })
})
