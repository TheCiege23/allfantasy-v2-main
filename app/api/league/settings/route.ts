import { readCommissionerStanding } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { assertLeagueMember } from '@/lib/league/league-access'
import { commissionerLeagueFieldsFromRow } from '@/lib/league/commissioner-league-patch'
import { clientLeagueSettings } from '@/lib/league/clientLeagueSettings'
import { getLeagueRole } from '@/lib/league/permissions'
import { executeLeagueSettingsPatch } from '@/lib/league/execute-league-settings-patch'
import { getLeagueScoringConfig } from '@/lib/scoring-defaults/LeagueScoringConfigResolver'
import { hasAfCommissionerPlan } from '@/lib/entitlements/afCommissionerPlan'
import { bestBallLineupSetsItself } from '@/lib/bestball/bestBallLeagueState'
import { readPickTradeEnabled } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { isPirateLeague } from '@/lib/pirate/rules'
import { getPickedLeagueSkin } from '@/lib/league/leagueCustomSkinStore'

export const dynamic = 'force-dynamic'

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status })
}

function totalRosterSlotsForLeague(rosterSize: number | null): number {
  if (rosterSize != null && rosterSize > 0) return rosterSize
  return 15
}

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return jsonError('Unauthorized', 401)

  const leagueId = req.nextUrl.searchParams?.get('leagueId')?.trim()
  if (!leagueId) return jsonError('leagueId required', 400)

  const gate = await assertLeagueMember(leagueId, userId)
  if (!gate.ok) return jsonError(gate.status === 404 ? 'League not found' : 'Forbidden', gate.status)

  const [league, userRole, commissionerEntitlement, scoringConfig, standing, waiverRow] = await Promise.all([
    prisma.league.findFirst({
      where: { id: leagueId },
      include: {
        teams: { orderBy: { externalId: 'asc' } },
        leagueSettings: true,
      },
    }),
    getLeagueRole(leagueId, userId),
    // The one shared AF Commissioner check (lib/entitlements/afCommissionerPlan.ts).
    hasAfCommissionerPlan(session?.user ?? { id: userId }).then((hasAccess) => ({ hasAccess })),
    getLeagueScoringConfig(leagueId),
    // The areas this viewer may change (lib/league/commissionerAccess.ts) — every area for the head commissioner,
    // the granted ones for a co-commissioner, none for anyone else.
    readCommissionerStanding(leagueId, userId),
    prisma.leagueWaiverSettings.findUnique({ where: { leagueId }, select: { waiverEngineConfig: true } }).catch(() => null),
  ])

  if (!league) return jsonError('League not found', 404)

  const ls = league.leagueSettings
  const totalRosterSlots = totalRosterSlotsForLeague(league.rosterSize)
  const tz = league.timezone ?? ls?.timezone ?? 'America/New_York'
  const canEdit = userRole === 'commissioner' || userRole === 'co_commissioner'
  const comm = commissionerLeagueFieldsFromRow(league)
  const rawLeagueSettings = league.settings as Record<string, unknown> | null | undefined
  const viewerHasTeam = league.teams.some((t) => t.claimedByUserId === userId)
  const survivorFairPlayLimited =
    rawLeagueSettings?.survivor_commissioner_fair_play_limited_visibility === true ||
    rawLeagueSettings?.survivor_commissioner_role === 'player_commissioner' ||
    String(rawLeagueSettings?.survivor_commissioner_role ?? '').toLowerCase() === 'player_commissioner'
  const sportConfig =
    rawLeagueSettings?.sportConfig && typeof rawLeagueSettings.sportConfig === 'object'
      ? rawLeagueSettings.sportConfig
      : {}

  return NextResponse.json({
    userRole,
    commissionerScopes: standing.scopes,
    /** League creator (`League.userId`) — used for remove-from-AF and head-only tools. */
    leagueOwnerUserId: league.userId,
    viewerHasTeam,
    survivorFairPlayLimited,
    // The entitlement alone: OR-ing the profile flag kept a lapsed plan's access (livePlanFlags.ts).
    hasAfCommissionerSub: Boolean(commissionerEntitlement.hasAccess),
    canEdit,
    /** The league skin, from the commissioner's copy when this is another importer's. No query for an AllFantasy league. */
    pickedLeagueSkin: await getPickedLeagueSkin(league),
    /** Raw `League.settings` JSON for commissioner merges (description, schedule prefs, etc.). */
    settingsSnapshot:
      rawLeagueSettings && typeof rawLeagueSettings === 'object' ? clientLeagueSettings(rawLeagueSettings) : {},
    league: {
      id: league.id,
      name: league.name,
      sport: league.sport,
      season: league.season,
      timezone: tz,
      teamCount: league.leagueSize ?? league.teams.length,
      isDynasty: league.isDynasty,
      leagueVariant: league.leagueVariant ?? null,
      // With sport, isDynasty and leagueType (from `comm`), what the draft panels need to hide
      // the Autostart toggle where it does nothing (lib/draft/redraftScheduledStart.ts).
      platform: league.platform ?? null,
      // The Import / Sync tab: where an imported league came from and when it was last read. The
      // stored sync error is never sent — it can carry provider text.
      importedAt: league.importedAt?.toISOString() ?? null,
      lastSyncedAt: league.lastSyncedAt?.toISOString() ?? null,
      syncStatus: league.syncStatus ?? null,
      survivorMode: league.survivorMode ?? null,
      guillotineMode: league.guillotineMode ?? null,
      bestBallMode: league.bestBallMode ?? null,
      // Classic Best Ball or best ball Guilly — the AutoCoach card reads this, not the column alone.
      lineupSetsItself: bestBallLineupSetsItself(league),
      autoCoachEnabled: league.autoCoachEnabled ?? true,
      rosterSize: league.rosterSize,
      totalRosterSlots,
      sportConfig,
      teams: league.teams.map((t) => ({
        id: t.id,
        externalId: t.externalId,
        teamName: t.teamName,
        ownerName: t.ownerName,
        avatarUrl: t.avatarUrl,
        role: t.role,
        claimedByUserId: t.claimedByUserId ?? null,
        wins: t.wins,
        losses: t.losses,
        pointsFor: t.pointsFor,
        isCommissioner: t.isCommissioner,
        isCoCommissioner: t.isCoCommissioner,
      })),
      ...comm,
      // A Pirate League trades picks in the draft room only, so the hub shows and saves that switch for it.
      ...(isPirateLeague(league) ? { draftRoomPickTrading: readPickTradeEnabled(league) } : {}),
      /*
       * What a native league actually enforces for bench drops after lock is the waiver engine's
       * `can_drop_bench_after_lock` (lib/waiver-wire/transaction-eligibility.ts), which blocks them unless it is
       * true. The hub's "Prevent Bench Players From Being Dropped" toggle showed the unenforced column instead —
       * "No" while drops were being refused (2026-11-29). Show the enforced rule; the save writes it too
       * (commissioner-settings-derived-sync.ts).
       */
      ...(isNativePlatform(league.platform)
        ? { preventBenchDrops: (waiverRow?.waiverEngineConfig as Record<string, unknown> | null)?.can_drop_bench_after_lock !== true }
        : {}),
    },
    settings: ls
      ? {
          ...ls,
          draftDateUtc: ls.draftDateUtc?.toISOString() ?? null,
          updatedAt: ls.updatedAt.toISOString(),
        }
      : null,
    /** Effective league scoring rules (template + overrides) for commissioner UI. */
    scoringConfig: scoringConfig ?? null,
  })
}

type PatchBody = Record<string, unknown> & { leagueId: string }

export async function PATCH(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return jsonError('Unauthorized', 401)

  let body: PatchBody
  try {
    body = (await req.json()) as PatchBody
  } catch {
    return jsonError('Invalid JSON', 400)
  }

  return executeLeagueSettingsPatch(userId, body)
}

