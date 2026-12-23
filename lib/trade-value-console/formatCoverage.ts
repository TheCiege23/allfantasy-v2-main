import { getConceptById } from '@/lib/league-rules/conceptCatalog'
import { resolveLeagueConcept } from '@/lib/league/leagueConceptOptions'

/**
 * What the shared grader does NOT count, by format. Distinct from advisory format notes.
 *
 * Keeper, salary cap, devy and C2C left this list on 2026-12-22 (trade engine audit step 3): the grade counts keeper costs,
 * contracts and college players, and says itself when one is not on file. Leaving them here put "not included" beside a
 * grade that included it, and told Chimmy to say so.
 */
const GAPS: Record<string, string> = {
  guillotine: 'A specialized NFL/NBA Guilly grade uses lineup replacement, expected survival weeks, and FAAB purchasing power; other sports still need a format-specific model.',
  survivor: 'Tribe transfers, immunity assets and elimination state are not priced into the grade.',
  survivor_guillotine: 'The expanding lineup and future player-pool releases are not priced; this format prohibits trades.',
  best_ball: 'Best Ball weekly lineup optimization and spike-week distributions are not priced into the grade.',
  big_brother: 'Eviction, immunity and nomination state are not priced into the grade.',
  zombie: 'The player grade uses free-agent replacement. Native NFL item proposals show a separate future-scoring estimate, but infection, revival, loot and payout outcomes are not in a complete grade.',
  pirate: 'Protection and steal exposure are advisory context and are not priced into the grade.',
  tournament: 'Tournament entries do not trade with one another; a seasonal chart is not a tournament acquisition price.',
}

export function tradeFormatCoverage(input: { settings: unknown; leagueType?: string | null }) {
  const concept = String(resolveLeagueConcept(input.settings, input.leagueType) ?? '').toLowerCase()
  const entry = getConceptById(concept)
  const trade = entry?.actions.find(a => a.id === 'trade')
  return {
    gaps: GAPS[concept] ? [GAPS[concept]] : [],
    prohibitedReason: trade?.legalInFormat === false
      ? `${entry!.label}: trades are not permitted by this format. ${trade.note ?? ''}`.trim() : null,
  }
}
