import type { PlayoffPosition } from './playoffPosition'
import type { MyLeaguesLeague } from './myLeagues'
import type { PlayoffBracketStatus } from './playoffBracketStatus'

export const bracketFilters = ['clinched', 'competing', 'contention', 'eliminated', 'champion'] as const satisfies readonly PlayoffBracketStatus[]
export type PlayoffFilter = 'all' | 'active' | 'inside' | 'outside' | PlayoffBracketStatus

export function matchesPlayoffFilter(filter: PlayoffFilter, position?: PlayoffPosition | null, bracket?: PlayoffBracketStatus) {
  if (filter === 'all') return true
  if (filter === 'active') return bracket === 'clinched' || bracket === 'competing' || bracket === 'contention'
  return filter === 'inside' || filter === 'outside' ? playoffSide(position) === filter : bracket === filter
}

export function playoffSide(position?: PlayoffPosition | null) {
  if (!position) return null
  return position.rank <= position.spots ? 'inside' : 'outside'
}

// Keep directory counts, results and labels on the same eligibility rule.
export function directoryPosition(league: MyLeaguesLeague, position?: PlayoffPosition | null) {
  if (league.exileOf || league.hub || league.tier === 'predraft' ||
      league.survival?.guillotine || league.survival?.eliminated) return null
  return position ?? null
}

export function playoffCounts(rows: Iterable<{ position?: PlayoffPosition | null; bracket?: PlayoffBracketStatus }>) {
  const counts = { active: 0, inside: 0, outside: 0, clinched: 0, competing: 0, contention: 0, eliminated: 0, champion: 0 }
  for (const { position, bracket } of rows) {
    if (bracket) counts[bracket]++
    if (matchesPlayoffFilter('active', position, bracket)) counts.active++
    const side = playoffSide(position)
    if (side) counts[side]++
  }
  return counts
}
