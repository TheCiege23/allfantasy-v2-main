/**
 * A chop's FAAB payout that fails is queued and made on a later run — once, and never for a chop since undone.
 * Before, the engine caught the failure (so the chop stood) and nothing ever made the payout.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Faab = { id: string; faabRemaining: number | null; waiverPriority: number | null }
const state = vi.hoisted(() => ({
  rosters: new Map<string, { id: string; faabRemaining: number | null; waiverPriority: number | null }>(),
  events: [] as Array<{ id: string; leagueId: string; eventType: string; metadata: any; createdAt: Date }>,
  chopped: [] as Array<{ rosterId: string; choppedInPeriod: number }>,
  failTx: 0,
}))
let n = 0
const db: any = vi.hoisted(() => ({}))
const matchKey = (where: any, e: any) =>
  e.leagueId === where.leagueId && e.eventType === where.eventType && (!where.metadata || e.metadata?.key === where.metadata.equals)
Object.assign(db, {
  guillotineEventLog: {
    findFirst: vi.fn(async ({ where }: any) => state.events.find((e) => matchKey(where, e)) ?? null),
    findMany: vi.fn(async ({ where }: any) => state.events.filter((e) => matchKey(where, e))),
    create: vi.fn(async ({ data }: any) => {
      const row = { id: `e${++n}`, createdAt: new Date(), ...data }
      state.events.push(row)
      return row
    }),
    delete: vi.fn(async ({ where }: any) => {
      state.events = state.events.filter((e) => e.id !== where.id)
    }),
  },
  guillotineRosterState: {
    findMany: vi.fn(async ({ where }: any) => state.chopped.filter((c) => where.rosterId.in.includes(c.rosterId))),
  },
  roster: {
    findMany: vi.fn(async ({ where }: any) => where.id.in.flatMap((id: string) => (state.rosters.has(id) ? [{ ...state.rosters.get(id)! }] : []))),
    updateMany: vi.fn(async ({ where, data }: any) => {
      const r = state.rosters.get(where.id)
      if (!r || r.faabRemaining !== where.faabRemaining) return { count: 0 }
      r.faabRemaining = data.faabRemaining
      return { count: 1 }
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const r = state.rosters.get(where.id)!
      r.faabRemaining = (r.faabRemaining ?? 0) + data.faabRemaining.increment
      return r
    }),
  },
  $queryRaw: vi.fn(async () => []),
  $transaction: vi.fn(async (fn: any) => {
    if (state.failTx > 0) {
      state.failTx--
      throw new Error('db down')
    }
    return fn(db)
  }),
})
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: vi.fn(async () => undefined) }))

import { markFaabPayoutPending, redistributeChoppedFaab, retryPendingFaabPayouts } from '@/lib/guillotine/faabOnChopApply'

const seed = (list: Faab[]) => {
  state.rosters.clear()
  for (const r of list) state.rosters.set(r.id, { ...r })
}
const PENDING = { key: 'gs1:3', weekOrPeriod: 3, choppedRosterIds: ['x'], survivorRosterIds: ['a', 'b'], policy: 'split' as const, percent: 100, weekPoints: { a: 10, b: 20 } }

beforeEach(() => {
  vi.clearAllMocks()
  state.events = []
  state.failTx = 0
  state.chopped = [{ rosterId: 'x', choppedInPeriod: 3 }]
  seed([
    { id: 'x', faabRemaining: 40, waiverPriority: 1 },
    { id: 'a', faabRemaining: 10, waiverPriority: 2 },
    { id: 'b', faabRemaining: 10, waiverPriority: 3 },
  ])
})

describe('a failed chop FAAB payout', () => {
  it('🛑 is made on the next run, and only once', async () => {
    state.failTx = 1
    await expect(redistributeChoppedFaab({ ...PENDING, record: { leagueId: 'L', key: PENDING.key, weekOrPeriod: 3 } })).rejects.toThrow('db down')
    await markFaabPayoutPending('L', PENDING)
    await markFaabPayoutPending('L', PENDING) // queued once per key
    expect(state.events.filter((e) => e.eventType === 'faab_split_pending')).toHaveLength(1)
    expect(state.rosters.get('x')!.faabRemaining).toBe(40)

    expect(await retryPendingFaabPayouts('L')).toBe(1)
    expect(state.rosters.get('x')!.faabRemaining).toBe(0)
    expect(state.rosters.get('a')!.faabRemaining! + state.rosters.get('b')!.faabRemaining!).toBe(60)
    expect(state.events.filter((e) => e.eventType === 'faab_split_pending')).toHaveLength(0)
    expect(state.events.filter((e) => e.eventType === 'faab_split')).toHaveLength(1)

    // A second run has nothing left to do.
    expect(await retryPendingFaabPayouts('L')).toBe(0)
    expect(state.rosters.get('a')!.faabRemaining! + state.rosters.get('b')!.faabRemaining!).toBe(60)
  })

  it('stays queued while it keeps failing', async () => {
    await markFaabPayoutPending('L', PENDING)
    state.failTx = 1
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await retryPendingFaabPayouts('L')).toBe(0)
    expect(state.events.filter((e) => e.eventType === 'faab_split_pending')).toHaveLength(1)
  })

  it('a chop undone meanwhile is dropped unpaid', async () => {
    await markFaabPayoutPending('L', PENDING)
    state.chopped = []
    expect(await retryPendingFaabPayouts('L')).toBe(1)
    expect(state.rosters.get('x')!.faabRemaining).toBe(40)
    expect(state.events).toHaveLength(0)
  })
})
