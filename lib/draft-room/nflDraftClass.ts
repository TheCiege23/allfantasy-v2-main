// Compact identity evidence from the scheduled Sleeper import. Never infer an
// entry year from the clock, projected class, stat season or zero experience.
export const NFL_CLASS_KEY = 'sleeper:nfl:verified-entry:v1'
export type ClassRow = { id: string; name: string; year: number }

export type TestClassRow = ClassRow & {
  team: string
  position: 'QB' | 'RB' | 'WR' | 'TE'
  yearsExp: number
}

// Read fictional data only from the test league's own settings. It never enters
// the global NFL player catalog or the production feed cache.
export function testNflClass(settings: unknown, leagueId: string): TestClassRow[] {
  if (!settings || typeof settings !== 'object') return []
  const { isTestLeague, simulatedNflRookieClass } = settings as Record<string, unknown>
  if (isTestLeague !== true || !Array.isArray(simulatedNflRookieClass)) return []
  const rows = new Map<string, TestClassRow>()
  for (const value of simulatedNflRookieClass.slice(0, 100)) {
    if (!value || typeof value !== 'object') continue
    const { id, name, year, team, position, yearsExp } = value as TestClassRow
    if (typeof id !== 'string' || !id.startsWith(`test-${leagueId}-rookie-`)) continue
    if (typeof name !== 'string' || !name.trim() || name.length > 80) continue
    if (typeof team !== 'string' || !/^[A-Z]{2,3}$/.test(team)) continue
    if (!['QB', 'RB', 'WR', 'TE'].includes(position)) continue
    if (!Number.isInteger(year) || year < 2000 || year > 2100) continue
    if (!Number.isInteger(yearsExp) || yearsExp < 0) continue
    rows.set(id, { id, name, year, team, position, yearsExp })
  }
  return [...rows.values()]
}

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
