/**
 * Fantasy OS Suite — Phase OS-C1: Manager Operating System Foundation.
 *
 * Session-scoped, exactly like Commissioner OS's own command-center route was
 * (`/api/decision-os/commissioner-command-center`, retired 2026-09-17) — this route never accepts a client-supplied
 * league list; it always resolves the caller's OWN league membership server-side via the same
 * `getDashboardLeagueListForUser` the rest of the dashboard already uses. Unlike
 * that route, this one does NOT filter to `isCommissioner === true` — every league the session user
 * belongs to (commissioner, member, or imported) is in scope, since Manager OS answers "what should
 * I do as a PLAYER in this league," not "what should I do as its commissioner."
 *
 * `draftsApproachingCount` reuses the exact same real `LeagueSettings.draftDateUtc` column and
 * window Commissioner OS's own route counts from — not new intelligence, just counted across a
 * different (broader) league set.
 */
import { type NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getDashboardLeagueListForUser } from '@/lib/dashboard/get-dashboard-league-list'
import { isSportsDataEnabled } from '@/lib/sports-evidence/gates'
import { CertifiedIntelligenceIntegrationService } from '@/lib/sports-evidence/intelligenceIntegration'
import { resolveManagerCommandCenterSnapshot } from '@/lib/decision-os/managerCommandCenter'
import { loadCareerDecisionInput } from '@/lib/core-app/careerDecisionInput'
import { loadGuillotineFormatSignals } from '@/lib/guillotine/guillotineFormatSignals'
import { loadSurvivorFormatSignals } from '@/lib/survivor/survivorFormatSignals'

export const dynamic = 'force-dynamic'

const DRAFT_APPROACHING_WINDOW_DAYS = 14

interface DashboardLeagueRow {
  id?: unknown
  navigationLeagueId?: unknown
}

/**
 * Dashboard-row id → the league id a `/league/[id]` link can open. The snapshot's items carry the
 * ROW id, which for an imported or legacy row is not a navigable league; `navigationLeagueId` is the
 * one Imported Leagues' "Open" already uses. Additive field, so Settings can link each item.
 */
function leagueLinkMap(rows: unknown[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of rows as DashboardLeagueRow[]) {
    if (typeof row.id === 'string' && typeof row.navigationLeagueId === 'string' && row.navigationLeagueId) {
      out[row.id] = row.navigationLeagueId
    }
  }
  return out
}

async function resolveMemberLeagues(userId: string): Promise<{ ids: string[]; rows: unknown[] }> {
  const payload = await getDashboardLeagueListForUser(userId).catch(() => null)
  const leagues = (payload?.leagues ?? []) as DashboardLeagueRow[]
  return { ids: leagues.filter((l) => typeof l.id === 'string').map((l) => l.id as string), rows: leagues }
}

async function countDraftsApproaching(leagueIds: string[], now: Date): Promise<number> {
  if (leagueIds.length === 0) return 0
  try {
    const windowEnd = new Date(now.getTime() + DRAFT_APPROACHING_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    return await prisma.leagueSettings.count({
      where: {
        leagueId: { in: leagueIds },
        draftDateUtc: { gte: now, lte: windowEnd },
      },
    })
  } catch {
    // Honest degradation, matching every other Decision OS composition's own contract — never a 500
    // for a stat that's explicitly optional/best-effort.
    return 0
  }
}

export async function GET(request: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const tournamentId = request.nextUrl.searchParams.get('tournamentId')
  if (tournamentId !== null) {
    const headers = { 'Cache-Control': 'private, no-store' }
    const leagueId = request.nextUrl.searchParams.get('leagueId')
    if (!tournamentId.trim() || tournamentId.length > 200 || (leagueId !== null && (!leagueId.trim() || leagueId.length > 200))) {
      return NextResponse.json({ error: 'Choose a tournament.' }, { status: 400, headers })
    }
    const { loadSeasonAssistantContext } = await import('@/lib/tournament/seasonAssistantContext')
    const context = await loadSeasonAssistantContext(tournamentId.trim(), userId, leagueId?.trim())
    return context
      ? NextResponse.json({ tournament: context }, { headers })
      : NextResponse.json({ error: 'Tournament context not found.' }, { status: 404, headers })
  }

  const now = new Date()
  const { ids: leagueIds, rows: leagueRows } = await resolveMemberLeagues(userId)

  // Live-career plan, phase 4: sync-trouble and title-stake signals plus the Daily Brief's legacy
  // line. Read once here from the same rows; null (never a throw) when the career read fails.
  // Started, not awaited: the snapshot awaits it only after its own per-league reads.
  const career = loadCareerDecisionInput({ userId, leagueRows, now })
  // Survivor leagues: ONE format-signal argument carries every Survivor signal source — the
  // manager's own reward state (a choice to make, a free trade held, a prize won), the governance
  // signals (trade window closing, the viewer's strikes, a swap this week), the finale/Tribal
  // deadlines (votes due, closing speech), open challenges ("locks in 2h, you haven't answered") and
  // the side games (a pool pick due, an auction closing, the shop open, Exile claims closing).
  // Started, not awaited, like career; every source is read in parallel inside the loader and fails
  // closed to [] on its own, so one source failing never hides another and this never throws.
  // Guilly leagues join the same argument: the manager's team at the live chop line, a tied chop waiting on
  // its commissioner, and a chop auction to bid in. Also fails closed to [].
  const formatSignals = Promise.all([
    loadSurvivorFormatSignals({ userId, leagueIds, now }),
    loadGuillotineFormatSignals({ userId, leagueIds, now }),
  ]).then((sources) => sources.flat())

  const [snapshot, draftsApproachingCount] = await Promise.all([
    resolveManagerCommandCenterSnapshot(userId, leagueIds, now, career, formatSignals),
    countDraftsApproaching(leagueIds, now),
  ])

  // Gated, informational certified factual grounding (freshness/game context/evidence availability). It never
  // changes the snapshot, recommendations, or any manager reasoning. Wrapped so it can never fail the route.
  let sportsContext
  if (isSportsDataEnabled('intelligence')) {
    try {
      sportsContext = await new CertifiedIntelligenceIntegrationService().describeManagerSportsContext({ season: String(now.getFullYear()), week: '1' })
    } catch {
      sportsContext = undefined
    }
  }

  return NextResponse.json({
    ...snapshot,
    draftsApproachingCount,
    leagueLinks: leagueLinkMap(leagueRows),
    ...(sportsContext ? { sportsContext } : {}),
  })
}
