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

/** A player parked outside the lineup, on injured reserve or the taxi squad. Never in the score. */
export type ReservePlayer = {
  id: string
  /** Set only when it is a real Sleeper id, so the name can open his card. */
  sleeperId?: string | null
  name: string | null
  position?: string | null
  team?: string | null
  imageUrl?: string | null
  /** The feed's own designation, when it has a current one. */
  status?: string | null
  /** Why, when the feed says ("Knee"). */
  detail?: string | null
}
export type ReserveSide = { ir: ReservePlayer[]; taxi: ReservePlayer[] }
export type MatchupReserves = {
  you: ReserveSide
  opponent: ReserveSide
  /** Spots the league gives each team. Null when its settings do not say. */
  irSlots: number | null
  taxiSlots: number | null
}

/** Both teams' parked players and the spots they fill. Everyone is kept, including a team over its limit. */
export function reserveSlots(settings: unknown, you: ReserveSide, opponent: ReserveSide): MatchupReserves {
  const raw = (settings ?? {}) as Record<string, unknown>
  const nested = (raw.sleeper ?? raw.sleeperLeague ?? raw.league ?? {}) as Record<string, unknown>
  const rules = { ...(nested.settings as Record<string, unknown> | undefined), ...nested, ...raw }
  const roster = rules.roster as Record<string, unknown> | undefined
  const positions = Array.isArray(rules.roster_positions) ? rules.roster_positions : []
  const count = (...values: unknown[]) => {
    const value = values.find(v => v != null && v !== '')
    const n = Number(value)
    return value != null && Number.isInteger(n) && n >= 0 && n <= 50 ? n : null
  }
  const listed = positions.filter(slot => slot === 'IR' || slot === 'IL').length
  return {
    you, opponent,
    irSlots: count(rules.reserve_slots, rules.irSlots, rules.ir_slots, rules.injuredReserveSlots, roster?.irSlots, listed || null),
    taxiSlots: count(rules.taxi_slots, rules.taxiSlots, roster?.taxiSlots),
  }
}

export type SeriesMeeting = { season: number; week: number; you: number; them: number; playoff?: boolean }

export function seriesRecord(meetings: SeriesMeeting[]) {
  meetings.sort((x, y) => y.season - x.season || y.week - x.week)
  return { ...tally(meetings), meetings }
}

function tally(list: readonly SeriesMeeting[]) {
  return {
    wins: list.filter(m => m.you > m.them).length,
    losses: list.filter(m => m.you < m.them).length,
    ties: list.filter(m => m.you === m.them).length,
  }
}

export type SeriesResult = 'W' | 'L' | 'T'
export const seriesResult = (m: Pick<SeriesMeeting, 'you' | 'them'>): SeriesResult => m.you > m.them ? 'W' : m.you < m.them ? 'L' : 'T'

/**
 * What the meetings add up to: each season's own record, the run you are on, and both average scores.
 * PURE, over the meetings the loader already verified. Averages need two games: one game is its score.
 */
export function seriesSummary(meetings: readonly SeriesMeeting[]) {
  const games = [...meetings].sort((x, y) => y.season - x.season || y.week - x.week)
  const seasons = [...new Set(games.map(g => g.season))].map(season => {
    const list = games.filter(g => g.season === season)
    return { season, games: list, ...tally(list) }
  })
  const last = games[0] ? seriesResult(games[0]) : null
  const broken = games.findIndex(g => seriesResult(g) !== last)
  const mean = (side: 'you' | 'them') => games.length > 1 ? games.reduce((sum, g) => sum + g[side], 0) / games.length : null
  return {
    seasons,
    streak: last ? { result: last, count: broken < 0 ? games.length : broken } : null,
    average: games.length > 1 ? { you: mean('you')!, them: mean('them')! } : null,
  }
}
