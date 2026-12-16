import type { LeagueContextRow } from '@/lib/core-app/leagueContext'
import { getLeagueRole, isCommissionerRole } from '@/lib/league/permissions'
import { isDynastyLeague } from '@/lib/league/isDynastyLeague'
import { homeRookieOrder } from '@/lib/rookie-order/homeRookieOrder'
import { LeagueHomeActions } from '@/components/league-home/LeagueHomeActions'

type Props = {
  leagueId: string
  name: string
  userId: string
  home: boolean
  league: LeagueContextRow | null
}

export async function CoreLeagueActions({ leagueId, name, userId, home, league }: Props) {
  // The hub recognizes owners without a roster and delegated commissioners.
  // Reuse the shell's owner read and resolve other roles through the hub's gate.
  const current = league?.id === leagueId ? league : null
  const commissioner = current?.userId === userId ||
    isCommissionerRole(await getLeagueRole(leagueId, userId).catch(() => null))
  return (
    <LeagueHomeActions
      key={leagueId}
      leagueId={leagueId}
      name={name}
      commissioner={commissioner}
      home={home}
      dynasty={isDynastyLeague(current)}
      sleeperBoard={Boolean(current?.isDynasty && current.platform?.toLowerCase() === 'sleeper' && String(current.sport ?? 'NFL').toUpperCase() === 'NFL')}
      order={home ? homeRookieOrder(current?.settings) : null}
    />
  )
}
