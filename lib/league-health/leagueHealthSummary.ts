import 'server-only'

import type { UserLeague } from '@/app/dashboard/types'
import { prisma } from '@/lib/prisma'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { getCommissionerHubHealthForUser } from '@/lib/commissioner-hub/commissionerHubHealth'
import { getLeagueManagerHealth } from '@/lib/commissioner-hub/managerHealth'
import { resolveHubHealthScore } from '@/lib/core-app/commissioner/healthScore'
import { checklistFormat, nativeSeasonPhase } from '@/lib/commissioner/weeklyChecklistService'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { guillotineHealthAlerts, loadGuillotineHealthSignals } from '@/lib/guillotine/guillotineHealthSignals'
import { readOrphanTeamCounts } from '@/lib/commissioner-workspace/rosterReads'
import { managersToCheck, type CommishHealthSource, type CommishHealthSummary } from '@/lib/league-media/redraftDeck'

/**
 * THE league-health read (2026-12-02): one function behind every place a commissioner sees a league's health —
 * the Settings hub's meter, the Decide tab's redraft panel (both via /api/commissioner/leagues/:id/health-summary)
 * and the League Intelligence page. Before this, the Intelligence page built its own snapshot and withheld the
 * score whenever `lastSyncedAt` was empty, which is EVERY AllFantasy league, so the same league was scored on the
 * hub and blank there.
 *
 *   score     getCommissionerHubHealthForUser → resolveHubHealthScore (withheld, with its reason, when the
 *             snapshot is low-confidence or not from the database: an imported league whose sync is stale)
 *   managers  getLeagueManagerHealth → managersToCheck, minus empty seats and the viewer's own team
 *
 * Format rules, so the meter means the same thing in every format:
 *   - BEST BALL (and a best-ball Guillotine): the optimizer sets lineups, so no empty-starter flags.
 *   - GUILLOTINE: chopped teams are out of the league, not inactive; the reads already leave them out and the
 *     meter says so (`format`).
 *   - NOT IN SEASON (an AllFantasy league before its first draft or between seasons, dynasty's long offseason
 *     above all): no lineups, no moves expected, so the activity reading is meaningless and every manager would
 *     read as inactive. The score is withheld with that reason, quiet managers are not flagged, and what to get
 *     ready is shown instead: teams still without a manager (`openTeams`).
 */
export async function buildLeagueHealthSummary(leagueId: string, viewerUserId: string): Promise<CommishHealthSummary | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true, name: true, platform: true, settings: true, sport: true, season: true, status: true, lastSyncedAt: true,
      leagueType: true, leagueVariant: true, isDynasty: true, bestBallMode: true, guillotineMode: true,
    },
  })
  if (!league) return null

  const native = resolveWriteAuthority(league) === 'NATIVE'
  const source: CommishHealthSource = native
    ? { kind: 'native' }
    : { kind: 'imported', platform: String(league.platform ?? ''), syncedAt: league.lastSyncedAt ? league.lastSyncedAt.toISOString() : null }
  const format = native ? checklistFormat(league) : null
  const lineupsSetThemselves = native && lineupSetsItself(league)
  // Imported leagues carry no season table of ours; their phase is the host's, and the snapshot's sync rule covers them.
  const phase = native ? await nativeSeasonPhase(leagueId).catch(() => 'in_season' as const) : 'in_season'

  if (phase === 'not_in_season') {
    const open = await readOrphanTeamCounts(leagueId)
    return {
      source,
      format,
      phase,
      openTeams: open.orphanCount,
      score: { available: false, reason: 'The league is between seasons, so there is no activity to score. The score comes back in week 1.' },
      managers: [],
      managersRead: false,
    }
  }

  // A Guilly league's own problems (2026-12-02): a stuck chop, unpaid FAAB, chopped teams still holding players.
  const guillotine = native && (league.leagueType === 'guillotine' || league.guillotineMode === true)
  const [snapshots, managerHealth, teams, guillotineSignals] = await Promise.all([
    getCommissionerHubHealthForUser(viewerUserId, [
      {
        id: league.id,
        name: league.name,
        isCommissioner: true,
        platform: league.platform,
        sport: league.sport,
        season: league.season,
        status: league.status,
        lastSyncedAt: league.lastSyncedAt,
      } as unknown as UserLeague,
    ]).catch(() => []),
    getLeagueManagerHealth(leagueId).catch(() => null),
    prisma.leagueTeam
      .findMany({ where: { leagueId }, select: { teamName: true, ownerName: true, claimedByUserId: true } })
      .catch(() => [] as Array<{ teamName: string | null; ownerName: string | null; claimedByUserId: string | null }>),
    guillotine ? loadGuillotineHealthSignals(leagueId) : Promise.resolve(null),
  ])
  const alerts = guillotineSignals ? guillotineHealthAlerts(leagueId, guillotineSignals) : []

  const snapshot = snapshots.find((s) => s.leagueId === leagueId) ?? null
  const resolved = resolveHubHealthScore({ snapshot, unread: false, activityStale: false, staleDays: 0 })

  // An unclaimed team is an empty seat, not a quiet manager; the viewer is never told to message themselves.
  const excludeNames = teams
    .filter((t) => !t.claimedByUserId || t.claimedByUserId === viewerUserId)
    .flatMap((t) => [t.teamName ?? '', t.ownerName ?? ''])

  return {
    source,
    format,
    phase,
    score:
      resolved.available && snapshot
        ? {
            available: true,
            score: resolved.data.score,
            status: resolved.data.status,
            summary: resolved.data.summary,
            confidencePct: resolved.data.confidencePct,
            activeManagers: snapshot.participation?.activeManagers ?? null,
            totalManagers: snapshot.participation?.totalManagers ?? null,
            sub: {
              activity: snapshot.engagementScore,
              participation: snapshot.participation?.score ?? null,
              fairness: snapshot.fairnessScore,
              sustainability: snapshot.sustainabilityScore,
            },
            // Nothing stores past scores yet; the panel draws no trend line without at least two.
            history: [],
          }
        : { available: false, reason: resolved.available ? 'Not enough data to score this league yet.' : resolved.reason },
    managers: managerHealth ? managersToCheck(managerHealth.rows, excludeNames, new Date(), { lineupsSetThemselves }) : [],
    managersRead: Boolean(managerHealth && managerHealth.rows.length > 0),
    ...(alerts.length ? { alerts } : {}),
  }
}
