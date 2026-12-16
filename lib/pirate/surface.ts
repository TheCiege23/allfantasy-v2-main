import { readConfirmedLeagueConcept } from '@/lib/league/leagueConceptOptions'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isPirateLeague } from '@/lib/pirate/rules'
import { isPirateLeague as isConnectedPirate } from '@/lib/trade-intel/pirateSteal'

export function hasPirateSurface(league: { name?: string | null; platform?: string | null; leagueType?: string | null; leagueVariant?: string | null; settings?: unknown }) {
  if (isPirateLeague(league)) return true
  if (isNativePlatform(league.platform)) return false
  // Older imports stored Redraft as the base format even when the league explicitly uses Pirate rules.
  const labeledPirateRedraft = readConfirmedLeagueConcept(league.settings) === 'redraft' && /\bpirate\s+league\b/i.test(league.name ?? '')
  return isConnectedPirate(league) || labeledPirateRedraft
}

/** A connected Pirate league has no live deck, so its home offers the sample one. A hosted league has the Pirate Deck tab. */
export function offersPirateDeckPreview(league: Parameters<typeof hasPirateSurface>[0]): boolean {
  return !isNativePlatform(league.platform) && hasPirateSurface(league)
}
