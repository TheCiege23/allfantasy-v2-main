import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'
import type { Prisma } from '@prisma/client'
import { isImportViewer } from '@/lib/league/importViewers'
import { isTournamentCoCommissioner } from '@/lib/league/tournamentCoCommissioners'
import { readSourceTeamId } from '@/lib/leagues/rosterTeamIdentity'
import { leagueMemberWhere } from '@/lib/league/leagueMemberWhere'
import { LeagueDisplayPreferences } from '@/components/league/LeagueDisplayPreferences'
import { readHiddenLeagueSections } from '@/lib/league/leagueSections'
import { getServerSession } from 'next-auth'
import { touchLeagueViewed } from '@/lib/leagues/touchLeagueViewed'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getLeagueRole } from '@/lib/league/permissions'
import { resolveDashboardAvatarUrl } from '@/lib/dashboard/resolve-dashboard-avatar'
import type { LeagueSeasonSnapshot } from '@/lib/league/sort-teams-standings'
import { buildLeagueDashboardView } from '@/lib/league/league-dashboard-view'
import type { LeagueDashboardView } from './league-dashboard-types'
import { resolveTournamentDestinationFromLeagueSettings } from '@/lib/dashboard/league-list-destination'
import { normalizeOpenChatQueryParam } from '@/lib/dashboard/open-chat-query'
import { isPostCreateLeagueShellHandoff } from '@/lib/league/post-create-navigation'
import DashboardUnavailableState from '@/components/dashboard/DashboardUnavailableState'
import {
    createDashboardRuntimeIssue,
    getDashboardMissingEnvVars,
    getDashboardRuntimeIssue,
} from '@/lib/dashboard/runtime-issues'
import { isAppRouterRedirectError } from '@/lib/next/is-app-router-redirect-error'
import { resolveBracketPoolRedirectUrl } from '@/lib/league/bracketPoolGuard'
import { competitionStatus, competitionStatusSelect } from '@/lib/league/competitionStatus'
import { LeagueShellClient } from './LeagueShellClient'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { getRailMatchups } from '@/lib/core-app/railMatchups'
import { playoffPosition } from '@/lib/core-app/playoffPosition'
import type { RailRecord } from '@/lib/core-app/railRecordRank'
import { getRailPlayoffBrackets } from '@/lib/core-app/railPlayoffBrackets'
import { getRailRecords } from '@/lib/core-app/railRecords'
import { readUrgencyLeagueIds } from '@/lib/core-app/urgencyBadges'
import { getLeaguePreferences } from '@/lib/core-app/leaguePreferencesStore'
import { resolveViewerPersonalSkin } from '@/lib/league/personalSkinStore'
import { storedFantraxPeriod } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'
import { getPickedLeagueSkin } from '@/lib/league/leagueCustomSkinStore'
import { fantraxSourceLeagueIds, linkableSourceLeagueId } from '@/lib/league-links/resolveSourceLinkForLeague'
import { imageOf, type Dash34LeagueRow } from '@/lib/core-app/dash34'
import { getLeagueTypeMedia, resolveLeagueCardTypeKey } from '@/lib/league-media/leagueTypeMedia'
import { getLeagueCrestUrl } from '@/lib/league-media/leagueCrest'
import { collapseLeagueSeasons, defaultLeagueRowTieBreak, loadLeagueSeriesMap, readListSettings, sidebarViewerIsCommissioner } from '@/lib/dashboard/get-dashboard-league-list'
import { SIDEBAR_LEAGUE_FIELDS, toSidebarLeague } from '@/lib/league/clientLeagueSettings'
import { afIntelligenceFor } from '@/lib/core-app/afIntelligenceWithhold'
import { resolveCoreDepth } from '@/lib/core-app/corePaywall'
import { DispersalDraftEngine } from '@/lib/dispersal-draft/DispersalDraftEngine'
import { isLeagueEligibleForDispersalDraft } from '@/lib/league/dispersal-draft-eligibility'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { isKeeperDeadlinePassed } from '@/lib/keeper/keeperDeadline'
import { nativeLeaguePhase } from '@/lib/league/nativeLeagueNavigation'

