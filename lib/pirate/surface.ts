import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isPirateLeague } from '@/lib/pirate/rules'
import { isPirateLeague as isConnectedPirate } from '@/lib/trade-intel/pirateSteal'

export function hasPirateSurface(league: { name?: string | null; platform?: string | null; leagueType?: string | null; leagueVariant?: string | null; settings?: unknown }) {
  return isPirateLeague(league) || (!isNativePlatform(league.platform) && isConnectedPirate(league))
}
