import { leagueRosterForecasts } from '@/lib/af-projections/leagueRosterForecasts'
import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'
﻿import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadCalledUpProspectIds } from '@/lib/devy/prospectCallUps'
import { getRosterTemplateForLeague } from '@/lib/multi-sport/MultiSportRosterService'
import { getFormatTypeForVariant } from '@/lib/sport-defaults/LeagueVariantRegistry'
import { getCachedSleeperUserId, setCachedSleeperUserId } from '@/lib/league/sleeper-user-cache'
import { expandStarterSlots } from '@/lib/league/lineup-expand-template'
import { evaluateLineupLock } from '@/lib/league/lineup-lock'
import { resolveFullLineupLockContext } from '@/lib/roster-lineup-engine/lineupLockService'
import { lineupVersionOf } from '@/lib/roster/lineupVersion'
import type { UnifiedPlayerWireDto } from '@/lib/player-data/serializeUnifiedPlayerForApi'
import { expandLockedRedraftStarterSlots, resolveLockedRedraftStarterLayout } from '@/lib/league/lineupStarterSlots'
import { buildCollegeRightsViewModel, type CollegeRightsViewModel } from '@/lib/devy/collegeRightsBucket'
import { buildWriteAuthorityEnvelope, resolveWriteAuthority } from '@/lib/league/write-authority'
import { loadDailyLineupView, type DailyLineupView } from '@/lib/redraft/dailyLineupView'
import { loadCampusLineupView, type CampusLineupView } from '@/lib/c2c/campusLineupView'
import { isDailyFormSport } from '@/lib/projections/dailySportForm'
import { applyDailySportOutlook, isDayKey, loadDailySportOutlook } from '@/lib/projections/dailySportOutlook'
import { loadTaxiTenureView, type TaxiTenureView } from '@/lib/taxi/taxiMaxYears'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { afJson, readAfIntelligenceAccess } from '@/lib/core-app/afIntelligenceGate'
import { fillStoredHeadshots } from '@/lib/player-media/fillStoredHeadshots'
import { getStoredTeamLogoResolver } from '@/lib/sport-teams/storedTeamLogos'
import { liveLogoOrNull } from '@/lib/sport-teams/knownDeadLogoGuess'
import { loadRecordedPlayerSeasonStats } from '@/lib/waiver-wire/recordedPlayerSeasonStats'

const SLEEPER = 'https://api.sleeper.app/v1' // db-first-exception: base URL constant, fetch calls use template literals
const CACHE = { next: { revalidate: 300 } } as const

type SleeperUser = {
  user_id?: string
  display_name?: string
  avatar?: string
  metadata?: { team_name?: string } | null
}

type SleeperRoster = {
  roster_id?: number
  owner_id?: string
  players?: string[]
  starters?: string[]
  reserve?: string[]
  taxi?: string[]
  picks?: unknown[]
  settings?: {
    wins?: number
    losses?: number
    ties?: number
    fpts?: number
    fpts_decimal?: number
    waiver_budget_used?: number
    waiver_position?: number
  }
}

function weekFromLeagueSettings(settings: unknown): number {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return 1
  const o = settings as Record<string, unknown>
  const w = o.currentWeek ?? o.current_week ?? o.week
  if (typeof w === 'number' && Number.isFinite(w)) return Math.max(1, w)
  if (typeof w === 'string') {
    const n = parseInt(w, 10)
    return Number.isFinite(n) ? Math.max(1, n) : 1
  }
  return 1
}