export const dynamic = 'force-dynamic'

/**
 * SEO / link previews: league pages are auth-gated, but titles still matter —
 * they drive the browser tab, share-sheet previews, and history entries on
 * mobile (most users hit the league dashboard from a phone). Kept lean: one
 * indexed-safe title + description, no private data beyond the league name.
 */
/**
 * The league-list columns this page reads on the server (season collapse, rail crest and type) plus every
 * column the sidebar gets (`SIDEBAR_LEAGUE_FIELDS`). `settings` is deliberately absent — see the list read.
 */
const LIST_LEAGUE_SELECT = {
  id: true, name: true, platform: true, platformLeagueId: true, sport: true, leagueVariant: true, leagueType: true,
  isDynasty: true, scoring: true, leagueSize: true, season: true, status: true, lifecycleState: true,
  avatarUrl: true, logoUrl: true, bestBallMode: true, guillotineMode: true, keeperPhaseActive: true,
  playoffLowerBracket: true, isCommissioner: true, userId: true, updatedAt: true, createdAt: true,
} satisfies Prisma.LeagueSelect
// Fails to compile if the sidebar gains a column this select does not read.
const LIST_SELECT_COVERS_SIDEBAR: Record<(typeof SIDEBAR_LEAGUE_FIELDS)[number], true> = LIST_LEAGUE_SELECT
void LIST_SELECT_COVERS_SIDEBAR

export async function generateMetadata(
  props: {
    params: Promise<Promise<{ leagueId: string }> | { leagueId: string }>
  }
) {
  const params = await props.params
  const { leagueId } = params instanceof Promise ? await params : params
  try {
    const league = await prisma.league.findFirst({
      where: { id: leagueId },
      select: { name: true, sport: true, season: true },
    })
    if (!league) return { title: 'League | AllFantasy' }
    const title = `${league.name ?? 'League'} | AllFantasy`
    const description = `${league.name ?? 'League'} — ${(league.sport ?? 'NFL').toUpperCase()}${league.season ? ` · ${league.season} season` : ''} fantasy league dashboard on AllFantasy: matchups, standings, waivers, trades, and Decision OS intelligence.`
    return {
      title,
      description,
      openGraph: { title, description, siteName: 'AllFantasy' },
      twitter: { card: 'summary' as const, title, description },
    }
  } catch {
    return { title: 'League | AllFantasy' }
  }
}

// LeagueShellClient is the 'use client' boundary; since 925110077 (2026-07-01) it renders LeagueShell
// directly rather than through next/dynamic with ssr:false, so the shell server-renders.

function firstSearchParam(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value[0] ?? null
  return null
}

function isTruthySearchParam(value: string | string[] | undefined): boolean {
  const normalized = firstSearchParam(value)?.trim().toLowerCase()
  return normalized === '1' || normalized === 'true'
}

function logLeaguePageFailure(details: {
  marker: string
  leagueId: string
  userId?: string | null
  selectedView: string | null
  selectedTab: string | null
  step: string
  missingDataKey: string | null
  errorMessage: string
  errorName: string
}) {
  // Always log to server; never include stack in details (UI cannot read server logs).
  // In dev, also emit to stderr so terminal shows it.
  const { ...safeDetails } = details
  if (process.env.NODE_ENV !== 'production') {
    console.error('[league page] load failure', safeDetails)
  } else {
    console.error(JSON.stringify({ level: 'error', ...safeDetails }))
  }
}

