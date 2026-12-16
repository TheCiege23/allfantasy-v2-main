// Compact identity evidence from the scheduled Sleeper import. Never infer an
// entry year from the clock, projected class, stat season or zero experience.
export const NFL_CLASS_KEY = 'sleeper:nfl:verified-entry:v1'
export type ClassRow = { id: string; name: string; year: number }

export function classRow(id: string, name: string, player: {
  metadata?: { rookie_year?: unknown } | null
  years_exp?: unknown
  team?: string | null
}): ClassRow | null {
  const value = String(player.metadata?.rookie_year ?? '')
  if (!/^\d{4}$/.test(value) || !/^\d+$/.test(id) || !name.trim()) return null
  if (player.years_exp !== 0 && player.years_exp !== '0') return null
  if (!player.team?.trim() || /^(FA|N\/A|NONE)$/i.test(player.team.trim())) return null
  return { id, name, year: Number(value) }
}

export function nameKey(name: string) {
  return name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(jr|sr|iii|ii|iv)$/, '')
}

export function isClassMember(available: Map<string, string>, id?: string | null, name?: string | null) {
  return !!id && !!name && available.get(id) === nameKey(name)
}

export function heldKeys() {
  const ids = new Set<string>()
  const names = new Set<string>()
  function add(value: unknown): void {
    if (Array.isArray(value)) return value.forEach(add)
    if (typeof value === 'string' || typeof value === 'number') {
      const key = String(value).trim()
      if (key) {
        ids.add(key)
        ids.add(key.replace(/^(sleeper|devy|nfl|cfbd):/i, ''))
        if (key.includes(' ')) names.add(nameKey(key))
      }
    } else if (value && typeof value === 'object') {
      const row = value as Record<string, unknown>
      for (const k of ['id','playerId','player_id','sleeperId','devyPlayerId','promotedProPlayerId','cfbdId']) add(row[k])
      for (const k of ['playerName','name','full_name']) if (typeof row[k] === 'string') names.add(nameKey(row[k]))
    }
  }
  return { ids, names, add }
}
