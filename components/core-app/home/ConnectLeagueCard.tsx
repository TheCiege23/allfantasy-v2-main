import { loadConnectLeagueFacts } from '@/lib/core-app/connectLeagueReads'
import { ConnectLeagueCardView } from './ConnectLeagueCardView'

/**
 * The first thing on the /core home for anyone whose team we do not know yet — see
 * lib/core-app/connectLeague.ts for who that is and why. Renders nothing for everyone else, and
 * nothing when its reads fail.
 */
export async function ConnectLeagueCard({ userId, leagueCount }: { userId: string; leagueCount: number }) {
  const facts = await loadConnectLeagueFacts(userId, leagueCount)
  return facts ? <ConnectLeagueCardView facts={facts} /> : null
}
