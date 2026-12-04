import { describe, expect, it } from 'vitest'
import { InMemorySignalStore } from '@/lib/shared-services/knowledge-graph/SignalStore'
import { InMemorySnapshotStore, MAX_VERSIONS_PER_KEY } from '@/lib/shared-services/knowledge-graph/SnapshotStore'
import type { ManagerBehaviorProfile, Signal } from '@/lib/shared-services/knowledge-graph/types'

function makeSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: overrides.id ?? Math.random().toString(),
    signalType: 'trade_accepted',
    leagueId: 'league-1',
    managerKey: 'user-1',
    occurredAt: new Date(),
    payload: {},
    sourceAttribution: { source: 'af_native', emittedFrom: 'test', recordedAt: new Date() },
    ...overrides,
  }
}

describe('InMemorySignalStore', () => {
  it('appends and retrieves signals by manager', async () => {
    const store = new InMemorySignalStore()
    await store.append(makeSignal({ managerKey: 'user-1' }))
    await store.append(makeSignal({ managerKey: 'user-2' }))

    const forUser1 = await store.findByManager('user-1')
    expect(forUser1).toHaveLength(1)
    expect(forUser1[0].managerKey).toBe('user-1')
  })

  it('filters by signal type when requested', async () => {
    const store = new InMemorySignalStore()
    await store.append(makeSignal({ managerKey: 'user-1', signalType: 'trade_accepted' }))
    await store.append(makeSignal({ managerKey: 'user-1', signalType: 'trade_rejected' }))

    const accepted = await store.findByManager('user-1', ['trade_accepted'])
    expect(accepted).toHaveLength(1)
    expect(accepted[0].signalType).toBe('trade_accepted')
  })

  it('computes distinct league count across all signals, not per-manager', async () => {
    const store = new InMemorySignalStore()
    await store.append(makeSignal({ leagueId: 'league-1', managerKey: 'user-1' }))
    await store.append(makeSignal({ leagueId: 'league-1', managerKey: 'user-2' }))
    await store.append(makeSignal({ leagueId: 'league-2', managerKey: 'user-1' }))

    expect(await store.distinctLeagueCount()).toBe(2)
  })

  it('never leaks a provider-specific concept — only af_native signals exist for this phase', async () => {
    const store = new InMemorySignalStore()
    await store.append(makeSignal())
    const [signal] = await store.findByManager('user-1')
    expect(signal.sourceAttribution.source).toBe('af_native')
  })
})

describe('InMemorySnapshotStore — versioning', () => {
  function makeProfile(asOf: Date, computedAt: Date): ManagerBehaviorProfile {
    return {
      asOf,
      computedAt,
      value: {
        tradeCount: 1,
        tradeAcceptedCount: 1,
        tradeRejectedCount: 0,
        tradeCancelledCount: 0,
        tradeVetoedCount: 0,
        tradeAcceptRate: 1,
        waiverClaimCount: 0,
        waiverWonCount: 0,
        waiverLostCount: 0,
        waiverWinRate: null,
      },
      confidenceEnvelope: {
        confidence: 0.5,
        freshness: { computedAt, isStale: false },
        evidence: [],
        sampleSize: 1,
        sourceAttribution: [],
        risk: 0.5,
        uncertainty: null,
      },
    }
  }

  it('never overwrites — appending a second version keeps the first retrievable by construction (two distinct entries)', async () => {
    const store = new InMemorySnapshotStore()
    const v1 = makeProfile(new Date('2026-01-01'), new Date('2026-01-01'))
    const v2 = makeProfile(new Date('2026-02-01'), new Date('2026-02-01'))

    await store.appendManagerBehaviorProfile('user-1', v1)
    await store.appendManagerBehaviorProfile('user-1', v2)

    const latest = await store.latestManagerBehaviorProfile('user-1')
    expect(latest?.computedAt).toEqual(v2.computedAt)
  })

  it('returns null when no version exists yet', async () => {
    const store = new InMemorySnapshotStore()
    expect(await store.latestManagerBehaviorProfile('nobody')).toBeNull()
  })

  it('latest() always returns the most recently computed version regardless of append order', async () => {
    const store = new InMemorySnapshotStore()
    const older = makeProfile(new Date('2026-01-01'), new Date('2026-01-01'))
    const newer = makeProfile(new Date('2026-03-01'), new Date('2026-03-01'))

    await store.appendManagerBehaviorProfile('user-1', newer)
    await store.appendManagerBehaviorProfile('user-1', older)

    const latest = await store.latestManagerBehaviorProfile('user-1')
    expect(latest?.computedAt).toEqual(newer.computedAt)
  })

  /*
   * This store is a process-lifetime singleton that QueryService appends to on
   * every read, from request paths. Unbounded, it grew forever in production.
   */
  it('keeps at most MAX_VERSIONS_PER_KEY versions per key, however many are appended', async () => {
    const store = new InMemorySnapshotStore()
    for (let i = 0; i < 1000; i++) {
      await store.appendManagerBehaviorProfile('user-1', makeProfile(new Date(i * 1000), new Date(i * 1000)))
    }
    expect(store.__stats().managerVersions).toBe(MAX_VERSIONS_PER_KEY)
    const latest = await store.latestManagerBehaviorProfile('user-1')
    expect(latest?.computedAt).toEqual(new Date(999 * 1000))
  })

  it('never evicts the true latest when the newest version was appended first', async () => {
    const store = new InMemorySnapshotStore()
    const newest = makeProfile(new Date('2030-01-01'), new Date('2030-01-01'))
    await store.appendManagerBehaviorProfile('user-1', newest)
    for (let i = 0; i < 50; i++) {
      await store.appendManagerBehaviorProfile('user-1', makeProfile(new Date(i * 1000), new Date(i * 1000)))
    }
    const latest = await store.latestManagerBehaviorProfile('user-1')
    expect(latest?.computedAt).toEqual(newest.computedAt)
  })

  it('caps the number of keys, dropping the least recently written first', async () => {
    const store = new InMemorySnapshotStore(3)
    const at = new Date('2026-01-01')
    for (const key of ['a', 'b', 'c']) await store.appendManagerBehaviorProfile(key, makeProfile(at, at))
    await store.appendManagerBehaviorProfile('a', makeProfile(at, at)) // refresh 'a'
    await store.appendManagerBehaviorProfile('d', makeProfile(at, at)) // evicts 'b'

    expect(store.__stats().managerKeys).toBe(3)
    expect(await store.latestManagerBehaviorProfile('b')).toBeNull()
    expect(await store.latestManagerBehaviorProfile('a')).not.toBeNull()
    expect(await store.latestManagerBehaviorProfile('d')).not.toBeNull()
  })
})