function teamNameFromMetadata(metadata: SleeperUser['metadata']): string | null {
  if (!metadata || typeof metadata !== 'object') return null
  const tn = (metadata as { team_name?: string }).team_name
  return typeof tn === 'string' ? tn : null
}

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions as never)) as {
    user?: { id?: string; name?: string | null; email?: string | null }
  } | null
  const sessionUser = session?.user
  if (!sessionUser?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const sessionUserId = sessionUser.id
  const { searchParams } = new URL(req.url)
  const leagueId = searchParams?.get('leagueId')
  const requestedUserId = searchParams?.get('userId')

  if (!leagueId) {
    return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  }

  const league = await prisma.league.findFirst({
    where: { id: leagueId },
    select: {
      id: true,
      userId: true,
      platform: true,
      platformLeagueId: true,
      settings: true,
      sport: true,
      leagueVariant: true,
      season: true,
      lifecycleState: true,
      leagueType: true,
      taxiSlots: true,
      isDynasty: true,
      bestBallMode: true,
      guillotineMode: true,
      keeperPhaseActive: true,
      lockAllMoves: true,
      irAllowOut: true,
      irAllowCovid: true,
      irAllowSuspended: true,
      irAllowNA: true,
      irAllowDNR: true,
      irAllowDoubtful: true,
    },
  })

  if (!league) {
    return NextResponse.json({ error: 'League not found' }, { status: 404 })
  }

  let targetUserId = sessionUserId
  if (
    requestedUserId &&
    (requestedUserId === sessionUserId || league.userId === sessionUserId)
  ) {
    targetUserId = requestedUserId
  }

  if (league.platform !== 'sleeper') {
    // Self-heal: if the league's draft is completed but post-draft
    // finalization artifacts haven't been written to `Roster.playerData`
    // yet (e.g. the route that normally fires this â€” `/draft/events` or
    // `/draft/session` â€” was never hit before the user navigated to the
    // dashboard), run the throttled finalization here. The throttle (60s
    // success window) means dashboard reloads within the window skip the
    // re-run; the first read after a completed draft pays the heal cost
    // once, then the dashboard renders the materialized roster. Failures
    // are swallowed by the throttled wrapper and `Roster.playerData.draftPicks`
    // already provides a read-side fallback inside
    // `buildLineupListsFromPlayerData`, so a heal failure does NOT leave
    // the dashboard empty.
    try {
      const { syncPostDraftArtifactsIfCompletedThrottled } = await import(
        '@/lib/live-draft-engine/postDraftFinalizeArtifacts'
      )
      await syncPostDraftArtifactsIfCompletedThrottled(leagueId)
    } catch {
      // Non-fatal: the helper already swallows + logs; this catch is
      // belt-and-suspenders if the dynamic import itself fails.
    }

    const coOwnerRosterId = targetUserId === sessionUserId ? await acceptedCoOwnerRosterId(leagueId, sessionUserId) : null
    const roster = await prisma.roster.findFirst({
      where: coOwnerRosterId ? { leagueId, id: coOwnerRosterId } : { leagueId, platformUserId: targetUserId },
    })

    if (!roster) {
      return NextResponse.json({ error: 'Roster not found' }, { status: 404 })
    }

    const leagueSport = (league.sport as string) || 'NFL'
    const leagueVariant = (league.leagueVariant as string | null) ?? null
    const formatType = getFormatTypeForVariant(leagueSport, leagueVariant ?? undefined)

    let slotLimits: Record<'starters' | 'bench' | 'ir' | 'taxi' | 'devy', number> | null = null
    let starterAllowedPositions: string[] = []
    let rosterTemplateId: string | null = null
    let starterSlots: ReturnType<typeof expandStarterSlots> = []
    try {
      const template = await getRosterTemplateForLeague(
        leagueSport as never,
        formatType,
        leagueId,
      )
      rosterTemplateId = template.templateId
      starterSlots = expandStarterSlots(template)
      slotLimits = {
        starters: template.slots.reduce((sum, slot) => sum + (slot.starterCount ?? 0), 0),
        bench: template.slots.reduce((sum, slot) => sum + (slot.benchCount ?? 0), 0),
        ir: template.slots.reduce((sum, slot) => sum + (slot.reserveCount ?? 0), 0),
        taxi: template.slots.reduce((sum, slot) => sum + (slot.taxiCount ?? 0), 0),
        devy: template.slots.reduce((sum, slot) => sum + (slot.devyCount ?? 0), 0),
      }
      starterAllowedPositions = [
        ...new Set(
          template.slots
            .filter((slot) => slot.starterCount > 0)
            .flatMap((slot) => slot.allowedPositions ?? []),
        ),
      ]
    } catch {
      // Template hydration failure should not block base roster rendering.
    }

    // The same resolver the lineup engine validates slot positions against (lib/league/lineupStarterSlots.ts).
    const lockedRedraftLayout = resolveLockedRedraftStarterLayout({
      sport: leagueSport,
      leagueType: league.leagueType,
      isDynasty: league.isDynasty,
      leagueVariant,
      bestBallMode: league.bestBallMode,
      guillotineMode: league.guillotineMode,
      keeperPhaseActive: league.keeperPhaseActive,
      settings: league.settings,
    })
    /*
     * 🛑 THE LEAGUE'S OWN SAVED LAYOUT WINS (owner, 2026-10-20) — resolved in the shared module, so this
     * screen and the lineup engine's per-slot validation (slotIndex) read the SAME list.
     */
    if (lockedRedraftLayout) {
      starterSlots = expandLockedRedraftStarterSlots(lockedRedraftLayout.starterOrder)
      slotLimits = {
        starters: starterSlots.length,
        bench: lockedRedraftLayout.benchSlots,
        ir: lockedRedraftLayout.irSlots,
        taxi: 0,
        devy: 0,
      }
      starterAllowedPositions = lockedRedraftLayout.starterAllowedPositions
      rosterTemplateId = `${String(leagueSport).toLowerCase()}-redraft-${lockedRedraftLayout.source}`
    }
    // The lineup engine validates taxi against `League.taxiSlots`, so a league whose roster template
    // carries no taxi count still has a squad; report the larger of the two.
    if (slotLimits && (league.taxiSlots ?? 0) > slotLimits.taxi) slotLimits = { ...slotLimits, taxi: league.taxiSlots ?? 0 }
    const { editableTournamentGameSport } = await import('@/lib/tournament/seasonGameLineupEvidence')
    const activeTournamentSeason = editableTournamentGameSport(league)
      ? await prisma.redraftSeason.findFirst({ where: { leagueId, status: 'active' }, select: { currentWeek: true } })
      : null
    const leagueWeek = activeTournamentSeason?.currentWeek ?? weekFromLeagueSettings(league.settings)
    const lockCtx = await resolveFullLineupLockContext({
      leagueId,
      rosterId: roster.id,
      sport: leagueSport,
      leagueVariant,
      settings: league.settings,
      leagueWeek,
      editingWeek: leagueWeek,
      season: league.season ?? new Date().getFullYear(),
      now: new Date(),
      playerData: roster.playerData,
      lockAllMoves: league.lockAllMoves,
      lifecycleState: league.lifecycleState,
    })

    let unifiedRoster: UnifiedPlayerWireDto[] = []
    try {
      const { getNormalizedPlayerData } = await import('@/lib/player-data/getNormalizedPlayerData')
      const { serializeUnifiedPlayerForApi } = await import('@/lib/player-data/serializeUnifiedPlayerForApi')
      const { soccerLeagueHintFromLeagueSettings } = await import('@/lib/player-data/leagueSoccerLeagueHint')
      const { resolveIncludePlayerDataDiagnostics, logPrefixForSurface } = await import(
        '@/lib/player-data/providerFallbackDiagnostics'
      )
      const diag = resolveIncludePlayerDataDiagnostics(req.nextUrl.searchParams)
      const rows = await getNormalizedPlayerData({
        surface: 'roster',
        leagueId,
        userId: targetUserId,
        limit: 200,
        soccerLeague: soccerLeagueHintFromLeagueSettings(league.settings) ?? undefined,
        includeProviderFallbackDiagnostics: diag,
      })
      unifiedRoster = rows.map(serializeUnifiedPlayerForApi)
      if (diag && process.env.NODE_ENV === 'development') {
        for (const row of rows.slice(0, 5)) {
          const d = row.providerFallbackDiagnostics
          if (d) console.info(logPrefixForSurface('roster', d))
        }
      }
    } catch {
      unifiedRoster = []
    }

    // NBA / NHL / MLB: an AF projection for this period and a position rank, both under this
    // league's scoring, from stored game lines (lib/projections/dailySportOutlook.ts). No-op elsewhere.
    // A daily-lineup league's period is the day the lineup screen's day picker sent (`day`), else today.
    if (isDailyFormSport(leagueSport) && unifiedRoster.length > 0) {
      try {
        const pickedDay = searchParams?.get('day')
        const outlook = await loadDailySportOutlook(prisma, {
          league: { sport: leagueSport, season: league.season ?? null, settings: league.settings },
          day: isDayKey(pickedDay) ? pickedDay : null,
          // Without AF Intelligence, priced without AF's learned factors (the response is gated by afJson too).
          afIntelligence: (await readAfIntelligenceAccess(sessionUserId)).unlocked,
          players: unifiedRoster.map((r) => ({ key: r.id, lookupId: r.id, team: r.team, injuryStatus: r.injuryStatus })),
        })
        unifiedRoster = applyDailySportOutlook(unifiedRoster, outlook)
      } catch (e) {
        console.warn('[league/roster] daily-sport outlook failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
      }
    }

    // NFL: the week's projection, opponent, kickoff, opponent rank against the position, headshot and
    // crest, from stored rows (lib/redraft/nflRosterOutlook.ts). No-op for other sports and id spaces.
    if (String(leagueSport).toUpperCase() === 'NFL' && unifiedRoster.length > 0) {
      try {
        const { loadNflRosterOutlook } = await import('@/lib/redraft/nflRosterOutlook')
        const { applyNflRosterOutlook } = await import('@/lib/redraft/nflRosterOutlookModel')
        const outlook = await loadNflRosterOutlook(prisma, {
          league: { id: leagueId, sport: leagueSport, season: league.season ?? null, platform: league.platform ?? null, settings: league.settings },
          players: unifiedRoster.map((r) => ({ id: r.id, team: r.team ?? null, position: r.position ?? null })),
        })
        unifiedRoster = applyNflRosterOutlook(unifiedRoster, outlook)
      } catch (e) {
        console.warn('[league/roster] nfl outlook failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
      }
    }

    const selectedDay = searchParams?.get('day')
    unifiedRoster = await leagueRosterForecasts(unifiedRoster, { ...league, id: leagueId, sport: leagueSport,
      season: league.season ?? null }, unifiedRoster.map(p => p.id), { day: isDayKey(selectedDay) ? selectedDay : null,
      // Priced with or without AF's learned factors per the viewer's plan (afJson reverts them as well).
      afIntelligence: (await readAfIntelligenceAccess(sessionUserId)).unlocked })

    // Every sport but the NFL: the stored player photo where the roster row has none
    // (lib/player-media/fillStoredHeadshots.ts). The NFL already carries its Sleeper headshot.
    const upperSport = String(leagueSport).toUpperCase()
    const showRecordedSeason = isDynastyFamilyLeague(league) && ['NCAAF', 'NCAAB', 'SOCCER'].includes(upperSport)
    const [portraits, resolveCrest, recordedStats] = await Promise.all([
      fillStoredHeadshots(leagueSport, unifiedRoster),
      upperSport !== 'NFL' && unifiedRoster.length ? getStoredTeamLogoResolver(upperSport) : null,
      showRecordedSeason && unifiedRoster.length
        ? loadRecordedPlayerSeasonStats(upperSport, unifiedRoster.map((player) => ({
            player_id: player.id,
            projectionKey: player.id,
            full_name: player.name,
            team_abbreviation: player.team,
          }))).catch(() => new Map<string, Record<string, unknown>>())
        : new Map<string, Record<string, unknown>>(),
    ])
    unifiedRoster = portraits.map((player) => {
      const recorded = recordedStats.get(player.id)
      return {
        ...player,
        teamLogoUrl: liveLogoOrNull(resolveCrest?.(player.team)) ?? liveLogoOrNull(player.teamLogoUrl),
        normalizedStats: recorded ? { ...player.normalizedStats, cacheStats: recorded } : player.normalizedStats,
      }
    })

    // NBA: a commissioner's position changes (lib/league-eligibility). "PG,SF" seats him at either;
    // the lineup save re-checks the same log server-side. A log that cannot be read leaves positions as listed.
    if (String(leagueSport).toUpperCase() === 'NBA' && unifiedRoster.length > 0) {
      try {
        const { loadEffectivePositionStrings } = await import('@/lib/league-eligibility/positionEligibilityStore')
        const effective = await loadEffectivePositionStrings(
          leagueId,
          unifiedRoster.map((p) => p.id),
          new Map(unifiedRoster.map((p) => [p.id, p.position ?? null])),
        )
        if (effective.size) unifiedRoster = unifiedRoster.map((p) => (effective.has(p.id) ? { ...p, position: effective.get(p.id)! } : p))
      } catch {
        // Non-fatal, like the other roster enrichments above.
      }
    }

    // College rights bucket (Option B devy slice). DevyRights has no Prisma relation
    // to DevyPlayer, so join manually by devyPlayerId. Zero rows -> null so the
    // roster tab renders no section at all; a load failure also degrades to null
    // (logged) rather than blocking the roster.
    let collegeRights: CollegeRightsViewModel | null = null
    try {
      const rightsRows = await prisma.devyRights.findMany({
        where: { leagueId, rosterId: roster.id },
        select: { id: true, devyPlayerId: true, state: true, seasonYear: true },
        orderBy: { createdAt: 'asc' },
      })
      if (rightsRows.length > 0) {
        const devyPlayers = await prisma.devyPlayer.findMany({
          where: { id: { in: [...new Set(rightsRows.map((r) => r.devyPlayerId))] } },
          select: { id: true, name: true, position: true, school: true, draftStatus: true },
        })
        collegeRights = buildCollegeRightsViewModel(rightsRows, devyPlayers)
      }
    } catch (e) {
      console.warn('[league/roster] college rights load failed', {
        leagueId,
        error: e instanceof Error ? e.message : String(e),
      })
    }

    // C2C campus lineup (lib/c2c/campusLineup.ts): native football C2C only, null everywhere else.
    // A load failure degrades to null (logged) rather than blocking the roster.
    const campus: CampusLineupView | null = await loadCampusLineupView(prisma, {
      league: { id: league.id, platform: league.platform, sport: league.sport, leagueVariant: league.leagueVariant, leagueType: league.leagueType, settings: league.settings },
      playerData: roster.playerData,
      redraftRosterId: roster.redraftRosterId ?? null,
    }).catch((e: unknown) => {
      console.warn('[league/roster] campus lineup view failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
      return null
    })

    // Daily-lineup leagues: the week day by day, for the lineup screen's day picker (null otherwise).
    let dailyLineups: DailyLineupView | null = null
    if (resolveWriteAuthority(league) === 'NATIVE' && roster.redraftRosterId) {
      const redraftRosterId = roster.redraftRosterId
      // The scoring calendar's week and year, the ones the matchup is scored under.
      dailyLineups = await prisma.redraftRoster
        .findUnique({ where: { id: redraftRosterId }, select: { season: { select: { season: true, currentWeek: true } } } })
        .then((r) =>
          r?.season
            ? loadDailyLineupView(prisma, {
                leagueId,
                redraftRosterId,
                season: r.season.season,
                week: Math.max(1, r.season.currentWeek ?? leagueWeek),
              })
            : null,
        )
        .catch((e: unknown) => {
          console.warn('[league/roster] daily lineup view failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
          return null
        })
    }

    // Dynasty taxi tenure for the lineup screen's taxi badges (lib/taxi/taxiMaxYears.ts). Native
    // dynasty-family leagues with a taxi squad only; a load failure leaves the badges off.
    let taxiTenure: TaxiTenureView | null = null
    if (
      resolveWriteAuthority(league) === 'NATIVE' &&
      isDynastyFamilyLeague(league) &&
      (slotLimits?.taxi ?? 0) > 0 &&
      unifiedRoster.length > 0
    ) {
      taxiTenure = await loadTaxiTenureView(prisma, leagueId, league.settings, unifiedRoster.map((r) => r.id)).catch((e: unknown) => {
        console.warn('[league/roster] taxi tenure failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
        return null
      })
    }

    // MLB/NHL/SOCCER prospects who have been called up (lib/devy/prospectCallUps.ts): the lineup screen flags them and
    // offers a one-tap promote off the taxi squad. Native dynasty only; a failure leaves the flag off.
    const calledUpProspects =
      resolveWriteAuthority(league) === 'NATIVE' && isDynastyFamilyLeague(league) && unifiedRoster.length > 0
        ? await loadCalledUpProspectIds(prisma, String(league.sport ?? ''), unifiedRoster.map((r) => r.id)).catch((e: unknown) => {
            console.warn('[league/roster] called-up prospects failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
            return [] as string[]
          })
        : []

    // Survivor's canonical roster already contains provider-backed player metadata. Preserve it
    // when optional normalized enrichment is unavailable or has no row for a native player.
    const nativePlayerFallback = leagueVariant === 'survivor_guillotine' && roster.redraftRosterId
      ? Object.fromEntries((await prisma.redraftRosterPlayer.findMany({
          where: { rosterId: roster.redraftRosterId, droppedAt: null, roster: { leagueId } },
          select: { playerId: true, playerName: true, position: true, team: true },
        })).map(player => [player.playerId, { id: player.playerId, name: player.playerName,
          position: player.position, team: player.team ?? '' }]))
      : undefined

    return await afJson(sessionUserId, {
      source: 'db' as const,
      rosterId: roster.id,
      taxiTenure,
      calledUpProspects,
      // Sent back with a save (`expectedLineupVersion`); see lib/roster/lineupVersion.ts.
      lineupVersion: lineupVersionOf(roster.playerData),
      dailyLineups,
      collegeRights,
      campus,
      roster: roster.playerData,
      unifiedRoster,
      nativePlayerFallback,
      faabRemaining: roster.faabRemaining,
      waiverPriority: roster.waiverPriority ?? null,
      sport: leagueSport,
      leagueVariant,
      formatType: formatType ?? null,
      slotLimits,
      starterAllowedPositions,
      rosterTemplateId,
      leagueWeek,
      maxWeek: 18,
      starterSlots,
      lineupLock: {
        locked: lockCtx.locked,
        reason: lockCtx.reason,
        policy: lockCtx.policy,
        lockedPlayerIds: lockCtx.lockedPlayerIds,
        perPlayerReasons: lockCtx.perPlayerReasons,
      },
      canEditLineup: !lockCtx.locked,
      lineupLockHelp: lockCtx.reason,
      // The save route's IR rule (`isIrEligibleStatus`) reads these flags; the lineup screen reads the
      // same rule so it only offers "Move to IR" for a player the server will accept there.
      irRules: {
        irAllowOut: league.irAllowOut,
        irAllowCovid: league.irAllowCovid,
        irAllowSuspended: league.irAllowSuspended,
        irAllowNA: league.irAllowNA,
        irAllowDNR: league.irAllowDNR,
        irAllowDoubtful: league.irAllowDoubtful,
      },
      // Lets the client label the save control ("Save shadow lineup") before the user commits,
      // rather than only correcting the story in the success toast afterwards.
      writeAuthority: buildWriteAuthorityEnvelope('lineup', league),
    })
  }

  const platformLeagueId = league.platformLeagueId
  if (!platformLeagueId) {
    return NextResponse.json({ error: 'League missing platform id' }, { status: 400 })
  }

  const [rostersRes, usersRes, leagueRes] = await Promise.all([
    fetch(`${SLEEPER}/league/${encodeURIComponent(platformLeagueId)}/rosters`, CACHE),
    fetch(`${SLEEPER}/league/${encodeURIComponent(platformLeagueId)}/users`, CACHE),
    fetch(`${SLEEPER}/league/${encodeURIComponent(platformLeagueId)}`, CACHE),
  ])

  if (!rostersRes.ok || !usersRes.ok) {
    return NextResponse.json(
      { error: 'Failed to load Sleeper league data' },
      { status: 502 },
    )
  }

  const rosters = (await rostersRes.json()) as SleeperRoster[]
  const sleeperLeagueUsers = (await usersRes.json()) as SleeperUser[]
  const sleeperLeagueMeta =
    leagueRes.ok && leagueRes.headers.get('content-type')?.includes('json')
      ? ((await leagueRes.json()) as Record<string, unknown>)
      : null

  const settingsJson = (league.settings as Record<string, unknown> | null) ?? {}
  const rosterPositionsFromDb = settingsJson.roster_positions
  const rosterPositionsFromSleeper = sleeperLeagueMeta?.roster_positions
  const rosterPositions = Array.isArray(rosterPositionsFromSleeper)
    ? (rosterPositionsFromSleeper as string[])
    : Array.isArray(rosterPositionsFromDb)
      ? (rosterPositionsFromDb as string[])
      : []

  const [profile, appUser, leagueTeam] = await Promise.all([
    prisma.userProfile.findUnique({
      where: { userId: targetUserId },
      select: { sleeperUserId: true, sleeperUsername: true },
    }),
    prisma.appUser.findUnique({
      where: { id: targetUserId },
      select: { username: true, displayName: true },
    }),
    prisma.leagueTeam.findFirst({
      where: { leagueId, claimedByUserId: targetUserId },
      select: { platformUserId: true },
    }),
  ])

  let sleeperOwnerId: string | null = profile?.sleeperUserId?.trim() || null
  if (!sleeperOwnerId) {
    sleeperOwnerId = getCachedSleeperUserId(targetUserId) ?? null
  }
  if (!sleeperOwnerId && leagueTeam?.platformUserId) {
    sleeperOwnerId = leagueTeam.platformUserId
  }
  if (!sleeperOwnerId) {
    const username =
      profile?.sleeperUsername?.trim() || appUser?.username?.trim() || null
    if (username) {
      const ures = await fetch(
        `${SLEEPER}/user/${encodeURIComponent(username)}`,
        CACHE,
      )
      if (ures.ok) {
        const u = (await ures.json()) as { user_id?: string }
        if (u?.user_id) {
          sleeperOwnerId = String(u.user_id)
          setCachedSleeperUserId(targetUserId, sleeperOwnerId)
        }
      }
    }
  }

  if (!sleeperOwnerId && Array.isArray(sleeperLeagueUsers)) {
    const fromDisplay = (appUser?.displayName ?? sessionUser.name ?? '').trim().toLowerCase()
    if (fromDisplay) {
      const match = sleeperLeagueUsers.find(
        (su) => String(su.display_name ?? '').trim().toLowerCase() === fromDisplay,
      )
      if (match?.user_id) sleeperOwnerId = String(match.user_id)
    }
  }

  if (!sleeperOwnerId && Array.isArray(sleeperLeagueUsers) && sessionUser.email) {
    const emailLocal = sessionUser.email.split('@')[0]?.toLowerCase() ?? ''
    const emailLower = sessionUser.email.toLowerCase()
    if (emailLocal) {
      const match = sleeperLeagueUsers.find((su) => {
        const dn = String(su.display_name ?? '').trim().toLowerCase()
        return dn === emailLocal || dn === emailLower
      })
      if (match?.user_id) sleeperOwnerId = String(match.user_id)
    }
  }

  const rosterList = Array.isArray(rosters) ? rosters : []
  const matched =
    sleeperOwnerId != null
      ? rosterList.find((r) => String(r.owner_id) === String(sleeperOwnerId))
      : undefined

  const users: Record<
    string,
    { display_name: string; avatar: string | null; team_name: string | null }
  > = {}
  if (Array.isArray(sleeperLeagueUsers)) {
    for (const u of sleeperLeagueUsers) {
      const oid = u.user_id != null ? String(u.user_id) : null
      if (!oid) continue
      users[oid] = {
        display_name: String(u.display_name ?? ''),
        avatar: u.avatar != null ? String(u.avatar) : null,
        team_name: teamNameFromMetadata(u.metadata),
      }
    }
  }

  const leagueWeekEarly = weekFromLeagueSettings(league.settings)
  const lockEarly = evaluateLineupLock({
    sport: String(league.sport ?? 'NFL'),
    now: new Date(),
    leagueWeek: leagueWeekEarly,
    editingWeek: leagueWeekEarly,
  })

  if (!matched) {
    return await afJson(sessionUserId, {
      source: 'sleeper' as const,
      roster: null,
      ownerId: sleeperOwnerId,
      users,
      rosterPositions,
      allRosters: rosterList,
      leagueWeek: leagueWeekEarly,
      maxWeek: 18,
      lineupLock: lockEarly,
      canEditLineup: false,
      lineupLockHelp:
        'Lineups for Sleeper leagues are managed in the Sleeper app. This view is read-only in AllFantasy.',
    })
  }

  const leagueWeek = leagueWeekEarly
  const lock = lockEarly

  const s = matched.settings ?? {}
  const rosterPayload = {
    roster_id: matched.roster_id ?? 0,
    starters: (matched.starters ?? []).map(String),
    players: (matched.players ?? []).map(String),
    reserve: (matched.reserve ?? []).map(String),
    taxi: (matched.taxi ?? []).map(String),
    picks: matched.picks ?? [],
    settings: {
      wins: Number(s.wins ?? 0),
      losses: Number(s.losses ?? 0),
      ties: Number(s.ties ?? 0),
      fpts: Number(s.fpts ?? 0),
      fpts_decimal: Number(s.fpts_decimal ?? 0),
      waiver_budget_used: Number(s.waiver_budget_used ?? 0),
      waiver_position: Number(s.waiver_position ?? 0),
    },
  }

  return await afJson(sessionUserId, {
    source: 'sleeper' as const,
    roster: rosterPayload,
    ownerId: String(matched.owner_id ?? sleeperOwnerId ?? ''),
    users,
    rosterPositions,
    leagueWeek,
    maxWeek: 18,
    lineupLock: lock,
    canEditLineup: false,
    lineupLockHelp:
      'Lineups for Sleeper leagues are managed in the Sleeper app. This view is read-only in AllFantasy.',
    // Sleeper is a SHADOW league like any other import, but this particular view is a LIVE MIRROR
    // of Sleeper's own roster rather than the AF twin, so shadow lineup editing is not offered
    // here. See `docs/league/SHADOW_LEAGUES.md` — closing that gap is follow-up work, not a
    // write-back feature.
    writeAuthority: buildWriteAuthorityEnvelope('lineup', league),
  })
}


