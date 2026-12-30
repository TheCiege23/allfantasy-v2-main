import { loadConnectLeagueFacts } from '@/lib/core-app/connectLeagueReads'
import { HomeStart } from './HomeStart'

/** The home for someone with no league. When its small reads fail it still asks for the league, the one thing it is for. */
export async function HomeStartCard({ userId }: { userId: string }) {
  const facts = await loadConnectLeagueFacts(userId, 0)
  return <HomeStart sleeperLinked={facts?.sleeperLinked} verified={facts?.verified ?? true} />
}
