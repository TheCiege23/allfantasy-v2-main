/**
 * Versioned aggregate storage — every computed ManagerBehaviorProfile /
 * PlayerExposure is appended as a new version, never overwritten in place
 * (Knowledge Graph spec Part 7). Same in-memory-for-now caveat as SignalStore.ts.
 *
 * 🛑 BOUNDED ON PURPOSE. This store lives in the process for its whole lifetime
 * (`defaultSnapshotStore` is a module singleton), and `QueryService` appends a
 * fresh version on EVERY `getManagerBehaviorProfile` / `getPlayerExposure` call
 * — from request paths (commissioner OS context, draft shadow). Unbounded, it
 * grew without limit on the production web and worker services, where memory
 * climbed until the container was killed. Nothing reads anything but the latest
 * version, so we keep the newest `MAX_VERSIONS_PER_KEY` per key (by
 * `computedAt`, so an out-of-order append can never evict the true latest) and
 * at most `MAX_KEYS` keys, dropping the least recently written key first.
 */

import type { ManagerKey, ManagerBehaviorProfile, PlayerExposure } from './types'

export interface SnapshotStore {
  appendManagerBehaviorProfile(managerKey: ManagerKey, profile: ManagerBehaviorProfile): Promise<void>
  /** Most recent version by `computedAt`, or null if none exist yet. */
  latestManagerBehaviorProfile(managerKey: ManagerKey): Promise<ManagerBehaviorProfile | null>

  appendPlayerExposure(managerKey: ManagerKey, exposure: PlayerExposure): Promise<void>
  latestPlayerExposure(managerKey: ManagerKey, playerId: string): Promise<PlayerExposure | null>
}

export const MAX_VERSIONS_PER_KEY = 5
export const MAX_KEYS = 5_000

type Versioned = { computedAt: Date }

function appendBounded<T extends Versioned>(map: Map<string, T[]>, key: string, item: T, maxKeys: number): void {
  const list = map.get(key) ?? []
  list.push(item)
  if (list.length > MAX_VERSIONS_PER_KEY) {
    list.sort((a, b) => b.computedAt.getTime() - a.computedAt.getTime())
    list.length = MAX_VERSIONS_PER_KEY
  }
  // Delete-then-set moves the key to the end of insertion order, so the first
  // key in the map is always the least recently written one.
  map.delete(key)
  map.set(key, list)
  while (map.size > maxKeys) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

function latestOf<T extends Versioned>(list: T[] | undefined): T | null {
  if (!list || list.length === 0) return null
  return list.reduce((latest, current) => (current.computedAt > latest.computedAt ? current : latest))
}

export class InMemorySnapshotStore implements SnapshotStore {
  private managerProfiles = new Map<ManagerKey, ManagerBehaviorProfile[]>()
  private playerExposures = new Map<string, PlayerExposure[]>()

  constructor(private readonly maxKeys: number = MAX_KEYS) {}

  private static exposureKey(managerKey: ManagerKey, playerId: string): string {
    return `${managerKey}::${playerId}`
  }

  async appendManagerBehaviorProfile(managerKey: ManagerKey, profile: ManagerBehaviorProfile): Promise<void> {
    appendBounded(this.managerProfiles, managerKey, profile, this.maxKeys)
  }

  async latestManagerBehaviorProfile(managerKey: ManagerKey): Promise<ManagerBehaviorProfile | null> {
    return latestOf(this.managerProfiles.get(managerKey))
  }

  async appendPlayerExposure(managerKey: ManagerKey, exposure: PlayerExposure): Promise<void> {
    const key = InMemorySnapshotStore.exposureKey(managerKey, exposure.value.playerId)
    appendBounded(this.playerExposures, key, exposure, this.maxKeys)
  }

  async latestPlayerExposure(managerKey: ManagerKey, playerId: string): Promise<PlayerExposure | null> {
    return latestOf(this.playerExposures.get(InMemorySnapshotStore.exposureKey(managerKey, playerId)))
  }

  /** Test-only: how much is held, so the bound can be asserted. */
  __stats(): { managerKeys: number; managerVersions: number; exposureKeys: number; exposureVersions: number } {
    let managerVersions = 0
    for (const list of this.managerProfiles.values()) managerVersions += list.length
    let exposureVersions = 0
    for (const list of this.playerExposures.values()) exposureVersions += list.length
    return {
      managerKeys: this.managerProfiles.size,
      managerVersions,
      exposureKeys: this.playerExposures.size,
      exposureVersions,
    }
  }

  /** Test-only escape hatch. */
  __reset(): void {
    this.managerProfiles.clear()
    this.playerExposures.clear()
  }
}

export const defaultSnapshotStore: SnapshotStore = new InMemorySnapshotStore()
