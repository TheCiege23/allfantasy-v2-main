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

// A seasonal or filtered pool need not contain both generations.
export function harrisonIdCollision(rows: ReadonlyArray<{ name: string; playerId: string | null }>) {
  const junior = new Set<string>()
  const senior = new Set<string>()
  for (const { name, playerId } of rows) {
    const id = playerId?.trim()
    if (!id) continue
    const key = canonicalName(name)
    if (key === 'marvin harrison jr') junior.add(id)
    if (key === 'marvin harrison' || key === 'marvin harrison sr') senior.add(id)
  }
  return [...junior].some(id => senior.has(id))
}
