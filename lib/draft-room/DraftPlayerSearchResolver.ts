/**
 * DraftPlayerSearchResolver — filter players by search query and position for draft room.
 */

import { canonicalName } from './player-canonical-identity'

export type DraftPlayer = {
  name: string
  position: string
  team?: string | null
  adp?: number
}

type SearchRow = Pick<DraftPlayer, 'name' | 'team' | 'position'>

// Normalize lazily on the first miss. Weak keys let discarded leagues and
// old pool versions be collected, and a rename invalidates the cached text.
const normalized = new WeakMap<SearchRow, { name: string; value: string }>()
function normalizedName(row: SearchRow): string {
  const cached = normalized.get(row)
  if (cached && cached.name === row.name) return cached.value
  const value = canonicalName(row.name)
  normalized.set(row, { name: row.name, value })
  return value
}

/**
 * Filter players by search query.
 *
 * Phase 3 — canonical-aware match. The legacy implementation did
 * `p.name.toLowerCase().includes(q)` which means searching "AJ Brown"
 * (no dots) failed against pool name "A.J. Brown" — confusing for users
 * who type the way Sleeper shows the name. We now match against BOTH the
 * raw lowercase name AND the canonicalized form (apostrophes/dots stripped,
 * single-letter pairs collapsed) so "AJ Brown", "A.J. Brown", "Ja'Marr Chase",
 * and "JaMarr Chase" all hit the same player.
 *
 * Suffixes are preserved so "Marvin Harrison Jr." searches the son and
 * "Marvin Harrison" without the suffix matches BOTH father and son (intentional —
 * the user can disambiguate by clicking).
 */
export function filterBySearch<T extends SearchRow>(
  players: T[],
  searchQuery: string
): T[] {
  const q = searchQuery.trim().toLowerCase()
  if (!q) return players
  const canonQ = canonicalName(searchQuery)
  return players.filter((p) => {
    const lowerName = p.name.toLowerCase()
    if (lowerName.includes(q)) return true
    if (p.team && p.team.toLowerCase().includes(q)) return true
    if (p.position.toLowerCase().includes(q)) return true
    if (canonQ && normalizedName(p).includes(canonQ)) return true
    return false
  })
}

/** Offensive positions (NFL). */
const OFFENSE_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K'])
/**
 * Who each defender button takes. The feeds list some defenders by group ("DL", "DB") and some by position, so a button that
 * took only the positions hid the rest of its own group.
 */
export const DEFENDER_GROUPS: Readonly<Record<string, ReadonlySet<string>>> = {
  DL: new Set(['DL', 'DE', 'DT', 'NT', 'EDGE']),
  LB: new Set(['LB', 'ILB', 'OLB', 'MLB']),
  DB: new Set(['DB', 'CB', 'S', 'SS', 'FS', 'SAF']),
}
/** IDP FLEX: any IDP position. */
const IDP_FLEX_POSITIONS = new Set(Object.values(DEFENDER_GROUPS).flatMap((group) => [...group]))
/** Defense alias group — Sleeper / pool data emits 'DEF' for team defenses,
 * but the standard NFL roster slot uses 'DST', and some legacy/external feeds
 * use 'D/ST'. Treat all three as equivalent for the position pill so clicking
 * either DEF or DST returns the same defense rows. (The eligible-position
 * helper in lib/draft-room/draft-pool-eligible-positions.ts already collapses
 * these aliases on the eligibility side.) */
const DEFENSE_POSITIONS = new Set(['DEF', 'DST', 'D/ST'])

/**
 * Filter players by position. Use 'All' for no filter; 'FLEX' for RB/WR/TE.
 * IDP: Offense (QB,RB,WR,TE,K), DL (DE,DT), LB, DB (CB,S), DE, DT, CB, S, IDP_FLEX (any IDP).
 */
export function filterByPosition<T extends SearchRow>(
  players: T[],
  positionFilter: string
): T[] {
  if (!positionFilter || positionFilter === 'All') return players
  if (positionFilter === 'GK') {
    return players.filter((p) => ['GK', 'GKP'].includes((p.position ?? '').toUpperCase()))
  }
  if (positionFilter === 'FLEX') {
    return players.filter((p) => ['RB', 'WR', 'TE'].includes(p.position))
  }
  if (positionFilter === 'Offense') {
    return players.filter((p) => OFFENSE_POSITIONS.has(p.position?.toUpperCase() ?? ''))
  }
  const defenders = DEFENDER_GROUPS[positionFilter]
  if (defenders) return players.filter((p) => defenders.has(p.position?.toUpperCase() ?? ''))
  if (positionFilter === 'IDP_FLEX') {
    return players.filter((p) => IDP_FLEX_POSITIONS.has(p.position?.toUpperCase() ?? ''))
  }
  if (positionFilter === 'IDP FLEX') {
    return players.filter((p) => IDP_FLEX_POSITIONS.has(p.position?.toUpperCase() ?? ''))
  }
  // Defense alias group: clicking 'DEF' or 'DST' (or 'D/ST') all match the
  // same defense rows. Without this, NFL leagues with a 'DST' starter slot
  // produced an empty pool because the resolver emits 'DEF' for team defenses.
  if (DEFENSE_POSITIONS.has(positionFilter.toUpperCase())) {
    return players.filter((p) => DEFENSE_POSITIONS.has((p.position ?? '').toUpperCase()))
  }
  return players.filter((p) => p.position === positionFilter)
}

/**
 * Exclude drafted players.
 */
export function excludeDrafted<T extends SearchRow>(
  players: T[],
  draftedNames: Set<string>
): T[] {
  return players.filter((p) => !draftedNames.has(p.name))
}

/**
 * Apply search + position + drafted filters.
 */
export function applyDraftFilters<T extends SearchRow>(
  players: T[],
  options: {
    searchQuery: string
    positionFilter: string
    draftedNames: Set<string>
    showDrafted?: boolean
  }
): T[] {
  let result = players
  if (!options.showDrafted) {
    result = excludeDrafted(result, options.draftedNames)
  }
  result = filterByPosition(result, options.positionFilter)
  result = filterBySearch(result, options.searchQuery)
  return result
}