export default async function LeaguePage(
  props: {
      params: Promise<{ leagueId: string }>
      searchParams?: Promise<Record<string, string | string[] | undefined>>
  }
) {
  const searchParams = await props.searchParams
  const missingEnvVars = getDashboardMissingEnvVars()
  if (missingEnvVars.length > 0) {
        const issue = createDashboardRuntimeIssue(missingEnvVars)
        return (
                <DashboardUnavailableState
                          title={issue.title}
                          message={issue.message}
                          missing={issue.missing}
                        />
              )
  }

  const { leagueId } = await props.params

  /*
   * ⚠ NOT AWAITED, AND NOT IN A `try`. `touchLeagueViewed` swallows every error itself and
   * returns void, so there is nothing here to handle — awaiting it would put a database write on
   * the render path of a page that does not need its result. It records DEMAND for the
   * historical-refresh rotation: a league someone opened yesterday earns fresher history than
   * one nobody has opened since June.
   *
   * It skips Next router prefetches internally rather than relying on this call site to
   * remember — every league link in a list is prefetched when it scrolls into view, and counting
   * those would make the signal a restatement of what is on screen.
   */
  void touchLeagueViewed(leagueId)

  const sp = searchParams ? await searchParams : {}
  const createdFromLeagueCreate = isPostCreateLeagueShellHandoff(sp)
  const defaultShowInvite = isTruthySearchParam(sp.showInvite)
  const defaultOpenChat =
    normalizeOpenChatQueryParam(firstSearchParam(sp.openChat)) === 'league' ? 'league' : null
  const shouldPlayIntro = isTruthySearchParam(sp.playIntro)
  const zc = sp.zombieChimmy
  const zombieChimmyPrefill = typeof zc === 'string' ? zc : Array.isArray(zc) ? zc[0] ?? null : null
  const embedRaw = sp.embed
  const embedMode =
    embedRaw === '1' ||
    embedRaw === 'true' ||
    (Array.isArray(embedRaw) && (embedRaw[0] === '1' || embedRaw[0] === 'true'))

  let session: {
        user?: { id?: string; name?: string | null; email?: string | null; image?: string | null }
  } | null
  try {
        session = (await getServerSession(authOptions as never)) as typeof session
  } catch (error) {
        console.error('[league] getServerSession failed:', error)
        return (
                <DashboardUnavailableState
                          title="League page temporarily unavailable"
                          message="We couldn't verify your session. Please sign in again or try again in a moment."
                        />
              )
  }

  if (!session?.user?.id) {
        const query = new URLSearchParams()
        if (embedMode) query.set('embed', '1')
        if (defaultOpenChat) {
          query.set('openChat', defaultOpenChat)
          const messageId = firstSearchParam(sp.message)
          if (messageId) query.set('message', messageId)
        }
        const leaguePath = `/league/${encodeURIComponent(leagueId)}${query.size ? `?${query}` : ''}`
        redirect(`/login?callbackUrl=${encodeURIComponent(leaguePath)}`)
  }

  const userId = session.user.id

  const defaultLeagueDashboardView: LeagueDashboardView = {
        settingsRows: [],
        standings: { mode: 'standard' },
        scoring: null,
  }

  try {
        let league = await prisma.league
          .findFirst({
                    where: { id: leagueId },
                    include: {
                                teams: { orderBy: { externalId: 'asc' } },
                                leagueSettings: { select: { draftDateUtc: true } },
                                rosters: {
                                              select: { platformUserId: true, faabRemaining: true, waiverPriority: true },
                                },
                                invites: {
                                              where: { isActive: true },
                                              orderBy: { createdAt: 'desc' },
                                              take: 1,
                                },
                    },
          })
          .catch((err) => {
                    console.error('[league page] league lookup failed', { leagueId, err })
                    return null
          })

      // My Leagues may use `SleeperLeague.id` when no unified `League` row exists yet — resolve to canonical League.
      if (!league) {
              const sleeperOnly = await prisma.sleeperLeague
                .findFirst({
                            where: { id: leagueId, userId },
                            select: { sleeperLeagueId: true },
                })
                .catch((err) => {
                            console.error('[league page] sleeperLeague lookup failed', { leagueId, err })
                            return null
                })

          if (sleeperOnly?.sleeperLeagueId) {
                    const unified = await prisma.league
                      .findFirst({
                                    where: {
                                                    platform: 'sleeper',
                                                    platformLeagueId: sleeperOnly.sleeperLeagueId,
                                                    userId,
                                    },
                                    orderBy: { season: 'desc' },
                                    select: { id: true },
                      })
                      .catch((err) => {
                                    console.error('[league page] unified league resolve failed', { leagueId, err })
                                    return null
                      })

                if (unified?.id && unified.id !== leagueId) {
                            redirect(`/league/${unified.id}`)
                }
          }

          // Guard: if this ID belongs to any bracket pool table, redirect to the bracket route.
          // Handles stale bookmarks, old notification links, and post-auth canonicalization
          // remnants that incorrectly sent bracket pool IDs to /league/[id].
          // resolveBracketPoolRedirectUrl checks BracketLeague, PlayoffBracketChallenge,
          // and WorldCupBracketChallenge; missing-table errors are suppressed internally.
          // redirect() is called here (not inside the helper) so NEXT_REDIRECT propagates
          // through the outer catch which re-throws it via isAppRouterRedirectError.
          const bracketRedirectUrl = await resolveBracketPoolRedirectUrl(leagueId)
          if (bracketRedirectUrl) {
            redirect(bracketRedirectUrl)
          }

          return (
            <DashboardUnavailableState
              title="League not found"
              message="This league doesn't exist or you may not have access to it. It may have been deleted, or you may need to reconnect your platform."
            />
          )
      }

      // The tournament's own hub row opens the tournament home. Its LEAGUES open here, on their own league page with
      // the shared Settings page and Commissioner Hub, like every other league (owner, 2026-12-02); the tournament home
      // stays one tap away on the hub's Tournament card. They used to redirect too, so their commissioners never saw
      // the Settings page and edited each league's scoring, roster, waivers and trades in the tournament's own pop-up.
      const leagueSettings =
              league.settings && typeof league.settings === 'object'
            ? (league.settings as Record<string, unknown>)
                : {}
            const tournamentHref = resolveTournamentDestinationFromLeagueSettings(leagueSettings)
        if (tournamentHref && String(leagueSettings.league_type ?? '').trim().toLowerCase() === 'tournament_hub' && !createdFromLeagueCreate) {
                redirect(tournamentHref)
        }

      const sleeperCommissionerId =
              league.platform === 'sleeper' && typeof leagueSettings.commissioner_id === 'string'
            ? leagueSettings.commissioner_id
                : null

      let draftDateIso: string | null = null
        const draftDateCandidate =
                league.leagueSettings?.draftDateUtc?.toISOString() ??
                leagueSettings.draftDate ??
                leagueSettings.draft_date ??
                leagueSettings.draft_at ??
                leagueSettings.draft_start_time ??
                null
        if (typeof draftDateCandidate === 'string' && draftDateCandidate.trim()) {
                const parsed = Date.parse(draftDateCandidate)
                if (Number.isFinite(parsed)) {
                          draftDateIso = new Date(parsed).toISOString()
                }
        } else if (typeof draftDateCandidate === 'number' && Number.isFinite(draftDateCandidate)) {
                const ms = draftDateCandidate > 9_999_999_999 ? draftDateCandidate : draftDateCandidate * 1000
                draftDateIso = new Date(ms).toISOString()
        }

      const isOwner = league.userId === userId
        const coOwnerRosterId = await acceptedCoOwnerRosterId(leagueId, userId)
        // A co-owned team in an imported league is keyed by the provider's team id, not the roster id.
        const coOwnedSourceTeamId = coOwnerRosterId
          ? readSourceTeamId((await prisma.roster.findFirst({ where: { id: coOwnerRosterId, leagueId }, select: { playerData: true } }).catch(() => null)) ?? { playerData: null })
          : null
        const userTeam = league.teams.find((t) => t.claimedByUserId === userId)
          ?? (coOwnerRosterId ? league.teams.find((t) => t.externalId === coOwnerRosterId || (coOwnedSourceTeamId != null && t.externalId === coOwnedSourceTeamId)) : null)
          ?? null
        // In the league without a claimed team: a co-owner, a viewer, or a co-commissioner who does not play.
        const teamlessMember = Boolean(coOwnerRosterId) || isImportViewer(league.settings, userId) || isTournamentCoCommissioner(league.settings, userId)

      if (!isOwner && !userTeam && !teamlessMember) {
              // Not a member — show explicit join/request state instead of opaque redirect.
              return (
                <DashboardUnavailableState
                  title="You don't have access to this league"
                  message="You are not a member of this league. Ask the commissioner to invite you, or check if you joined under a different account."
                />
              )
      }

      const seasonYear = league.season ?? new Date().getFullYear()

      const [role, rawAllLeagues, dbUser, userProfile, leagueSeasonRow, leagueDashboard] =
              await Promise.all([
                        getLeagueRole(leagueId, userId).catch((err) => {
                                    console.error('[league page] getLeagueRole failed', { leagueId, userId, err })
                                    return isOwner ? 'commissioner' : 'member'
                        }),
                        /*
                         * 🛑 NOT `settings` — READ BELOW BY `readListSettings`, WITHOUT `identity_mappings`.
                         * The full rows were 3.9 MB of JSON for the owner's 50 leagues (3.7 MB of it
                         * settings, mostly the importer's id table), read and parsed on every league
                         * page load (measured 2026-11-23). /core's list fixed the same cost the same way.
                         */
                        prisma.league
                          .findMany({
                                        where: {
                                                        OR: leagueMemberWhere(userId),
                                        },
                                        orderBy: { updatedAt: 'desc' },
                                        take: 50,
                                        select: {
                                          ...LIST_LEAGUE_SELECT,
                                          teams: {
                                            where: { claimedByUserId: userId },
                                            select: { isCommissioner: true, isCoCommissioner: true },
                                          },
                                          redraftMembers: { where: { userId }, select: { role: true } },
                                        },
                          })
                          .catch((err) => {
                                        console.error('[league page] allLeagues query failed', { userId, err })
                                        return []
                          }),
                        prisma.appUser
                          .findUnique({
                                        where: { id: userId },
                                        select: { avatarUrl: true },
                          })
                          .catch((err) => {
                                        console.error('[league page] appUser query failed', { userId, err })
                                        return null
                          }),
                        prisma.userProfile
                          .findUnique({
                                        where: { userId },
                                        select: { sleeperUserId: true, discordUserId: true, notificationPreferences: true, corePreferences: true },
                          })
                          .catch((err) => {
                                        console.error('[league page] userProfile query failed', { userId, err })
                                        return null
                          }),
                        prisma.leagueSeason
                          .findUnique({
                                        where: { leagueId_season: { leagueId, season: seasonYear } },
                                        select: { championTeamId: true, teamRecords: true, status: true },
                          })
                          .catch((err) => {
                                        console.error('[league page] leagueSeason query failed', { leagueId, seasonYear, err })
                                        return null
                          }),
                        buildLeagueDashboardView(league).catch((err) => {
                                    console.error('[league page] buildLeagueDashboardView failed', { leagueId, err })
                                    return defaultLeagueDashboardView
                        }),
                      ])

      // The league page powers the mobile switcher and the right rail. Use the same
      // provider/season identity as /core so an older import is not shown as another league.
      // Never group by name: separate AF leagues and separate Fantrax teams can share one.
      const listIds = rawAllLeagues.map((l) => l.id)
      const [seriesMap, listSettings] = await Promise.all([loadLeagueSeriesMap(listIds), readListSettings(listIds)])
      const listRows = rawAllLeagues.map(row => {
        const settings = (listSettings.get(row.id) ?? null) as Prisma.JsonValue
        const { teams: _teams, redraftMembers: _members, ...league } = row
        return {
          ...league, settings,
          isCommissioner: sidebarViewerIsCommissioner(row, userId, settings),
        }
      })
      const allLeagues = collapseLeagueSeasons(listRows, seriesMap, (a, b) => {
        const own = Number(b.userId === userId) - Number(a.userId === userId)
        return own !== 0 ? own : defaultLeagueRowTieBreak(a, b)
      }).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())

      const isCommissioner = role === 'commissioner' || role === 'co_commissioner'
        const isHeadCommissioner = role === 'commissioner'
        /*
         * Account chrome only — the "you" avatar in the top nav, not any manager shown on
         * the league itself. Those keep the image imported from the source platform.
         * `dbUser` is read fresh in the Promise.all above; `session.user.image` is NOT used,
         * because it is frozen into the JWT at sign-in and made this page show a stale
         * picture after an avatar change while /core showed the new one.
         */
        const userImage = resolveDashboardAvatarUrl(dbUser?.avatarUrl)
        const currentSleeperUserId = userProfile?.sleeperUserId ?? null
        const sleeperUsersByPlatformId: Record<string, { display_name: string; avatar: string | null }> =
        {}

              const seasonSnapshot: LeagueSeasonSnapshot | null = leagueSeasonRow
          ? {
                      championTeamId: leagueSeasonRow.championTeamId,
                      teamRecords: leagueSeasonRow.teamRecords,
                      status: leagueSeasonRow.status,
          }
                      : null

      /*
       * The league rail's per-league week: your team v opponent, scores, SLPR/AF projections. The SAME
       * DB-first loader /core's rail uses (lib/core-app/railMatchups.ts — set-based reads, no provider
       * call), read beside the draft session rather than in front of it. A failure is null and the
       * rail draws names and crests only, exactly as /core's does.
       */
      const railTypeKeys = new Map(
        allLeagues.map((l) => [
          l.id,
          resolveLeagueCardTypeKey({
            leagueType: l.leagueType,
            leagueVariant: l.leagueVariant,
            settings: (l.settings as Record<string, unknown> | null) ?? undefined,
            isDynasty: l.isDynasty,
            guillotineMode: l.guillotineMode,
          }),
        ]),
      )
      /*
       * The id the header's "Open in <platform>" link is built from. For Fantrax, `platformLeagueId` is
       * our own snapshot uuid, so the link fell back to the Fantrax homepage; this is Fantrax's real
       * league id (null for a CSV-era row: the homepage, as before). Every other platform: unchanged.
       * DB read only (no query at all for a non-Fantrax league), never throws.
       */
      const [draftSetupSession, railMatchups, railRecords, playoffBrackets, railPrefs, railNeeds, fantraxIds, intelligenceDepth, keeperSeason] = await Promise.all([
        prisma.draftSession.findFirst({
          where: { leagueId },
          orderBy: CURRENT_DRAFT_SESSION_ORDER,
          select: { rounds: true, timerSeconds: true, draftType: true },
        }).catch(() => null),
        getRailMatchups(
          userId,
          allLeagues.map((l) => ({
            id: l.id,
            platformLeagueId: l.platformLeagueId ?? null,
            elimination: railTypeKeys.get(l.id) === 'guillotine',
          })),
        ).catch((err) => {
          console.error('[league page] rail matchups failed', { userId, err })
          return null
        }),
        /*
         * The rail's "6-3 · 2nd" line and the account's favorites and order — the same reads /core's
         * rail makes (railRecords.ts, leaguePreferencesStore.ts). Each degrades to nothing: no line,
         * no pinned section, the list in its own order.
         */
        getRailRecords(userId, allLeagues.map((l) => l.id)).catch(() => ({})),
        getRailPlayoffBrackets(userId, allLeagues.map(l => l.id)).catch(() => null),
        getLeaguePreferences(userId).catch(() => null),
        /*
         * What needs you per league — the /core tab badges' own cached facts (urgencyBadges.ts), read
         * without recomputing them. Feeds the rail's "Fix lineup" / "Trade offer" flags and its Needs
         * action chip; stale or unreadable is nothing flagged.
         */
        readUrgencyLeagueIds(userId).catch(() => null),
        // Two independent reads that used to run one after another, before and after this batch.
        fantraxSourceLeagueIds([league]),
        resolveCoreDepth(userId, 'af_intelligence').catch(() => null),
        league.leagueType === 'keeper' && isNativePlatform(league.platform)
          ? prisma.redraftSeason.findFirst({
              where: { leagueId, season: { gte: seasonYear } },
              orderBy: { season: 'desc' },
              select: {
                status: true,
                keeperSelectionSession: { select: { status: true, deadline: true } },
              },
            }).catch(() => null)
          : null,
      ])
      // The viewer's own skin (AF Pro). The plan is checked only when a skin is saved, so most loads add no query.
      // The commissioner's pick comes with it: an imported league has one copy per importer, and the pick is on theirs.
      const [viewerPersonalSkin, pickedLeagueSkin] = await Promise.all([
        resolveViewerPersonalSkin(userId, userProfile?.corePreferences),
        getPickedLeagueSkin(league),
      ])
      const keeperSelection = keeperSeason?.keeperSelectionSession
      // The deadline can pass before the keeper lock job clears the league's active flag.
      const keeperSelectionOpen = keeperSelection?.status === 'open' && !isKeeperDeadlinePassed(keeperSelection.deadline)
      // Automatic rollover creates the next season before the league's offseason status changes.
      const leagueForShell = keeperSelection && keeperSeason?.status === 'setup' && nativeLeaguePhase(league) === 'Offseason'
        ? { ...league, lifecycleState: 'pre_draft' as const }
        : league
      const sourceLinkLeagueId = linkableSourceLeagueId(league, fantraxIds)
      const leagueRail = {
        // AF Intelligence: the rail's AF projection only for AF Pro, AF Commissioner and AF Supreme.
        matchups: afIntelligenceFor(railMatchups?.byLeague ?? {}, intelligenceDepth),
        records: railRecords,
        brackets: playoffBrackets ?? {},
        positions: Object.fromEntries(allLeagues.map(l => [l.id, playoffPosition({
          settings: (l.settings as Record<string, unknown> | null) ?? undefined,
          status: l.status ?? undefined, lifecycleState: l.lifecycleState, teamCount: l.leagueSize ?? 0,
        }, railTypeKeys.get(l.id) ?? '', (railRecords as Record<string, RailRecord>)[l.id])])),
        favoriteIds: railPrefs?.favorites ?? [],
        order: railPrefs?.order ?? [],
        hiddenIds: railPrefs?.hidden ?? [],
        lineupLeagueIds: railNeeds?.lineupLeagueIds ?? [],
        offerLeagueIds: railNeeds?.offerLeagueIds ?? [],
        // /core's crest rule: commissioner logo, else Sleeper avatar, else the league type's own artwork.
        imageUrls: Object.fromEntries(
          allLeagues.map((l) => [
            l.id,
            imageOf(l as unknown as Dash34LeagueRow) ??
              // No custom image: the AF sport crest for this league's sport and type, then the type's cover.
              getLeagueCrestUrl(railTypeKeys.get(l.id), l.sport == null ? null : String(l.sport), l.settings) ??
              getLeagueTypeMedia(railTypeKeys.get(l.id)).defaultLeagueImageUrl ??
              null,
          ]),
        ),
      }

      /*
       * 🛑 THIS WAS HARD-CODED TO null, so the "dispersal draft in progress" banner on the league page could never show
       * (owner's test, 2026-12-01: dispersal drafts "not found"). The active draft, for a league that can run one.
       * Best effort: an unreadable draft is no banner, never a broken page.
       */
      const activeDispersal = isLeagueEligibleForDispersalDraft({ isDynasty: Boolean(league.isDynasty), leagueType: league.leagueType ?? null, leagueVariant: league.leagueVariant ?? null })
        ? await DispersalDraftEngine.getActiveDraftForLeague(leagueId).catch(() => null)
        : null
      const dispersalDraftInProgress = activeDispersal ? { draftId: activeDispersal.id, status: activeDispersal.status } : null

      const competition = await prisma.league.findUnique({ where: { id: leagueId }, select: competitionStatusSelect }).catch(() => null)
      const showTracker = Boolean((competition && competitionStatus(competition).linked) || isHeadCommissioner)
      return (
        <div className="flex min-h-0 flex-1 flex-col" data-league-id={leagueId}>
          <LeagueDisplayPreferences hidden={readHiddenLeagueSections(userProfile?.notificationPreferences)}>
          <LeagueShellClient
            league={leagueForShell}
            playoffBracket={isNativePlatform(league.platform) ? playoffBrackets?.[leagueId] : undefined}
            competitionTrackerEnabled={showTracker}
            userTeam={userTeam}
            isOwner={isOwner}
            isCommissioner={isCommissioner}
            isHeadCommissioner={isHeadCommissioner}
            allLeagues={allLeagues.map(toSidebarLeague)}
            leagueRail={leagueRail}
            sourceLinkLeagueId={sourceLinkLeagueId}
            calendarWeek={league.season != null ? storedFantraxPeriod(league, league.season) : null}
            userId={userId}
            userName={session.user.name ?? session.user.email ?? 'Manager'}
            userImage={userImage}
            draftDateIso={draftDateIso}
            draftSetupSession={draftSetupSession}
            keeperSelectionOpen={keeperSelectionOpen}
            sleeperCommissionerId={sleeperCommissionerId}
            sleeperUsersByPlatformId={sleeperUsersByPlatformId}
            currentSleeperUserId={currentSleeperUserId}
            discordConnected={Boolean(userProfile?.discordUserId)}
            viewerPersonalSkin={viewerPersonalSkin}
            pickedLeagueSkin={pickedLeagueSkin}
            zombieChimmyPrefill={zombieChimmyPrefill}
            dispersalDraftInProgress={dispersalDraftInProgress}
            seasonSnapshot={seasonSnapshot}
            leagueDashboard={leagueDashboard}
            embedMode={embedMode}
            createdFromLeagueCreate={createdFromLeagueCreate}
            defaultShowInvite={defaultShowInvite}
            defaultOpenChat={defaultOpenChat}
            shouldPlayIntro={shouldPlayIntro}
          />
          </LeagueDisplayPreferences>
        </div>
      )
  } catch (error) {
        if (isAppRouterRedirectError(error)) {
                throw error
        }
    
        const issue = getDashboardRuntimeIssue(error)
        console.error('[league-page] failed to load league dashboard', {
          leagueId,
          message: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        })
        logLeaguePageFailure({
          marker: 'league_dashboard_render_failed',
          leagueId,
          userId: session?.user?.id ?? null,
          selectedView: firstSearchParam(sp?.view),
          selectedTab: firstSearchParam(sp?.tab),
          step: 'data_load',
          missingDataKey: issue?.missing?.[0] ?? null,
          errorMessage: error instanceof Error ? error.message : String(error),
          errorName: error instanceof Error ? error.name : 'UnknownError',
        })

        if (issue) {
          return (
            <DashboardUnavailableState
              title={issue.title}
              message={issue.message}
              missing={issue.missing}
            />
          )
        }
    
        return (
          <DashboardUnavailableState
            title="League temporarily unavailable"
            message="We couldn't load this league. Please try again in a moment."
          />
        )
  }
}
