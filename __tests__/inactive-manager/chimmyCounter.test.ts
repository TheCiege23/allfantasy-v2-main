/** Chimmy's own limits on a counter. The planner, the letters and the league rules have their own tests. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { offer } = vi.hoisted(() => ({ offer: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/league-trade-engine/offerChanges', () => ({ planOfferChanges: offer }))

import { COUNTER_PLAN_MS, chimmyCounterReason, isCloseOffer, planChimmyCounter } from '@/lib/inactive-manager/chimmyCounter'

const args = { leagueId: 'L', actorUserId: 'commish', rosterId: 'c', otherRosterId: 'o', season: 2026, items: [], margin: 0.08 }
const idea = (added: string | null, removed: string | null) => ({ added, removed, move: 'ask_player' as const })

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.useRealTimers())

describe('an offer close enough to answer with a counter', () => {
  it('is short by no more than about a third, on what Chimmy wants rather than on an even deal', () => {
    expect(isCloseOffer({ give: 1000, get: 950 }, 0.08)).toBe(true)
    // Even is still short for a manager who wants 8% more.
    expect(isCloseOffer({ give: 1000, get: 1000 }, 0.08)).toBe(true)
    expect(isCloseOffer({ give: 1000, get: 1000 }, 0)).toBe(false)
    expect(isCloseOffer({ give: 1000, get: 1200 }, 0.08)).toBe(false)
    expect(isCloseOffer({ give: 1000, get: 700 }, 0.08)).toBe(false)
    expect(isCloseOffer({ give: 0, get: 0 }, 0.08)).toBe(false)
  })
})

describe('the line the other manager reads', () => {
  it('says the one change in plain words', () => {
    expect(chimmyCounterReason(idea('Jaylin Lane', null))).toBe('Chimmy would do this deal with Jaylin Lane added.')
    expect(chimmyCounterReason(idea('2027 round 2 pick (from Kings)', null))).toBe('Chimmy would do this deal with the 2027 round 2 pick (from Kings) added.')
    expect(chimmyCounterReason(idea('$12 FAAB', null))).toBe('Chimmy would do this deal with $12 FAAB added.')
    expect(chimmyCounterReason(idea(null, 'Throw In'))).toBe('Chimmy would do this deal if it keeps Throw In.')
    expect(chimmyCounterReason(idea('Better', 'Worse'))).toBe('Chimmy would do this deal with Better instead of Worse.')
  })
})

describe('planning one', () => {
  it('is null when nothing was planned, and never sends after its time is up', async () => {
    offer.mockResolvedValueOnce(null)
    expect(await planChimmyCounter({ ...args, accepts: async () => true })).toBeNull()

    vi.useFakeTimers()
    let finish: (value: unknown) => void = () => {}
    offer.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const waiting = planChimmyCounter({ ...args, accepts: async () => true })
    await vi.advanceTimersByTimeAsync(COUNTER_PLAN_MS + 1)
    expect(await waiting).toBeNull()
    finish({ changes: [{ idea: idea('Late', null), items: [] }] })
  })
})
