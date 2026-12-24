import { readSleeperHistoryHealth } from '@/lib/league-import/sleeper/historyHealth'
import { NextResponse } from 'next/server'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
import { prisma } from '@/lib/prisma'
import { keepBestPerRealLeague } from '@/lib/core-app/realLeague'
import { IMPORT_PROVIDER_UI_OPTIONS } from '@/lib/league-import/provider-ui-config'
import { acceptedCoOwnerRosterId, coOwnerTableMissing } from '@/lib/team-coowners/access'
import { canCreateSurvivorInRelease, isReservedSurvivorLeague } from '@/lib/survivor/reservedRelease'

import { deriveSyncFreshness } from '@/lib/shared-services/league-hub/syncFreshness'
import { collectResyncCandidates } from '@/lib/core-app/resyncableLeagues'
import { getPausedSyncKeys } from '@/lib/core-app/syncPreferences'
import { pastedYahooLeague } from '@/lib/league-import/yahoo/pastedYahooLeague'

export const dynamic = 'force-dynamic'

/** Local membership only. Never use a provider search result as evidence of an import. */
export async function GET(request: Request) {
  const auth = await requireAgeConfirmedUser()
  if (!auth.ok) return auth.response
  const { userId } = auth
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    // As in memberLeaguePlatformIdsFor, verify accepted invites against current roster ownership.
    const invites = await prisma.teamCoOwner.findMany({
      where: { userId, acceptedAt: { not: null } },
      select: { leagueId: true },
    }).catch((error: unknown) => {
      if (coOwnerTableMissing(error)) return []
      throw error
    })
    const shared = await Promise.all(invites.map(async ({ leagueId }) =>
      await acceptedCoOwnerRosterId(leagueId, userId) ? leagueId : null,
    ))
    // Match the shell's sync permissions by native league ID. Never offer the
    // fallback that creates a league from a platform ID or a historical snapshot.
    const manage = request?.url && new URL(request.url).searchParams.get('manage') === '1'
    const summary = request?.url && new URL(request.url).searchParams.get('summary') === '1'
    const [candidates, paused, rows] = await Promise.all([
      manage ? collectResyncCandidates(userId).catch(() => null) : null,
      manage || summary ? getPausedSyncKeys(userId).catch(() => null) : null,
      prisma.league.findMany({
        where: {
          platform: { in: IMPORT_PROVIDER_UI_OPTIONS.map((p) => p.provider) },
          OR: [
            { userId },
            { teams: { some: { claimedByUserId: userId } } },
            { redraftMembers: { some: { userId } } },
            { rosters: { some: { OR: [{ managerUserId: userId }, { platformUserId: userId }] } } },
            { id: { in: shared.filter((id): id is string => !!id) } },
          ],
        },
        select: {
          id: true, userId: true, platform: true, platformLeagueId: true,
          name: true, season: true, sport: true, settings: true, syncStatus: true, lastSyncedAt: true,
        },
        orderBy: [{ season: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      }),
    ])
    const keys = new Map(candidates?.map(c => [c.row.navigationLeagueId, c.key] as const))
    const showReserved = canCreateSurvivorInRelease(userId)
    const visible = rows.filter((r) => r.platformLeagueId && (showReserved || !isReservedSurvivorLeague(r.settings)))
    const ids = visible.flatMap((r) => r.platform === 'fantrax' && r.platformLeagueId ? [r.platformLeagueId] : [])
    const snapshots = ids.length ? await prisma.fantraxLeague.findMany({
      where: { id: { in: ids } }, select: { id: true, sourceLeagueId: true },
    }) : []
    const sources = new Map(snapshots.map((s) => [s.id, s.sourceLeagueId]))
    const leagues = keepBestPerRealLeague(
      visible.map((r) => ({
        id: r.id, mine: r.userId === userId, name: r.name, sport: r.sport,
        platform: r.platform, season: r.season,
        ...(manage && r.userId === userId && r.platform === 'sleeper' && r.sport?.toLowerCase() === 'nfl'
          ? { canRepairHistory: true, historyHealth: readSleeperHistoryHealth(r.settings) } : {}),
        syncKey: keys.get(r.id) ?? null,
        pasted: pastedYahooLeague(r) !== null,
        paused: paused?.has(`${r.platform}:${r.platformLeagueId}`) ?? false,
        freshness: deriveSyncFreshness({
          provider: r.platform ?? '', syncStatus: r.syncStatus, lastSyncedAt: r.lastSyncedAt,
        }),
        sourceId: r.platform === 'fantrax' ? sources.get(r.platformLeagueId!) ?? null : r.platformLeagueId,
      })),
      (r) => ({ leagueId: r.id, platform: r.platform, season: r.season, platformLeagueId: r.sourceId }),
      (next, held) => next.mine && !held.mine,
    )
    return NextResponse.json({ leagues: leagues.map(({ mine: _mine, ...league }) => league),
      ...(summary ? { pausedKnown: paused !== null } : {}),
      syncAvailable: candidates !== null && paused !== null, }, { headers })
  } catch {
    return NextResponse.json({ error: 'Import history unavailable' }, { status: 503, headers })
  }
}
