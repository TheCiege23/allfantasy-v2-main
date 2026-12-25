/**
 * A commissioner's promotion writes two history records, `promotion` and `force_promote`. History is read by time, and
 * times are kept to the millisecond: stamped separately, the two could tie and read back in either order.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { create, tx } = vi.hoisted(() => {
  const create = vi.fn()
  return {
    create,
    tx: { $queryRaw: vi.fn(), devyRights: { updateMany: vi.fn() }, devyLifecycleEvent: { create } },
  }
})

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
    devyRights: {
      findUnique: vi.fn(async () => ({ id: 'right-1', leagueId: 'league-1', rosterId: 'roster-1', devyPlayerId: 'devy-1', state: 'PROMOTION_ELIGIBLE' })),
    },
  },
}))

import { executePromotion, forcePromote } from '@/lib/devy/promotion/DevyPromotionService'

type Written = { eventType: string; createdAt?: Date }
const written = () => create.mock.calls.map(([arg]) => (arg as { data: Written }).data)

describe('the history of a commissioner promotion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tx.devyRights.updateMany.mockResolvedValue({ count: 1 })
    // Both records are written before the clock moves, as on a fast database.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-07-01T12:00:00.000Z') })
  })
  afterEach(() => vi.useRealTimers())

  it('dates the commissioner’s record after the promotion, even inside one millisecond', async () => {
    expect(await forcePromote({ leagueId: 'league-1', rightsId: 'right-1', promotedProPlayerId: 'pro-1' })).toEqual({ ok: true })
    const [promotion, forced] = written()
    expect([promotion?.eventType, forced?.eventType]).toEqual(['promotion', 'force_promote'])
    expect(promotion?.createdAt).toEqual(new Date('2027-07-01T12:00:00.000Z'))
    expect(forced?.createdAt?.getTime()).toBeGreaterThan(promotion!.createdAt!.getTime())
  })

  it('writes one record for a manager’s own promotion', async () => {
    expect(await executePromotion({ rightsId: 'right-1', promotedProPlayerId: 'pro-1' })).toEqual({ ok: true })
    expect(written().map((e) => e.eventType)).toEqual(['promotion'])
  })
})
