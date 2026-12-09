import 'server-only'

import { cache, type ReactNode } from 'react'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import AfCoreShell, { type RailLeague } from '@/components/core-app/AfCoreShell'
import { getDashboardLeagueListForUser } from '@/lib/dashboard/get-dashboard-league-list'
import { describeAge } from '@/lib/sports-data/freshnessPolicy'
import { toPlayedLeagues } from '@/lib/core-app/playedLeagues'
import { applyLeagueOrder } from '@/lib/core-app/leaguePreferences'
import { getLeaguePreferences } from '@/lib/core-app/leaguePreferencesStore'
import { selectResyncCandidates } from '@/lib/core-app/resyncableLeagues'
import { getPausedSyncKeys } from '@/lib/core-app/syncPreferences'
import { imageOf, type Dash34LeagueRow } from '@/lib/core-app/dash34'
import './tournament-workspace.css'

export const getTournamentWorkspaceSession = cache(() => getServerSession(authOptions))

type Viewer = { id: string; name?: string | null; image?: string | null }
type WorkspaceLeague = Dash34LeagueRow & {
  platform?: string | null
  sport?: string | null
  lastSyncedAt?: Date | string | null
  isCommissioner?: boolean
}

export async function TournamentWorkspace({ viewer, children }: { viewer: Viewer; children: ReactNode }) {
  const [payload, preferences, paused] = await Promise.all([
    getDashboardLeagueListForUser(viewer.id, { rosterDetail: 'count', requireCoreLeagues: true }).catch(() => null),
    getLeaguePreferences(viewer.id),
    getPausedSyncKeys(viewer.id).catch(() => null),
  ])
  const played = toPlayedLeagues((payload?.leagues ?? []) as WorkspaceLeague[])
    .filter((league): league is WorkspaceLeague & { name: string } => !!league.name?.trim())
  const leagues: RailLeague[] = applyLeagueOrder(played, preferences.order).map(league => ({
    id: league.id,
    name: league.name,
    platform: league.platform ?? 'manual',
    sport: league.sport,
    mark: league.name.charAt(0).toUpperCase(),
    imageUrl: imageOf(league),
    isCommissioner: league.isCommissioner,
  }))
  const latestSync = played.reduce<number | null>((latest, league) => {
    const stamp = league.lastSyncedAt ? new Date(league.lastSyncedAt).getTime() : NaN
    return Number.isFinite(stamp) && (latest === null || stamp > latest) ? stamp : latest
  }, null)
  const age = describeAge('fantasy_league', latestSync === null ? null : new Date(latestSync), new Date())
  return (
    <AfCoreShell
      active="commissioner"
      leagues={leagues}
      hiddenLeagueIds={preferences.hidden}
      syncAge={{ label: age.label, stale: age.stale }}
      syncEligibleCount={payload && paused ? selectResyncCandidates(payload.leagues, paused).length : null}
      commissionerCount={leagues.filter(league => league.isCommissioner).length}
      profile={{ name: viewer.name ?? null, imageUrl: viewer.image ?? null }}
    >
      <div className="af-tourney">{children}</div>
    </AfCoreShell>
  )
}
