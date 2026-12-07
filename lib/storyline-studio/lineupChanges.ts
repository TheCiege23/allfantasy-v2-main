import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'

type RoleChange = { playerId: string; started: boolean }
type RoleMap = ReadonlyMap<string, boolean>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function diffRoles(before: RoleMap, after: RoleMap): RoleChange[] {
  return [...after].flatMap(([playerId, started]) => (
    before.has(playerId) && before.get(playerId) !== started ? [{ playerId, started }] : []
  ))
}

function redraftRoles(value: unknown): RoleMap {
  const entries: [string, boolean][] = []
  for (const [playerId, slot] of Object.entries(record(value))) {
    if (typeof slot !== 'string' || !slot.trim()) continue
    const key = slot.trim().toUpperCase().replace(/[- ]/g, '_')
    if (/^(IR|IL|DL|RESERVE|TAXI|DEVY|NA|MINORS)(?:_?\d|_|$)/.test(key)) continue
    entries.push([playerId, !/^(BENCH|BN|BE)(?:_?\d|_|$)/.test(key)])
  }
  return new Map(entries)
}

function nativeRoles(value: unknown): RoleMap {
  const data = record(value)
  const sections = record(data.lineup_sections)
  const starters = Array.isArray(sections.starters) ? sections.starters : data.starters
  if (!Array.isArray(starters)) return new Map()
  const starting = new Set(getRosterPlayerIds(starters).map(String))
  const bench = Array.isArray(sections.bench) ? getRosterPlayerIds(sections.bench) :
    Array.isArray(data.bench) ? getRosterPlayerIds(data.bench) : []
  return new Map([...bench.map((id) => [String(id), false] as const), ...[...starting].map((id) => [id, true] as const)])
}

export function withStorylineRoleChanges<T>(metadata: T, before: unknown, after: unknown, shape: 'redraft' | 'native') {
  const roles = shape === 'redraft' ? redraftRoles : nativeRoles
  const changes = diffRoles(roles(before), roles(after))
  return changes.length ? { ...record(metadata), storylineRoleChanges: changes } : metadata
}

export function readStorylineRoleChanges(metadata: unknown): RoleChange[] {
  const changes = record(metadata).storylineRoleChanges
  if (!Array.isArray(changes)) return []
  return changes.flatMap((change: unknown) => {
    const { playerId, started } = record(change)
    return typeof playerId === 'string' && playerId && typeof started === 'boolean' ? [{ playerId, started }] : []
  })
}
