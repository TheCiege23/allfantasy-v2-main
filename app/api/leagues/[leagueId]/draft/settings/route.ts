import { assertCommissionerAccess, canCommissionerAct } from '@/lib/league/commissionerAccess'
import { MAX_PICK_TIMER_RULES, normalizePickTimerRules } from '@/lib/draft-order/pickTimer'
import { rookieAuctionStructureChangeError } from '@/lib/live-draft-engine/auction/rookieAuctionSettings'
import { isSeasonTournamentDraft, SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
/**
 * GET: Full draft variant settings (config + UI + session variant + orphan status for commissioner).
 * PATCH: Update draft variant settings (commissioner only). Body: config?, draftUISettings?, sessionVariant?
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import type { Prisma } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { prisma } from '@/lib/prisma'
import { validateDraftRoundsFitRoster } from '@/lib/live-draft-engine/RosterFitValidation'
import { getDraftVariantSettings, loadStartupDraftChoice, updateDraftVariantSettings } from '@/lib/draft-defaults/DraftVariantSettingsHub'
import { sanitizeRoundList } from '@/lib/draft-defaults/draftRoundList'
import { devyDraftMayListNoRounds, readStartupCollegeDraft } from '@/lib/draft-defaults/startupCollegeDraft'
import { draftFormatKeyForLeague, getSettingsTabDraftTypesForFormat, isAutoAuction, isDraftExecutionMode, isDraftTypeAllowedOnSettingsTab, leagueSettingsDraftTypeFor, type DraftExecutionMode } from '@/lib/draft-types/draftTypeRegistry'
import { CURRENT_TEAMS } from '@/lib/leagues/leagueTeamLifecycle'
import { validateLeagueSettings } from '@/lib/league-settings-validation'
import { getDraftOrderModeAndLotteryConfig, setDraftOrderModeAndLotteryConfig } from '@/lib/draft-lottery/lotteryConfigStorage'
import { getOrphanRosterIdsForLeague } from '@/lib/orphan-ai-manager/orphanRosterResolver'
import { buildApiResponse, parseCommissionerAiManagers } from '@/lib/commissioner-ai-draft-manager'
import type { SlotOrderEntry } from '@/lib/live-draft-engine/types'
import { getRecentAuditEntries } from '@/lib/orphan-ai-manager/OrphanAIManagerService'
import { getProviderStatus } from '@/lib/provider-config'
import { notifyOrphanAiManagerAssigned } from '@/lib/draft-notifications'
import { supportsIdpLeagueSport } from '@/lib/sport-scope'
import { triggerDraftPoolPrewarmBackground } from '@/lib/draft-room/ensureDraftPoolReady'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { hasAfCommissionerPlan } from '@/lib/entitlements/afCommissionerPlan'
import { readLeagueDraftPlaylist } from '@/lib/draft-room/draftPlaylistRead'
import { getComputedDraftRounds } from '@/lib/draft/computedDraftRounds'
import { markDraftRoundsManual } from '@/lib/draft/syncDraftRoundsToRoster'
import { slowDraftPauseAllowed, validateDraftTimerSeconds } from '@/lib/draft/draftSettingsPolicy'
import { classifySeconds } from '@/lib/draft/timer-presets'
import { syncDraftSessionFromLeagueSettings } from '@/lib/league/league-settings-draft-sync'
import { copyLeagueDraftTimeToTournament } from '@/lib/tournament/divisions/leagueDraftTimeToTournament'
import { publishRuleChangesEvent } from '@/lib/league-rules-explainer/publishRuleChanges'
import { logAction } from '@/server/services/auditService'
import { legacyDraftLotteryRestriction } from '@/lib/draft-lottery/dynastyYearGuard'

export const dynamic = 'force-dynamic'

function parseSlotOrder(value: unknown): SlotOrderEntry[] {
  if (!Array.isArray(value)) return []

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []

    const record = entry as Record<string, unknown>
    if (typeof record.slot !== 'number' || typeof record.rosterId !== 'string' || typeof record.displayName !== 'string') {
      return []
    }

    return [{
      slot: record.slot,
      rosterId: record.rosterId,
      displayName: record.displayName,
      platformUserId: typeof record.platformUserId === 'string' ? record.platformUserId : undefined,
    }]
  })
}

/** AF Commissioner plan — the one shared check (lib/entitlements/afCommissionerPlan.ts). */
function hasAfCommissionerSub(userId: string): Promise<boolean> {
  return hasAfCommissionerPlan({ id: userId })
}

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

type DraftOrderTeamSlot = { position: number; teamId: string | null; teamName: string | null; ownerName: string | null; avatarUrl: string | null; isEmpty: boolean }

/**
 * The draft order as the settings panel lists it: the saved `LeagueSettings.draftOrderSlots` when
 * present (names refreshed from the live team rows), else the current teams, then empty seats up to
 * the league size.
 */
async function loadDraftOrderTeams(leagueId: string, savedSlots: unknown, leagueSize: number | null): Promise<DraftOrderTeamSlot[]> {
  const teams = await prisma.leagueTeam.findMany({
    where: { leagueId, ...CURRENT_TEAMS },
    select: { id: true, teamName: true, ownerName: true, avatarUrl: true },
    orderBy: { externalId: 'asc' },
  })
  const byId = new Map(teams.map((t) => [t.id, t]))
  const out: DraftOrderTeamSlot[] = []
  const used = new Set<string>()
  if (Array.isArray(savedSlots)) {
    const sorted = [...savedSlots]
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .sort((a, b) => Number(a.slot ?? 0) - Number(b.slot ?? 0))
    for (const row of sorted) {
      const ownerId = typeof row.ownerId === 'string' ? row.ownerId : null
      const team = ownerId ? byId.get(ownerId) : undefined
      if (team && !used.has(team.id)) {
        used.add(team.id)
        out.push({ position: out.length + 1, teamId: team.id, teamName: team.teamName ?? null, ownerName: team.ownerName ?? null, avatarUrl: team.avatarUrl ?? null, isEmpty: false })
      }
    }
  }
  for (const t of teams) {
    if (used.has(t.id)) continue
    out.push({ position: out.length + 1, teamId: t.id, teamName: t.teamName ?? null, ownerName: t.ownerName ?? null, avatarUrl: t.avatarUrl ?? null, isEmpty: false })
  }
  const size = typeof leagueSize === 'number' && leagueSize > 0 ? leagueSize : out.length
  while (out.length < size) out.push({ position: out.length + 1, teamId: null, teamName: null, ownerName: null, avatarUrl: null, isEmpty: true })
  return out
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  try {
    const [variant, commissioner, league, idpRosterSummary, orderModeAndLottery] = await Promise.all([
      getDraftVariantSettings(leagueId),
      canCommissionerAct(leagueId, userId, 'view'),
      prisma.league.findUnique({
        where: { id: leagueId },
        select: {
          sport: true, leagueVariant: true, timezone: true,
          leagueType: true, isDynasty: true, platform: true, survivorMode: true, guillotineMode: true,
        },
      }),
      (async () => {
        const { isIdpLeague, getRosterDefaultsForIdpLeague, getIdpLeagueConfig } = await import('@/lib/idp')
        if (!(await isIdpLeague(leagueId))) return null
        const [def, idpConfig] = await Promise.all([
          getRosterDefaultsForIdpLeague(leagueId),
          getIdpLeagueConfig(leagueId),
        ])
        if (!def) return null
        return {
          starterSlots: def.starter_slots,
          benchSlots: def.bench_slots,
          scoringPreset: idpConfig?.scoringPreset ?? 'balanced',
          positionMode: idpConfig?.positionMode ?? 'standard',
        }
      })(),
      getDraftOrderModeAndLotteryConfig(leagueId),
    ])
    const lotteryRestriction = await legacyDraftLotteryRestriction(leagueId)
    const providerStatus = getProviderStatus()

    const [lsRow, leagueMeta, draftSessionStatus, computedRounds, viewerHasSub, draftPlaylist, startupDrafts] = await Promise.all([
      prisma.leagueSettings.findUnique({
        where: { leagueId },
        select: {
          draftDateUtc: true, autostart: true, slowDraftPause: true, slowPauseFrom: true,
          slowPauseUntil: true, cpuAutoPick: true, draftOrderSlots: true, draftOrderLocked: true,
        },
      }),
      prisma.league.findUnique({ where: { id: leagueId }, select: { leagueSize: true } }),
      prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, select: { status: true } }),
      getComputedDraftRounds(leagueId).catch(() => null),
      commissioner ? hasAfCommissionerSub(userId) : Promise.resolve(false),
      // The commissioner's draft playlist rides on this poll so a change reaches every member's room (2026-11-17).
      // undefined on a failed read: the key is left out and the room keeps what it has.
      readLeagueDraftPlaylist(leagueId).catch(() => undefined),
      // Devy / C2C before the startup draft: two drafts or one, and how long each choice is. No other league reads anything here.
      variant.sessionVariant?.startupDraftMode ? loadStartupDraftChoice(leagueId).catch(() => null) : null,
    ])
    const teams = await loadDraftOrderTeams(leagueId, lsRow?.draftOrderSlots ?? null, leagueMeta?.leagueSize ?? null).catch(() => [])

    let orphanStatus: { orphanRosterIds: string[]; recentActions: Array<{ action: string; createdAt: string; reason: string | null }> } | null = null
    let commissionerAiDraft: ReturnType<typeof buildApiResponse> | null = null
    /*
     * Which teams Chimmy manages, for every member's room — not only the commissioner's. Each open
     * room asks for a Chimmy-managed team's pick when it comes on the clock
     * (`/draft/chimmy-manager-pick`), so it needs to know which teams those are. Roster ids only:
     * the styles and trade rules stay commissioner-only, below.
     */
    const chimmyManagedRosterIds = await prisma.draftSession
      .findFirst({
        where: { leagueId },
        orderBy: CURRENT_DRAFT_SESSION_ORDER,
        select: { commissionerAiManagers: true },
      })
      .then((row) =>
        parseCommissionerAiManagers(row?.commissionerAiManagers)
          .assignments.filter((a) => a.active)
          .map((a) => a.rosterId),
      )
      .catch(() => [] as string[])
    if (commissioner) {
      const [orphanRosterIds, recentLogs, dsAi] = await Promise.all([
        getOrphanRosterIdsForLeague(leagueId),
        getRecentAuditEntries(leagueId, { limit: 10 }),
        prisma.draftSession.findFirst({
          where: { leagueId },
          orderBy: CURRENT_DRAFT_SESSION_ORDER,
          select: { commissionerAiManagers: true, slotOrder: true },
        }),
      ])
      orphanStatus = {
        orphanRosterIds,
        recentActions: recentLogs.map((l) => ({
          rosterId: l.rosterId,
          action: l.action,
          createdAt: l.createdAt.toISOString(),
          reason: l.reason,
        })),
      }
      if (dsAi) {
        commissionerAiDraft = buildApiResponse(
          parseCommissionerAiManagers(dsAi.commissionerAiManagers),
          parseSlotOrder(dsAi.slotOrder)
        )
      }
    }

    const res = NextResponse.json({
      config: variant.config ? { ...variant.config, leagueSize: variant.leagueSize } : null,
      draftUISettings: variant.draftUISettings,
      isCommissioner: !!commissioner,
      variantSettings: variant,
      sessionVariant: variant.sessionVariant ?? null,
      sessionPreDraft: variant.sessionPreDraft ?? false,
      orphanStatus,
      chimmyManagedRosterIds,
      draftPlaylist,
      orphanAiProviderAvailable: providerStatus.anyAi,
      orphanDrafterEffectiveMode:
        variant.draftUISettings.orphanDrafterMode === 'ai' && !providerStatus.anyAi
          ? 'cpu'
          : variant.draftUISettings.orphanDrafterMode,
      formatType:
        league?.sport &&
        supportsIdpLeagueSport(league.sport) &&
        (league?.leagueVariant === 'IDP' || league?.leagueVariant === 'DYNASTY_IDP' || league?.leagueVariant === 'idp')
          ? 'IDP'
          : undefined,
      idpRosterSummary: idpRosterSummary ? { starterSlots: idpRosterSummary.starterSlots, benchSlots: idpRosterSummary.benchSlots } : undefined,
      idpScoringPreset: (idpRosterSummary as { scoringPreset?: string } | null)?.scoringPreset ?? undefined,
      idpPositionMode: (idpRosterSummary as { positionMode?: string } | null)?.positionMode ?? undefined,
      draftOrderMode: orderModeAndLottery?.draftOrderMode ?? 'randomize',
      lotteryRestriction,
      lotteryConfig: orderModeAndLottery?.lotteryConfig ?? null,
      lotteryLastSeed: orderModeAndLottery?.lotteryLastSeed ?? null,
      lotteryLastRunAt: orderModeAndLottery?.lotteryLastRunAt ?? null,
      commissionerAiDraft,
      // Commissioner Draft tab (components/league-settings/DraftSettingsCommissionerPanel).
      teams,
      draftStatus: draftSessionStatus?.status ?? 'pre_draft',
      draftDate: lsRow?.draftDateUtc?.toISOString() ?? null,
      // The draft date/time inputs are wall-clock in THIS zone, not the viewer's browser zone.
      timezone: league?.timezone || 'America/New_York',
      autostartEnabled: lsRow?.autostart ?? false,
      // What `startsAtScheduledTimeRegardlessOfAutostart` needs: the panel hides the Autostart toggle
      // for leagues whose scheduled draft starts at its time whatever the toggle says.
      scheduledStartLeague: league
        ? {
            sport: league.sport, leagueType: league.leagueType, isDynasty: league.isDynasty,
            platform: league.platform, survivorMode: league.survivorMode,
            guillotineMode: league.guillotineMode, leagueVariant: league.leagueVariant,
          }
        : null,
      slowDraftPauseEnabled: lsRow?.slowDraftPause ?? (variant.draftUISettings.timerMode === 'overnight_pause'),
      slowDraftPauseFrom: lsRow?.slowPauseFrom ?? variant.draftUISettings.slowDraftPauseWindow?.start ?? null,
      slowDraftPauseTo: lsRow?.slowPauseUntil ?? variant.draftUISettings.slowDraftPauseWindow?.end ?? null,
      cpuAutoPickEnabled: lsRow?.cpuAutoPick ?? (variant.config?.autopick_behavior !== 'skip'),
      draftOrderLocked: lsRow?.draftOrderLocked ?? false,
      computedRounds,
      startupDrafts,
      hasAfCommissionerSub: viewerHasSub,
    })
    res.headers.set('Cache-Control', 'private, max-age=30, stale-while-revalidate=60')
    return res
  } catch (e) {
    console.error('[draft/settings GET]', e)
    return NextResponse.json({ error: 'Failed to load draft settings' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  try {
    await assertCommissionerAccess(leagueId, userId, 'league')
  } catch {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  if (await isSeasonTournamentDraft(leagueId)) return NextResponse.json({ error: SEASON_DRAFT_MUTATION_BLOCKED, code: 'TOURNAMENT_RULES_FROZEN' }, { status: 409 })

  const body = await req.json().catch(() => ({}))

  if (body.draft_order_mode === 'weighted_lottery') {
    const lotteryRestriction = await legacyDraftLotteryRestriction(leagueId)
    if (lotteryRestriction) return NextResponse.json({ error: lotteryRestriction }, { status: 403 })
  }

  // Resolve league format for draft-type validation so format-specific ids
  // (devy_snake, c2c_auction, salary_cap → auction, etc.) are accepted here
  // the same way they are on the dedicated settings/draft endpoint.
  const leagueForFormat = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { leagueType: true, leagueVariant: true, sport: true, timezone: true, leagueSize: true },
  })

  // AF Commissioner gates: custom pick timers, a manual round count. Resolved once, lazily.
  let subCache: boolean | null = null
  const viewerHasSub = async () => (subCache ??= await hasAfCommissionerSub(userId))
  let currentVariantCache: Awaited<ReturnType<typeof getDraftVariantSettings>> | null = null
  const currentVariant = async () => (currentVariantCache ??= await getDraftVariantSettings(leagueId))

  const configPatch: Record<string, unknown> = {}
  let roundsManual: boolean | null = null
  if (typeof body.draft_type === 'string' && body.draft_type.trim().length > 0) {
    const normalizedDraftType = body.draft_type.trim().toLowerCase()
    const formatKey = draftFormatKeyForLeague(leagueForFormat)
    if (isDraftTypeAllowedOnSettingsTab(formatKey, normalizedDraftType)) {
      configPatch.draft_type = normalizedDraftType
    } else if (normalizedDraftType !== ((await currentVariant()).config?.draft_type ?? 'snake')) {
      // Refused, not dropped: this used to answer "saved" and change nothing. The type the draft already has
      // is let through as a no-op, because the Draft tab sends it with every save: a devy league reads back
      // as plain `snake`, and a Guilly league made before linear was dropped still holds `linear`.
      return NextResponse.json(
        {
          error: `Draft type "${normalizedDraftType}" is not available in this league.`,
          code: 'DRAFT_TYPE_NOT_ALLOWED',
          allowed: getSettingsTabDraftTypesForFormat(formatKey),
        },
        { status: 400 },
      )
    }
  }
  /*
   * 🛑 A SAVE THAT DOES NOT CHANGE THE ROUND COUNT LEAVES IT ALONE. The Draft tab used to send the
   * roster-computed count with every save, and this branch gave anyone without AF Commissioner that
   * count, so saving the timer or the reversal round turned an 18-round draft into 21 with no word
   * (best ball audit 2026-12-03, item I). The panel now sends `rounds` only when the commissioner
   * changed it. Any caller that sends the count the draft already has gets a no-op here, override
   * flag included: an unrelated save must not mark a manual override either.
   */
  const savedRoundsBefore = typeof body.rounds === 'number' ? (await currentVariant()).config?.rounds : undefined
  if (typeof body.rounds === 'number' && !(typeof savedRoundsBefore === 'number' && Math.round(body.rounds) === savedRoundsBefore)) {
    let rounds = Math.round(body.rounds)
    // Rounds = draftable roster spots (IR excluded; taxi/devy counted for dynasty/devy/C2C/salary
    // cap). Only an AF Commissioner may override it; anyone else gets the computed count.
    const computed = await getComputedDraftRounds(leagueId).catch(() => null)
    if (!(await viewerHasSub()) && computed) rounds = computed.rounds
    const roundsError = await validateDraftRoundsFitRoster(leagueId, rounds)
    if (roundsError) return NextResponse.json({ error: roundsError }, { status: 400 })
    configPatch.rounds = rounds
    // Remember whether this is a deliberate override, so a later ROSTER change knows whether to
    // carry the draft along with it (lib/draft/syncDraftRoundsToRoster.ts).
    roundsManual = computed ? rounds !== computed.rounds : null
  }
  if (body.timer_seconds === null) configPatch.timer_seconds = null
  else if (body.timer_seconds !== undefined) {
    const timer = validateDraftTimerSeconds(body.timer_seconds, {
      allowCustom: await viewerHasSub(),
      currentSeconds: (await currentVariant()).config?.timer_seconds ?? null,
    })
    if (!timer.ok) return NextResponse.json({ error: timer.error, code: timer.code }, { status: 400 })
    configPatch.timer_seconds = timer.seconds
  }
  if (body.slow_timer_seconds !== undefined) configPatch.slow_timer_seconds = body.slow_timer_seconds
  if (typeof body.pick_order_rules === 'string') configPatch.pick_order_rules = body.pick_order_rules
  if (typeof body.snake_or_linear === 'string') configPatch.snake_or_linear = body.snake_or_linear
  // 3RR applies only to snake; ignore or clear when draft is linear/auction
  if (typeof body.third_round_reversal === 'boolean') {
    const draftType = body.draft_type ?? configPatch.draft_type
    const snakeOrLinear = body.snake_or_linear ?? body.pick_order_rules ?? configPatch.snake_or_linear ?? configPatch.pick_order_rules
    const isSnake = draftType !== 'auction' && (snakeOrLinear === 'snake' || snakeOrLinear == null)
    configPatch.third_round_reversal = isSnake ? body.third_round_reversal : false
  }
  // The clock by round (owner, 2026-11-29): `timer_rules: [{ fromRound: 5, seconds: 600 }]` — 10 minutes from round 5.
  // [] or null clears them. An entry that is not a round from 2..rounds with a positive clock is refused, not dropped.
  if (body.timer_rules !== undefined) {
    const raw = body.timer_rules == null ? [] : body.timer_rules
    const rounds = Number(configPatch.rounds ?? (await currentVariant()).config?.rounds ?? 15)
    const rules = normalizePickTimerRules(raw, Math.max(1, rounds))
    if (!Array.isArray(raw) || rules.length !== raw.length) {
      return NextResponse.json(
        { error: `Each timer change needs a round from 2 to ${Math.max(2, rounds)}, a clock longer than 0 seconds, and its own round (at most ${MAX_PICK_TIMER_RULES}).`, code: 'INVALID_TIMER_RULES' },
        { status: 400 },
      )
    }
    configPatch.timer_rules = rules
  }
  // Reversal at any round (owner, 2026-11-29): 3 is 3RR, 7 is 7RR; null turns reversal off. Snake only, 2..rounds.
  let reversalRoundPatch: number | null | undefined = undefined
  if (body.reversal_round !== undefined) {
    const draftType = body.draft_type ?? configPatch.draft_type ?? (await currentVariant()).config?.draft_type
    const snakeOrLinear = body.snake_or_linear ?? body.pick_order_rules ?? configPatch.snake_or_linear ?? configPatch.pick_order_rules
    const isSnake = draftType !== 'auction' && draftType !== 'linear' && (snakeOrLinear === 'snake' || snakeOrLinear == null)
    if (body.reversal_round === null || !isSnake) {
      reversalRoundPatch = null
    } else {
      const n = Number(body.reversal_round)
      const rounds = Number(configPatch.rounds ?? (await currentVariant()).config?.rounds ?? 15)
      if (!Number.isInteger(n) || n < 2 || n > Math.max(2, rounds)) {
        return NextResponse.json({ error: `The reversal round must be a round from 2 to ${Math.max(2, rounds)}.`, code: 'INVALID_REVERSAL_ROUND' }, { status: 400 })
      }
      reversalRoundPatch = n
    }
    configPatch.reversal_round = reversalRoundPatch
    configPatch.third_round_reversal = reversalRoundPatch != null
  }
  if (typeof body.autopick_behavior === 'string') configPatch.autopick_behavior = body.autopick_behavior
  if (body.queue_size_limit !== undefined) configPatch.queue_size_limit = body.queue_size_limit
  if (typeof body.pre_draft_ranking_source === 'string') configPatch.pre_draft_ranking_source = body.pre_draft_ranking_source
  if (typeof body.roster_fill_order === 'string') configPatch.roster_fill_order = body.roster_fill_order
  if (typeof body.position_filter_behavior === 'string') configPatch.position_filter_behavior = body.position_filter_behavior

  const uiPatch: Record<string, unknown> = {}
  if (typeof body.tradedPickColorModeEnabled === 'boolean') uiPatch.tradedPickColorModeEnabled = body.tradedPickColorModeEnabled
  if (typeof body.tradedPickOwnerNameRedEnabled === 'boolean') uiPatch.tradedPickOwnerNameRedEnabled = body.tradedPickOwnerNameRedEnabled
  if (typeof body.aiAdpEnabled === 'boolean') uiPatch.aiAdpEnabled = body.aiAdpEnabled
  if (typeof body.aiQueueReorderEnabled === 'boolean') uiPatch.aiQueueReorderEnabled = body.aiQueueReorderEnabled
  if (typeof body.orphanTeamAiManagerEnabled === 'boolean') uiPatch.orphanTeamAiManagerEnabled = body.orphanTeamAiManagerEnabled
  if (body.orphanDrafterMode === 'cpu' || body.orphanDrafterMode === 'ai') uiPatch.orphanDrafterMode = body.orphanDrafterMode
  if (typeof body.liveDraftChatSyncEnabled === 'boolean') uiPatch.liveDraftChatSyncEnabled = body.liveDraftChatSyncEnabled
  if (typeof body.draftOrderRandomizationEnabled === 'boolean') uiPatch.draftOrderRandomizationEnabled = body.draftOrderRandomizationEnabled
  if (typeof body.pickTradeEnabled === 'boolean') uiPatch.pickTradeEnabled = body.pickTradeEnabled
  if (typeof body.auctionAutoNominationEnabled === 'boolean') uiPatch.auctionAutoNominationEnabled = body.auctionAutoNominationEnabled
  if (typeof body.importEnabled === 'boolean') uiPatch.importEnabled = body.importEnabled
  if (typeof body.autoPickEnabled === 'boolean') uiPatch.autoPickEnabled = body.autoPickEnabled
  if (['per_pick', 'soft_pause', 'overnight_pause', 'none'].includes(body.timerMode)) uiPatch.timerMode = body.timerMode
  if (typeof body.commissionerForceAutoPickEnabled === 'boolean') uiPatch.commissionerForceAutoPickEnabled = body.commissionerForceAutoPickEnabled
  if (typeof body.commissionerPauseControlsEnabled === 'boolean') uiPatch.commissionerPauseControlsEnabled = body.commissionerPauseControlsEnabled
  // The draft room's two Round 1 switches. The room sent them and nothing here took them, so the save answered
  // ok with the old value and the pick reveal could never be turned off.
  if (typeof body.roundOnePickAnnouncementEnabled === 'boolean')
    uiPatch.roundOnePickAnnouncementEnabled = body.roundOnePickAnnouncementEnabled
  if (typeof body.roundOneHeyGenHighlightEnabled === 'boolean')
    uiPatch.roundOneHeyGenHighlightEnabled = body.roundOneHeyGenHighlightEnabled
  if (typeof body.allowPicksDuringOvernightPause === 'boolean')
    uiPatch.allowPicksDuringOvernightPause = body.allowPicksDuringOvernightPause
  if (typeof body.guillotineAutoHeyGenEnabled === 'boolean')
    uiPatch.guillotineAutoHeyGenEnabled = body.guillotineAutoHeyGenEnabled
  if (typeof body.survivorFinaleAutoHeyGenEnabled === 'boolean')
    uiPatch.survivorFinaleAutoHeyGenEnabled = body.survivorFinaleAutoHeyGenEnabled
  if (body.slowDraftPauseWindow !== undefined) {
    const w = body.slowDraftPauseWindow
    if (w == null || (typeof w === 'object' && typeof w.start === 'string' && typeof w.end === 'string' && typeof w.timezone === 'string')) {
      uiPatch.slowDraftPauseWindow = w
    }
  }

  // Commissioner Draft tab fields that live on the LeagueSettings row (draft date, autostart, CPU
  // auto-pick, slow-draft overnight pause). The panel used to send these and nothing stored them.
  const lsPatch: Prisma.LeagueSettingsUpdateInput = {}
  const lsSyncKeys = new Set<string>()
  if (body.draftDate !== undefined) {
    if (body.draftDate === null || body.draftDate === '') lsPatch.draftDateUtc = null
    else {
      const d = new Date(String(body.draftDate))
      if (Number.isNaN(d.getTime())) return NextResponse.json({ error: 'Invalid draft date' }, { status: 400 })
      lsPatch.draftDateUtc = d
    }
  }
  if (typeof body.autostart === 'boolean') lsPatch.autostart = body.autostart
  if (typeof body.cpuAutoPick === 'boolean') {
    lsPatch.cpuAutoPick = body.cpuAutoPick
    lsSyncKeys.add('cpuAutoPick')
  }
  if (typeof configPatch.rounds === 'number') lsPatch.rounds = configPatch.rounds as number
  // One draft type: the LeagueSettings copy follows the Draft tab (lib/draft-types/draftTypeRegistry.ts).
  if (configPatch.draft_type !== undefined || configPatch.third_round_reversal !== undefined) {
    const current = (await currentVariant()).config
    const type = String(configPatch.draft_type ?? current?.draft_type ?? 'snake')
    const reversal = (configPatch.third_round_reversal ?? current?.third_round_reversal ?? false) === true
    lsPatch.draftType = leagueSettingsDraftTypeFor(type, reversal)
  }
  if (typeof configPatch.timer_seconds === 'number') {
    const { preset, customSeconds } = classifySeconds(configPatch.timer_seconds as number)
    lsPatch.pickTimerPreset = preset
    lsPatch.pickTimerCustomValue = customSeconds
  }
  for (const k of ['slowDraftPauseFrom', 'slowDraftPauseTo'] as const) {
    if (body[k] !== undefined && body[k] !== null && !HHMM_RE.test(String(body[k]))) {
      return NextResponse.json({ error: 'Pause window times must be HH:MM' }, { status: 400 })
    }
  }
  if (typeof body.slowDraftPauseEnabled === 'boolean') {
    const effectiveTimer =
      typeof configPatch.timer_seconds === 'number'
        ? (configPatch.timer_seconds as number)
        : ((await currentVariant()).config?.timer_seconds ?? null)
    // The overnight pause exists only for a slow draft (≥ 30 min per pick).
    const pauseOn = body.slowDraftPauseEnabled && slowDraftPauseAllowed(effectiveTimer)
    const from = typeof body.slowDraftPauseFrom === 'string' ? body.slowDraftPauseFrom : '21:00'
    const to = typeof body.slowDraftPauseTo === 'string' ? body.slowDraftPauseTo : '09:00'
    lsPatch.slowDraftPause = pauseOn
    lsPatch.slowPauseFrom = from
    lsPatch.slowPauseUntil = to
    if (pauseOn) {
      uiPatch.timerMode = 'overnight_pause'
      uiPatch.slowDraftPauseWindow = { start: from, end: to, timezone: leagueForFormat?.timezone ?? 'America/New_York' }
      // Sleeper semantics: during the window the CLOCK stops, but managers may still pick.
      uiPatch.allowPicksDuringOvernightPause = true
    } else if ((await currentVariant()).draftUISettings.timerMode === 'overnight_pause') {
      uiPatch.timerMode = 'per_pick'
    }
  } else if (uiPatch.timerMode !== undefined) {
    // The draft room's "Timer mode" menu sends the mode alone. The clock stops only when the league also has pause
    // hours, so "Overnight pause" chosen there saved, showed as on, and the clock ran all night.
    const saved = (await currentVariant()).draftUISettings
    const wasOvernight = saved.timerMode === 'overnight_pause'
    if (uiPatch.timerMode === 'overnight_pause') {
      const effectiveTimer =
        typeof configPatch.timer_seconds === 'number'
          ? (configPatch.timer_seconds as number)
          : ((await currentVariant()).config?.timer_seconds ?? null)
      if (!slowDraftPauseAllowed(effectiveTimer)) {
        if (!wasOvernight) {
          return NextResponse.json({ error: 'Overnight pause is only for slow drafts (30 minutes or more per pick).' }, { status: 400 })
        }
      } else if (uiPatch.slowDraftPauseWindow == null) {
        const from = saved.slowDraftPauseWindow?.start || '21:00'
        const to = saved.slowDraftPauseWindow?.end || '09:00'
        if (!wasOvernight || !saved.slowDraftPauseWindow?.start || !saved.slowDraftPauseWindow?.end) {
          uiPatch.slowDraftPauseWindow = {
            start: from,
            end: to,
            timezone: saved.slowDraftPauseWindow?.timezone || leagueForFormat?.timezone || 'America/New_York',
          }
          // As League Settings saves it: the clock stops, managers may still pick.
          if (typeof body.allowPicksDuringOvernightPause !== 'boolean') uiPatch.allowPicksDuringOvernightPause = true
          lsPatch.slowDraftPause = true
          lsPatch.slowPauseFrom = from
          lsPatch.slowPauseUntil = to
        }
      }
    } else if (wasOvernight) {
      // League Settings reads its own copy of the switch: turned off here, it must read off there.
      lsPatch.slowDraftPause = false
    }
  }

  // Slice 1 — typed DraftSession flag patch.
  const sessionFlagsPatch: Record<string, unknown> = {}
  if (typeof body.thirdRoundReversal === 'boolean') {
    sessionFlagsPatch.thirdRoundReversal = body.thirdRoundReversal
  }
  if (reversalRoundPatch !== undefined) {
    sessionFlagsPatch.reversalRound = reversalRoundPatch
    sessionFlagsPatch.thirdRoundReversal = reversalRoundPatch != null
  }
  if (
    body.onClockTradeTimerBehavior === 'inherit_remaining' ||
    body.onClockTradeTimerBehavior === 'reset_timer'
  ) {
    sessionFlagsPatch.onClockTradeTimerBehavior = body.onClockTradeTimerBehavior
  }
  if (typeof body.inDraftPlayerTradesEnabled === 'boolean') {
    sessionFlagsPatch.inDraftPlayerTradesEnabled = body.inDraftPlayerTradesEnabled
  }
  if (typeof body.customRankingsEnabled === 'boolean') {
    sessionFlagsPatch.customRankingsEnabled = body.customRankingsEnabled
  }

  const sessionVariantPatch: Record<string, unknown> = {}
  if (body.sessionVariant && typeof body.sessionVariant === 'object') {
    const sv = body.sessionVariant
    if (sv.keeperConfig !== undefined) sessionVariantPatch.keeperConfig = sv.keeperConfig
    if (sv.devyConfig !== undefined) sessionVariantPatch.devyConfig = sv.devyConfig
    if (sv.c2cConfig !== undefined) sessionVariantPatch.c2cConfig = sv.c2cConfig
    if (sv.auctionBudgetPerTeam !== undefined) sessionVariantPatch.auctionBudgetPerTeam = sv.auctionBudgetPerTeam
    // Devy / C2C: two startup drafts or one merged draft (lib/draft-defaults/startupCollegeDraft.ts).
    if (sv.startupDraftMode === 'separate' || sv.startupDraftMode === 'merged') sessionVariantPatch.startupDraftMode = sv.startupDraftMode
  }

  let orderModePatch: { draftOrderMode?: string; lotteryConfig?: Record<string, unknown> } | null = null
  if (['randomize', 'manual', 'weighted_lottery'].includes(body.draft_order_mode)) {
    orderModePatch = { draftOrderMode: body.draft_order_mode }
  }
  if (body.lotteryConfig && typeof body.lotteryConfig === 'object') {
    orderModePatch = orderModePatch ?? {}
    orderModePatch.lotteryConfig = body.lotteryConfig as Record<string, unknown>
  }

  // Handle randomize: assign rosters to draft slots randomly
  let randomizedSlotOrder: SlotOrderEntry[] | null = null
  let draftOrderSlotsForSave: Array<{ slot: number; ownerId: string; ownerName: string; avatarUrl: string | null }> | null = null
  if (body.randomize === true) {
    try {
      const [teams, draftSession] = await Promise.all([
        // Randomizing the draft order must not deal a slot to a franchise that left the provider.
        prisma.leagueTeam.findMany({
          where: { leagueId, ...CURRENT_TEAMS },
          select: { externalId: true, teamName: true, ownerName: true, platformUserId: true, id: true, avatarUrl: true },
        }),
        prisma.draftSession.findFirst({
          where: { leagueId },
          orderBy: CURRENT_DRAFT_SESSION_ORDER,
          select: { teamCount: true },
        }),
      ])

      if (teams.length > 0 && draftSession) {
        // Shuffle teams randomly
        const shuffled = [...teams].sort(() => Math.random() - 0.5)

        // Create slotOrder entries for draftSession
        randomizedSlotOrder = shuffled.map((team, index) => ({
          slot: index + 1,
          rosterId: team.externalId,
          displayName: team.ownerName || team.teamName || `Team ${index + 1}`,
          platformUserId: team.platformUserId || undefined,
        }))

        // Create draftOrderSlots for league settings
        draftOrderSlotsForSave = shuffled.map((team, index) => ({
          slot: index + 1,
          ownerId: team.id,
          ownerName: team.ownerName || team.teamName || `Team ${index + 1}`,
          avatarUrl: team.avatarUrl || null,
        }))
      }
    } catch (e) {
      console.error('[draft/settings] randomize failed:', e)
    }
  }

  /*
   * Live / offline / auto (best ball audit 2026-12-03, item E). The Draft tab is the one production screen
   * that changes it after create. It is the draft room's own key (`draft_execution_mode`, read by
   * DraftUISettingsResolver), and LeagueSettings.aiAutoPick follows it the way create sets it. The "CPU auto
   * pick" toggle is a different setting (a manager whose clock runs out) and is not touched here.
   */
  let executionModeChange: DraftExecutionMode | null = null
  if (body.executionMode !== undefined) {
    if (!isDraftExecutionMode(body.executionMode)) return NextResponse.json({ error: 'Invalid draft mode' }, { status: 400 })
    if (body.executionMode !== (await currentVariant()).draftUISettings.executionMode) executionModeChange = body.executionMode
  }
  // 🛑 Never save an auto auction: it never drafts (lib/draft-types/draftTypeRegistry.ts `isAutoAuction`). Only a
  // save that CHANGES the type or the mode is judged, so a league already stuck that way can still save other
  // settings while the commissioner fixes it.
  if (executionModeChange || configPatch.draft_type !== undefined) {
    const before = await currentVariant()
    const typeChanged = configPatch.draft_type !== undefined && configPatch.draft_type !== before.config?.draft_type
    const typeAfter = String(configPatch.draft_type ?? before.config?.draft_type ?? 'snake')
    if ((executionModeChange || typeChanged) && isAutoAuction(typeAfter, executionModeChange ?? before.draftUISettings.executionMode)) {
      return NextResponse.json(
        { error: 'An auction can\'t run on Auto: the CPU picks, and nobody bids. Choose Live or Offline, or a snake or linear draft.', code: 'AUTO_AUCTION_UNSUPPORTED' },
        { status: 400 },
      )
    }
  }
  if (executionModeChange) {
    uiPatch.executionMode = executionModeChange
    lsPatch.aiAutoPick = executionModeChange === 'auto'
    lsSyncKeys.add('aiAutoPick')
  }

  const hasConfig = Object.keys(configPatch).length > 0
  const hasUI = Object.keys(uiPatch).length > 0
  const hasSessionVariant = Object.keys(sessionVariantPatch).length > 0
  const hasOrderMode = orderModePatch !== null
  const hasSessionFlags = Object.keys(sessionFlagsPatch).length > 0
  const hasLeagueSettings = Object.keys(lsPatch).length > 0

  /** Live snake/linear drafts: never accept structural/config/order/sessionVariant mutations from settings PATCH while actively drafting (in_progress). Allow changes when paused. Room modal only sends UI prefs. */
  const draftSessionRow = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true, draftModeLabel: true, draftType: true, rounds: true, auctionBudgetPerTeam: true, devyConfig: true },
  })
  const rookieAuctionProblem = rookieAuctionStructureChangeError(draftSessionRow, { draftType: configPatch.draft_type, rounds: configPatch.rounds, auctionBudgetPerTeam: sessionVariantPatch.auctionBudgetPerTeam })
  if (rookieAuctionProblem) return NextResponse.json({ error: rookieAuctionProblem, code: 'ROOKIE_AUCTION_STRUCTURE_LOCKED' }, { status: 409 })
  // The mode is chosen before the draft. Switching mid-draft would hand a live room to the CPU, or shut the
  // room on managers who are picking, with no warning.
  if (executionModeChange && draftSessionRow && draftSessionRow.status !== 'pre_draft') {
    return NextResponse.json({ error: 'The draft has started, so its mode can\'t change now.', code: 'DRAFT_MODE_LOCKED' }, { status: 409 })
  }
  const isActiveDraft =
    draftSessionRow &&
    draftSessionRow.status === 'in_progress'
  if (
    isActiveDraft &&
    (hasConfig || hasSessionVariant || hasOrderMode)
  ) {
    return NextResponse.json(
      {
        error:
          'Structural draft settings cannot be changed while the draft is in progress. Pause the draft or finish editing from League settings if your league allows it.',
        code: 'LIVE_DRAFT_STRUCTURAL_LOCKED',
      },
      { status: 409 },
    )
  }

  const orphanManagerSettingTouched =
    Object.prototype.hasOwnProperty.call(uiPatch, 'orphanTeamAiManagerEnabled') ||
    Object.prototype.hasOwnProperty.call(uiPatch, 'orphanDrafterMode')

  if (!hasConfig && !hasUI && !hasSessionVariant && !hasOrderMode && !hasSessionFlags && !hasLeagueSettings) {
    const current = await getDraftVariantSettings(leagueId)
    return NextResponse.json({
      ok: true,
      config: current.config ? { ...current.config, leagueSize: current.leagueSize } : null,
      draftUISettings: current.draftUISettings,
      variantSettings: current,
    })
  }

  const current = await getDraftVariantSettings(leagueId)
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { settings: true },
  })
  const leagueSettings = (league?.settings ?? {}) as Record<string, unknown>
  // Devy / C2C college rounds are normalised HERE, against the draft's round count, before the
  // validator runs — so its "at least one round" rule judges the list that will actually be stored,
  // not the raw body (`[0]` or `["x"]` is non-empty and stores as `[]`). Same normaliser as the draft
  // room's devy / C2C config PATCHes: lib/draft-defaults/draftRoundList.ts.
  const draftRoundCount = typeof configPatch.rounds === 'number' ? configPatch.rounds : current.config?.rounds
  // 🛑 No `devyRounds` takes any player in any round; an EMPTY list makes every round pro-only. The screens post both as
  // `[]`, so a draft that may list none is saved with no list unless the save names a round.
  let devyAnyRound = devyDraftMayListNoRounds(
    { format: draftFormatKeyForLeague(leagueForFormat), sport: leagueForFormat?.sport },
    draftSessionRow?.devyConfig,
  )
  if (sessionVariantPatch.devyConfig && typeof sessionVariantPatch.devyConfig === 'object') {
    const d = sessionVariantPatch.devyConfig as { enabled?: unknown; devyRounds?: unknown }
    const enabled = Boolean(d.enabled)
    const namesRounds = enabled && Array.isArray(d.devyRounds) && d.devyRounds.length > 0
    devyAnyRound = devyAnyRound && !namesRounds
    sessionVariantPatch.devyConfig = devyAnyRound ? { enabled } : { enabled, devyRounds: sanitizeRoundList(d.devyRounds, draftRoundCount) }
  }
  if (sessionVariantPatch.c2cConfig && typeof sessionVariantPatch.c2cConfig === 'object') {
    const c = sessionVariantPatch.c2cConfig as { enabled?: unknown; collegeRounds?: unknown }
    sessionVariantPatch.c2cConfig = { enabled: Boolean(c.enabled), collegeRounds: sanitizeRoundList(c.collegeRounds, draftRoundCount) }
  }
  // A Devy or C2C startup's college seats come from its roster, which its plan records. Without this every save of this
  // screen, the switch between one draft and two included, was refused in a two-draft league (its pro draft lists no
  // college round) and in every C2C league (creation writes no `c2c_college_roster_size`).
  const startupPlan = readStartupCollegeDraft(leagueSettings)
  const effectiveForValidation: Record<string, unknown> = {
    league_type: leagueSettings.league_type,
    league_variant: leagueSettings.league_variant ?? null,
    roster_mode: leagueSettings.roster_mode ?? null,
    draft_type: configPatch.draft_type ?? current.config?.draft_type ?? leagueSettings.draft_type,
    auction_budget_per_team: sessionVariantPatch.auctionBudgetPerTeam ?? current.sessionVariant?.auctionBudgetPerTeam ?? leagueSettings.auction_budget_per_team,
    devyConfig: sessionVariantPatch.devyConfig ?? current.sessionVariant?.devyConfig ?? leagueSettings.devyConfig,
    c2cConfig: sessionVariantPatch.c2cConfig ?? current.sessionVariant?.c2cConfig ?? leagueSettings.c2cConfig,
    college_draft_separate: startupPlan?.mode === 'separate' && startupPlan.status === 'pending',
    devy_any_round: devyAnyRound,
    devy_slots: leagueSettings.devy_slots ?? leagueSettings.devySlots ?? startupPlan?.collegeRounds ?? null,
    c2c_college_roster_size:
      leagueSettings.c2c_college_roster_size ??
      leagueSettings.c2cCollegeRosterSize ??
      startupPlan?.collegeRounds ??
      null,
  }
  const validation = validateLeagueSettings(effectiveForValidation)
  if (!validation.valid) {
    return NextResponse.json(
      { error: validation.errors[0] ?? 'Invalid draft configuration', errors: validation.errors },
      { status: 400 }
    )
  }

  // The draft rules as members read them, before the writes — for the "What changed" card. Loaded
  // lazily and best-effort (lib/league-rules-explainer/loadDraftRules.ts): it never fails the save.
  const draftRules = await import('@/lib/league-rules-explainer/loadDraftRules').catch(() => null)
  const draftRulesBefore = draftRules ? await draftRules.loadDraftRulesSafe(leagueId) : null
  // The rookie lottery's own settings, only when this save writes them (the same keys the lottery
  // config PUT diffs). Not suppressed by a completed draft: they govern the NEXT draw.
  const lotteryRulesBefore = draftRules && orderModePatch?.lotteryConfig ? await draftRules.loadRookieLotteryRulesSafe(leagueId) : null

  try {
    if (hasOrderMode && orderModePatch) {
      await setDraftOrderModeAndLotteryConfig(leagueId, {
        ...(orderModePatch.draftOrderMode && { draftOrderMode: orderModePatch.draftOrderMode as 'randomize' | 'manual' | 'weighted_lottery' }),
        ...(orderModePatch.lotteryConfig && { lotteryConfig: orderModePatch.lotteryConfig as any }),
      })
    }

    // Update draft session with randomized slot order if needed
    if (randomizedSlotOrder && randomizedSlotOrder.length > 0) {
      // Keyed on the row read above rather than on `leagueId`, which is no longer unique.
      // Absent session still throws, as the previous `update({ where: { leagueId } })` did.
      if (!draftSessionRow) throw new Error('No draft session for this league to order')
      await Promise.all([
        prisma.draftSession.update({
          where: { id: draftSessionRow.id },
          data: { slotOrder: randomizedSlotOrder as unknown as Prisma.InputJsonValue },
        }),
        // Also save to league settings so it persists in the UI
        draftOrderSlotsForSave
          ? prisma.leagueSettings.upsert({
              where: { leagueId },
              create: {
                leagueId,
                draftOrderSlots: draftOrderSlotsForSave as unknown as Prisma.InputJsonValue,
              },
              update: {
                draftOrderSlots: draftOrderSlotsForSave as unknown as Prisma.InputJsonValue,
              },
            })
          : Promise.resolve(),
      ])
    }

    let draftTimeToNotify: Date | null = null
    if (hasLeagueSettings) {
      const priorDraftTime = body.draftDate !== undefined
        ? (await prisma.leagueSettings.findUnique({ where: { leagueId }, select: { draftDateUtc: true } }))?.draftDateUtc ?? null
        : null
      const lsRow = await prisma.leagueSettings.upsert({
        where: { leagueId },
        create: { leagueId, ...(lsPatch as unknown as Omit<Prisma.LeagueSettingsUncheckedCreateInput, 'leagueId'>) },
        update: lsPatch,
      })
      if (lsSyncKeys.size > 0) {
        await syncDraftSessionFromLeagueSettings(leagueId, lsRow, leagueForFormat?.leagueSize ?? 0, lsSyncKeys).catch((e) =>
          console.warn('[draft/settings PATCH] league-settings sync', e),
        )
      }
      // A tournament conference league's new draft time goes back onto the tournament's record for it.
      if (body.draftDate !== undefined) {
        if (lsRow.draftDateUtc && lsRow.draftDateUtc.getTime() !== priorDraftTime?.getTime()) draftTimeToNotify = lsRow.draftDateUtc
        await copyLeagueDraftTimeToTournament(leagueId, lsRow.draftDateUtc ?? null, userId).catch((e) =>
          console.warn('[draft/settings PATCH] tournament draft time copy-back', e instanceof Error ? e.message : 'unknown error'),
        )
      }
    }

    const updated = await updateDraftVariantSettings(leagueId, {
      ...(hasConfig ? { config: configPatch as any } : {}),
      ...(hasUI ? { draftUISettings: uiPatch as any } : {}),
      ...(hasSessionVariant ? { sessionVariant: sessionVariantPatch as any } : {}),
      ...(hasSessionFlags ? { sessionFlags: sessionFlagsPatch as any } : {}),
    })
    if (draftTimeToNotify) {
      const { notifyDraftTimeSet } = await import('@/lib/draft-notifications')
      await notifyDraftTimeSet(leagueId, draftTimeToNotify).catch((e) => console.error('[draft/settings] time notification failed', e))
    }
    // After the settings write above, which rewrites League.settings wholesale.
    if (roundsManual !== null) {
      await markDraftRoundsManual(leagueId, roundsManual).catch((e) =>
        console.warn('[draft/settings PATCH] rounds override flag', e instanceof Error ? e.message : 'unknown error'),
      )
    }
    // Published silently (no push / email): the league home's "What changed" card is how members hear.
    await publishRuleChangesEvent({
      leagueId,
      actorUserId: userId,
      section: 'draft',
      changes: draftRules
        ? [
            ...draftRules.draftRuleChanges(draftRulesBefore, await draftRules.loadDraftRulesSafe(leagueId)),
            ...(lotteryRulesBefore ? draftRules.rookieLotteryRuleChanges(lotteryRulesBefore, await draftRules.loadRookieLotteryRulesSafe(leagueId)) : []),
          ]
        : [],
    })
    // The league log's "Changed the draft settings" (lib/league-log/leagueLog.ts): the "What changed" card above
    // fades, and a draft change is exactly the kind of commissioner action the league must be able to look up.
    await logAction({
      leagueId,
      userId,
      actionType: 'settings_patch',
      entityType: 'league',
      entityId: leagueId,
      metadata: { section: 'draft', source: 'draft-settings', updatedFields: Object.keys(body).filter((k) => k !== 'leagueId').slice(0, 40) },
    }).catch(() => {})
    if (orphanManagerSettingTouched) {
      const orphanModeChanged = current.draftUISettings.orphanDrafterMode !== updated.draftUISettings.orphanDrafterMode
      const orphanEnabledChanged =
        current.draftUISettings.orphanTeamAiManagerEnabled !== updated.draftUISettings.orphanTeamAiManagerEnabled
      if (orphanModeChanged || orphanEnabledChanged) {
        void notifyOrphanAiManagerAssigned(leagueId).catch(() => {})
      }
    }
    const orderModeAndLottery = await getDraftOrderModeAndLotteryConfig(leagueId)
    triggerDraftPoolPrewarmBackground(leagueId)

    // Fetch team details for response if randomized
    let teamsForResponse: Array<{
      position: number
      teamName: string | null
      ownerName: string | null
      avatarUrl: string | null
      isEmpty: boolean
    }> = []
    if (randomizedSlotOrder && randomizedSlotOrder.length > 0) {
      const teamDetails = await prisma.leagueTeam.findMany({
        where: { leagueId },
        select: { externalId: true, teamName: true, ownerName: true },
      })
      teamsForResponse = randomizedSlotOrder.map((entry) => {
        const team = teamDetails.find((t) => t.externalId === entry.rosterId)
        return {
          position: entry.slot,
          teamName: team?.teamName ?? null,
          ownerName: team?.ownerName ?? entry.displayName ?? null,
          avatarUrl: null,
          isEmpty: !team,
        }
      })
    }

    return NextResponse.json({
      ok: true,
      config: updated.config ? { ...updated.config, leagueSize: updated.leagueSize } : null,
      draftUISettings: updated.draftUISettings,
      variantSettings: updated,
      draftOrderMode: orderModeAndLottery.draftOrderMode,
      lotteryConfig: orderModeAndLottery.lotteryConfig,
      lotteryLastSeed: orderModeAndLottery.lotteryLastSeed,
      lotteryLastRunAt: orderModeAndLottery.lotteryLastRunAt,
      teams: teamsForResponse,
    })
  } catch (e) {
    const code = (e as Error & { code?: string })?.code
    if (code === 'THIRD_ROUND_REVERSAL_LOCKED' || code === 'ROOKIE_AUCTION_STRUCTURE_LOCKED') {
      return NextResponse.json(
        { error: (e as Error).message, code },
        { status: 409 },
      )
    }
    console.error('[draft/settings PATCH]', e)
    return NextResponse.json({ error: (e as Error).message ?? 'Failed to update settings' }, { status: 500 })
  }
}
