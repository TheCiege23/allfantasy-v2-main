/**
 * Reversal at any round reaches the engine (step 4b part 2, owner 2026-11-29). The session's `reversalRound` decides
 * who is on the clock, the upcoming owners, and every slot — and an unset round still means plain 3RR from the flag.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { resolveCurrentOnTheClock } from '@/lib/live-draft-engine/CurrentOnTheClockResolver'
import { getUpcomingPickOwners } from '@/lib/live-draft-engine/DraftOrderService'
import { normalizeReversalRound } from '@/lib/draft-defaults/DraftRoomConfigResolver'

const slotOrder = [1, 2, 3, 4].map((slot) => ({ slot, rosterId: `r${slot}`, displayName: `Team ${slot}` }))
const onClock = (picksCount: number, reversalRound: number | null, thirdRoundReversal = reversalRound != null) =>
  resolveCurrentOnTheClock({ totalPicks: 40, picksCount, teamCount: 4, draftType: 'snake', thirdRoundReversal, reversalRound, slotOrder })

describe('who is on the clock', () => {
  it('4RR: round 4 repeats round 3 (forward), so pick 13 is slot 1 and pick 16 is slot 4', () => {
    expect(onClock(12, 4)?.slot).toBe(1)
    expect(onClock(15, 4)?.slot).toBe(4)
    // and round 5 reverses: pick 17 is slot 4
    expect(onClock(16, 4)?.slot).toBe(4)
  })
  it('the same picks under plain 3RR differ — the setting is really used', () => {
    expect(onClock(12, 3)?.slot).toBe(1) // 3RR round 4 runs forward too
    expect(onClock(8, 3)?.slot).toBe(4) // 3RR round 3 reversed: pick 9 is slot 4
    expect(onClock(8, 4)?.slot).toBe(1) // 4RR round 3 is a normal forward round: pick 9 is slot 1
  })
  it('no round set + the 3RR flag = 3RR; neither = plain snake', () => {
    expect(onClock(8, null, true)?.slot).toBe(4)
    expect(onClock(8, null, false)?.slot).toBe(1)
  })
})

describe('upcoming owners follow the round', () => {
  it('7RR: rounds 6 and 7 both run backward', () => {
    // 4 teams: round 6 = picks 21-24 (reversed), round 7 = 25-28 (reversed again under 7RR)
    const next = getUpcomingPickOwners(21, 8, 4, 'snake', true, slotOrder, 40, 7).map((o) => o.slot)
    expect(next).toEqual([4, 3, 2, 1, 4, 3, 2, 1])
  })
})

describe('the stored setting', () => {
  it('only a round of 2 or more is a reversal round', () => {
    expect(normalizeReversalRound(7)).toBe(7)
    expect(normalizeReversalRound('4')).toBe(4)
    expect(normalizeReversalRound(1)).toBeNull()
    expect(normalizeReversalRound(2.5)).toBeNull()
    expect(normalizeReversalRound(null)).toBeNull()
  })
})

const h = vi.hoisted(() => ({ status: 'pre_draft', updates: [] as unknown[] }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftSession: {
      findFirst: vi.fn(async () => ({ id: 's1', status: h.status })),
      update: vi.fn(async (args: unknown) => { h.updates.push(args); return {} }),
    },
  },
}))

describe('the reversal round is set before the draft only', () => {
  beforeEach(() => { h.updates = []; h.status = 'pre_draft' })
  it('before the draft it is saved', async () => {
    const { updateDraftSessionFlags } = await import('@/lib/draft-defaults/DraftVariantSettingsHub')
    expect(await updateDraftSessionFlags('L1', { reversalRound: 5, thirdRoundReversal: true })).toEqual({ ok: true })
    expect(JSON.stringify(h.updates)).toContain('"reversalRound":5')
  })
  it('once the draft has started it is refused and nothing is written', async () => {
    h.status = 'in_progress'
    const { updateDraftSessionFlags } = await import('@/lib/draft-defaults/DraftVariantSettingsHub')
    const out = await updateDraftSessionFlags('L1', { reversalRound: 5 })
    expect(out).toMatchObject({ ok: false, code: 'THIRD_ROUND_REVERSAL_LOCKED' })
    expect(h.updates).toEqual([])
  })
})
