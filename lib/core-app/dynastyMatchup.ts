export function seasonPair(records: unknown, you: string, them: string) {
  if (!Array.isArray(records) || !you || !them || you === them) return null
  const roster = (owner: string) => {
    const matches = records.filter(row => row?.ownerId === owner)
    return matches.length === 1 ? String(matches[0].rosterId ?? '') : ''
  }
  const a = roster(you)
  const b = roster(them)
  return a && b && a !== b ? { a, b } : null
}

export function reserveSlots(settings: unknown, you: string[], opponent: string[]) {
  const raw = (settings ?? {}) as Record<string, unknown>
  const nested = (raw.sleeper ?? raw.sleeperLeague ?? raw.league ?? {}) as Record<string, unknown>
  const rules = { ...(nested.settings as Record<string, unknown> | undefined), ...nested, ...raw }
  const roster = rules.roster as Record<string, unknown> | undefined
  const positions = Array.isArray(rules.roster_positions) ? rules.roster_positions : []
  const count = Number(rules.reserve_slots ?? rules.irSlots ?? rules.ir_slots ?? rules.injuredReserveSlots ??
    roster?.irSlots ?? positions.filter(slot => slot === 'IR' || slot === 'IL').length)
  return { you, opponent, capacity: Math.max(you.length, opponent.length, Number.isInteger(count) && count <= 50 ? count : 0) }
}

export function seriesRecord(meetings: Array<{ season: number; week: number; you: number; them: number }>) {
  meetings.sort((x, y) => y.season - x.season || y.week - x.week)
  return {
    wins: meetings.filter(m => m.you > m.them).length,
    losses: meetings.filter(m => m.you < m.them).length,
    ties: meetings.filter(m => m.you === m.them).length,
    meetings,
  }
}
