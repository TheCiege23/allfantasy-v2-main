import { canonicalName, canonicalPosition } from './player-canonical-identity'

type PoolIdentity = { name: string; sleeperId: string | null }

// A filtered pool need not include either player. Check in both directions so
// reassigning a pinned ID to someone else still fails even when the name is absent.
export function checkPoolPin(rows: PoolIdentity[], name: string, id: string) {
  const names = rows.filter(r => canonicalName(r.name) === canonicalName(name))
  const ids = rows.filter(r => r.sleeperId === id)
  if (!names.length && !ids.length) return 'absent'
  return names.length === 1 && ids.length === 1 && names[0] === ids[0] ? 'match' : 'conflict'
}

/**
 * A current player and a retired one who differ only by "Jr." must not be merged. The retired one is not in
 * a current-season pool (0 of 28 leagues on 2026-12-25), so his absence is normal and is not reported.
 * The current one missing still is: he may have been merged into the other name.
 */
export function checkNamesakePair(rows: Array<{ name: string; playerId: string | null }>, current: string, retired: string) {
  const idsOf = (name: string) => rows.filter(r => canonicalName(r.name) === canonicalName(name))
  const currentRows = idsOf(current)
  if (!currentRows.length) return 'current_missing'
  const ids = new Set(currentRows.map(r => r.playerId).filter(Boolean))
  return idsOf(retired).some(r => r.playerId && ids.has(r.playerId)) ? 'shared_id' : 'ok'
}

// Missing specialist lines stay visible. These positions require a verified weekly
// stat line and league weights instead of an offensive ADP estimate.
const unmodeled = new Set(['FB', 'DB', 'DL', 'LB', 'CB', 'S', 'DE', 'DT'])
export function projectionGaps(rows: Array<{ position: string; fantasyPointsPerGame: number | null }>) {
  const missing = rows.filter(row => row.fantasyPointsPerGame == null)
  const unsupported = missing.filter(row => unmodeled.has(canonicalPosition(row.position)))
  return { total: missing.length, unsupported: unsupported.length, unexpected: missing.length - unsupported.length }
}

/** Every matching target is blocked if more than one row would claim the same ID. */
export function duplicateSleeperTargets(ids: string[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
  }
  return duplicates
}

// Never let input order resolve a many-to-one or one-to-many identity match.
export function uniqueSleeperLinks(pairs: Array<[string, string]>) {
  const byKey = new Map<string, string>()
  const byId = new Map<string, string>()
  const conflicts = new Set<string>()
  for (const [key, id] of pairs) {
    const previous = byId.get(id)
    if (previous != null && previous !== key) {
      conflicts.add(previous)
      conflicts.add(key)
    }
    if (byKey.has(key) && byKey.get(key) !== id) conflicts.add(key)
    byKey.set(key, id)
    byId.set(id, key)
  }
  for (const key of conflicts) byKey.delete(key)
  return { links: byKey, conflicts }
}
