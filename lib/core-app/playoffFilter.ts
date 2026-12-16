import type { PlayoffPosition } from './playoffPosition'
import type { MyLeaguesLeague } from './myLeagues'

export type PlayoffFilter = 'all' | 'inside' | 'outside'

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

export function playoffCounts(positions: Iterable<PlayoffPosition | null | undefined>) {
  const counts = { inside: 0, outside: 0 }
  for (const position of positions) {
    const side = playoffSide(position)
    if (side) counts[side]++
  }
  return counts
}
