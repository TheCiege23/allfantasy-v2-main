import { ANNUAL_C2C_DRAFT } from './annualC2CDraft'
import { syncDraftProgressPointer } from '@/lib/live-draft-engine/draftProgressPointer'
import { visibleLots } from './draftInventory'
import { enqueueFinalization } from './finalizationJob'
import { nativeBoard } from './validateFinalBoard'
import { isOfflineDraft } from '@/lib/live-draft-engine/offlineDraft'
import { listAutoDraftRosterIds } from './instantAutopick'
import { zombieRenewalDraftReadiness } from '@/lib/zombie/zombieRenewalDraftReadiness'
import { completeSeasonDraftWithOutcome } from '@/lib/tournament/seasonDraftCompletion'
import { attachSurvivorTribeBadges } from '@/lib/survivor/survivorDraftTribeBadges'
import { isPlaceholderSeatName, OPEN_SEAT_LABEL } from '@/lib/draft-room/seatLabel'
import { isSeasonTournamentDraft, SEASON_DRAFT_MUTATION_BLOCKED } from '@/lib/tournament/seasonDraftMutationGate'
import { controlSeasonDraft } from '@/lib/tournament/seasonDraftControls'
import { loadSeasonDraftContext } from '@/lib/tournament/seasonDraftRuntime'
import { seasonSetupBlocked } from '@/lib/tournament/seasonNativeContract'
import { hasSeasonDraftRelease } from '@/lib/tournament/seasonDraftReleaseGate'
/**
 * Draft session: get or create, build snapshot for client, start/pause/complete.
 */

import { Prisma, type LeagueSettings } from '@prisma/client'
import { updateSessionWithArchive, recordArchiveEvent } from '@/lib/draft-archive/events'
import { prisma } from '@/lib/prisma'
import { getPlatformEvents, EVENT } from '@/lib/events'
import { logAction } from '@/server/services/auditService'
import { applyDraftingLifecycleOnDraftResetInTransaction, ensureDraftingLifecycleForActiveSession } from '@/server/services/leagueLifecycleService'
import { getDraftConfigForLeague } from '@/lib/draft-defaults/DraftRoomConfigResolver'
import { resolveCurrentOnTheClock } from './CurrentOnTheClockResolver'
import { isDraftPickRowEmpty, resolveNextOpenPickOverall } from './draftPickEmpty'
import { applyTradedOwnerToCurrentPick } from './PickOwnershipResolver'
import { computeTimerStateWithPauseWindow, isInsidePauseWindow, resolveOvernightClockWrite } from './DraftTimerService'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { getViewerAutopickPreference } from './LiveDraftAutopickPreferenceService'
import { getCurrentUserRosterIdForLeague } from './auth'
import { buildApiResponse, parseCommissionerAiManagers } from '@/lib/commissioner-ai-draft-manager'
import { formatPickLabel } from './DraftOrderService'
import { getManagerColorBySeed } from '@/lib/draft-room'
import { collegeRoundsOfSession, loadSchoolCrestForPicks } from '@/lib/draft-room/draftPickSchoolCrests'
import {
  getAuctionStateFromSession,
  getBudgetsFromSession,
  getAuctionConfigFromSession,
} from './auction/AuctionEngine'
import type { DraftSessionSnapshot, DraftPickSnapshot, SlotOrderEntry, TradedPickRecord, AuctionSessionSnapshot, KeeperSessionSnapshot, DevySessionSnapshot, C2CSessionSnapshot } from './types'
import { auctionPickCost } from '@/lib/salary-cap/contractTerms'
import { buildKeeperLocks } from './keeper/KeeperDraftOrder'
import { auctionKeeperSpotsByRoster } from '@/lib/keeper/auctionKeeperCost'
import { auctionBoardOf, auctionSeatSidesView } from './auction/auctionSeatSides'
import { loadAuctionSeatSides } from './auction/auctionSeatSidesData'
import type { KeeperConfig, KeeperSelection } from './keeper/types'
import { buildRosterIdResolver, draftOrderSlotsToSlotOrder } from '@/lib/league/league-settings-draft-sync'
import { pickTimerSecondsFromLeagueSettings } from '@/lib/league/league-settings-pick-timer'
import { resolveRookieDraftSlotOrderForLeague } from '@/lib/draft/resolveRookieDraftSlotOrderForLeague'
import { ENGAGEMENT } from '@/lib/analytics/eventNames'
import { recordProductEvent } from '@/lib/analytics/recordAnalyticsEvent'
import { withControlLock } from '@/lib/draft/draftLock'
import { normalizePickTimerRules, pickClockSecondsForOverall, pickClockSecondsForRound } from '@/lib/draft-order/pickTimer'

/**
 * Seconds on the clock for the pick now due (step 4b: the clock can change by round, lib/draft-order/pickTimer.ts).
 * A draft with no rules — every draft before this — returns the base clock without a query. An auction's clock is a
 * bid timer, not a pick clock, so rules never touch it.
 */
async function clockForCurrentPick(
  session: { id: string; draftType: string; teamCount: number; rounds: number; timerRules?: unknown },
  baseSeconds: number | null,
): Promise<number | null> {
  if (session.draftType === 'auction' || normalizePickTimerRules(session.timerRules).length === 0) return baseSeconds
  const picks = await prisma.draftPick.findMany({
    where: { sessionId: session.id },
    select: { overall: true, playerName: true, position: true, pickMetadata: true },
  })
  const overall = resolveNextOpenPickOverall(picks, session.teamCount * session.rounds) ?? 1
  return pickClockSecondsForOverall(baseSeconds, session.timerRules, overall, session.teamCount)
}
import { logStructured } from '@/lib/logging/structured'
import { resolveWeightedLotterySlotOrderForLeague } from '@/lib/draft/resolve-draft-context'
import { parseDispersalPoolConfig } from '@/lib/live-draft-engine/SpecialtyDraftPoolValidation'
import { DRAFT_ROSTER_CONFIGURATION_CLIENT_MESSAGE } from '@/lib/league/roster-configuration-gate-error'
import { getEffectiveLeagueRosterTemplate } from '@/lib/league/getEffectiveLeagueRosterTemplate'
import { COMPLETED_DRAFT_SESSION_STATUS, CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { CUSTOM_TIMER_MAX_SECONDS } from '@/lib/draft/draftSettingsPolicy'
import { isPlainStartupDraftLabel } from '@/lib/taxi/startupTaxiRounds'
import { loadStartupTaxiRounds } from '@/lib/taxi/loadStartupTaxiRounds'
import {
  buildSleeperUserToRosterIdMap,
  remapSleeperMirrorPickRosterIds,
  rosterImportedName,
  slotOrderFromMirroredPicks,
  slotOrderHasMissingRosters,
} from '@/lib/draft/sleeperMirrorRosterIds'

/** `pickMetadata.adpAtPick` when it is a positive number (recorded at pick time since #2475). */
function adpAtPickFromMetadata(meta: unknown): number | null {
  if (!meta || typeof meta !== 'object') return null
  const v = (meta as { adpAtPick?: unknown }).adpAtPick
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

/** `pickMetadata.autopick.reason`: why the clock picked this player, when it did. */
function autoPickReasonFromMetadata(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null
  const auto = (meta as { autopick?: unknown }).autopick
  const reason = auto && typeof auto === 'object' ? (auto as { reason?: unknown }).reason : null
  return typeof reason === 'string' && reason.trim() ? reason.trim() : null
}

/**
 * Same rules as session creation: LeagueSettings pick timer wins when present; else draft config + UI slow-draft mode.
 * Returns null for untimed drafts (`timerMode === 'none'`) or when no positive timer can be resolved.
 */
export function computeEffectivePickTimerSeconds(
  leagueSettings: { pickTimerPreset: string; pickTimerCustomValue: number | null } | null | undefined,
  config: Awaited<ReturnType<typeof getDraftConfigForLeague>>,
  uiSettings: Awaited<ReturnType<typeof getDraftUISettingsForLeague>>,
): number | null {
  if (uiSettings.timerMode === 'none') {
    return null
  }

  const configuredBase =
    config?.timer_seconds != null && Number.isFinite(Number(config.timer_seconds))
      ? Math.round(Number(config.timer_seconds))
      : null
  const configuredSlow =
    config?.slow_timer_seconds != null && Number.isFinite(Number(config.slow_timer_seconds))
      ? Math.round(Number(config.slow_timer_seconds))
      : null

  const slowTimerSeconds =
    configuredSlow ??
    (configuredBase != null ? Math.max(3600, configuredBase) : null)

  let timerSeconds: number | null =
    // Soft pause stops the clock; it does not change its length.
    uiSettings.timerMode === 'overnight_pause' ? slowTimerSeconds : configuredBase

  if (leagueSettings) {
    timerSeconds = pickTimerSecondsFromLeagueSettings(
      leagueSettings.pickTimerPreset,
      leagueSettings.pickTimerCustomValue,
    )
  }

  if (timerSeconds == null || !Number.isFinite(timerSeconds)) return null
  const rounded = Math.round(Number(timerSeconds))
  if (!Number.isFinite(rounded) || rounded <= 0) return null
  return rounded
}

/**
 * Reconcile a stopped clock: persist frozen pick seconds while inside the overnight window or while Soft pause is
 * on; restore timerEndAt after. The room's snapshot runs this on every read, so the clock a pick just armed is
 * frozen again within a second.
 */
export async function reconcileOvernightDraftTimerForLeague(leagueId: string, now: Date = new Date()): Promise<void> {
  if (await isSeasonTournamentDraft(leagueId)) return
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
  })
  if (!session || session.status !== 'in_progress' || session.draftType === 'auction') return

  const ui = await getDraftUISettingsForLeague(leagueId)
  const window =
    ui.timerMode === 'overnight_pause' && ui.slowDraftPauseWindow?.start && ui.slowDraftPauseWindow?.end
      ? ui.slowDraftPauseWindow
      : null

  /*
   * 🛑 SOFT PAUSE NEVER STOPPED THE CLOCK (2026-12-27). It only kept an expired clock from auto-picking, so the
   * room counted down to 0:00 and sat there reading "expired" at a manager who had been told the draft was paused.
   * It freezes now, exactly as the overnight window does: resolveOvernightClockWrite is the one rule for both.
   */
  const softPause = ui.timerMode === 'soft_pause'
  const write = resolveOvernightClockWrite({
    clockStopped: softPause || (window ? isInsidePauseWindow(now, window) : false),
    noTimer: ui.timerMode === 'none',
    frozenSeconds: session.overnightFrozenPickSeconds,
    timerEndAt: session.timerEndAt,
    now,
  })
  if (!write) return
  await updateSessionWithArchive(session, {
      overnightFrozenPickSeconds: write.overnightFrozenPickSeconds,
      timerEndAt: write.timerEndAt,
      version: { increment: 1 },
  }, write.event, softPause ? { softPause: true } : { overnight: true })
}

function isCompleteSlotOrder(order: unknown, teamCount: number): boolean {
  if (!Array.isArray(order) || teamCount < 1) return false
  const slots = new Set<number>()
  for (const raw of order) {
    if (!raw || typeof raw !== 'object') return false
    const e = raw as SlotOrderEntry
    const slot = e.slot
    if (typeof slot !== 'number' || slot < 1 || slot > teamCount) return false
    if (slots.has(slot)) return false
    slots.add(slot)
    const rid = e.rosterId
    if (typeof rid !== 'string' || rid.length === 0) return false
  }
  return slots.size === teamCount
}

/**
 * Build slot order from league rosters/teams, settings, and lottery — same rules as new session creation.
 * Used when repairing sessions with missing or corrupt `slotOrder` (resolves current pick / draft UI).
 */
export async function buildSlotOrderForLeague(leagueId: string): Promise<SlotOrderEntry[]> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    include: {
      rosters: { orderBy: { createdAt: 'asc' } },
      teams: true,
      leagueSettings: true,
      leagueEntrySlots: { select: { slotNumber: true, rosterId: true } },
    },
  })
  if (!league) return []

  const teamCount = league.leagueSize ?? 12
  const ls = league.leagueSettings
  const resolveRosterId = buildRosterIdResolver(league.rosters ?? [], league.teams ?? [])
  // A roster's own team, found by the roster — never by position. Two unordered lists zipped by
  // index labelled slots with other managers' names.
  const teamForRoster = new Map<string, (typeof league.teams)[number]>()
  for (const team of league.teams ?? []) {
    const rosterId = resolveRosterId(team.id)
    if (rosterId && !teamForRoster.has(rosterId)) teamForRoster.set(rosterId, team)
  }
  // Seat order: the league's entry slots when it has them (a native league writes one per seat
  // at create), then creation order.
  const seatOf = new Map<string, number>()
  for (const entry of league.leagueEntrySlots ?? []) {
    if (entry.rosterId) seatOf.set(entry.rosterId, entry.slotNumber)
  }
  const fromSettings = ls ? draftOrderSlotsToSlotOrder(ls.draftOrderSlots, teamCount, resolveRosterId) : []
  // The commissioner's saved order first, set by hand or drawn. It used to count only when it filled every seat, so in
  // a league still missing a team it was saved, shown on the settings screen, and then replaced by the seat order.
  const savedSlotOf = new Map(fromSettings.map((s) => [s.rosterId, s.slot]))
  const place = (of: ReadonlyMap<string, number>, rosterId: string) => of.get(rosterId) ?? Number.MAX_SAFE_INTEGER
  const rosters = [...(league.rosters ?? [])].sort(
    (a, b) => place(savedSlotOf, a.id) - place(savedSlotOf, b.id) || place(seatOf, a.id) - place(seatOf, b.id),
  )
  const labelFor = (rosterId: string, index: number) => {
    const team = teamForRoster.get(rosterId)
    return team?.ownerName || team?.teamName || `Team ${index + 1}`
  }

  // Slice 5: at league creation we typically have 1 real roster (the commissioner)
  // but teamCount of 12. Old behavior fell straight through to all-placeholder,
  // which discarded the commissioner's real rosterId. Now we prefer real rosters
  // for the first N slots, then pad the remainder with `placeholder-N` so the
  // Slice 4.5 materializer can fill the rest later without overwriting slot 1.
  // 🛑 A slot's `rosterId` must be a ROSTER id — the pick authority checks `Roster.id`. This used
  // to seat `LeagueTeam.id`s whenever a league had more teams than rosters, which put nobody on
  // the clock.
  let slotOrder: SlotOrderEntry[] = []
  if (rosters.length >= teamCount) {
    slotOrder = rosters.slice(0, teamCount).map((r, i) => ({
      slot: i + 1,
      rosterId: r.id,
      displayName: labelFor(r.id, i),
    }))
  } else {
    // Partial: seat every real roster first, then pad empty slots with placeholders.
    for (let i = 0; i < rosters.length && i < teamCount; i++) {
      slotOrder.push({
        slot: i + 1,
        rosterId: rosters[i].id,
        displayName: labelFor(rosters[i].id, i),
      })
    }
    for (let i = slotOrder.length; i < teamCount; i++) {
      slotOrder.push({
        slot: i + 1,
        rosterId: `placeholder-${i + 1}`,
        displayName: `Team ${i + 1}`,
      })
    }
  }

  let manualSlotOrderApplied = false
  if (fromSettings.length >= teamCount && isCompleteSlotOrder(fromSettings, teamCount)) {
    slotOrder = fromSettings as SlotOrderEntry[]
    manualSlotOrderApplied = true
  }

  // Auto rookie-draft order (worst-to-first / reverse-max-PF), when a
  // commissioner has enabled it and no manual slot order already overrides
  // it. Lives in League.settings.rookie_draft_order, a different field from
  // LeagueSettings.draftOrderSlots handled above.
  if (!manualSlotOrderApplied) {
    const rookieSlotOrder = await resolveRookieDraftSlotOrderForLeague(leagueId).catch(() => null)
    if (rookieSlotOrder && rookieSlotOrder.length > 0 && isCompleteSlotOrder(rookieSlotOrder, teamCount)) {
      slotOrder = rookieSlotOrder
    }
  }

  const lotterySlotOrder = await resolveWeightedLotterySlotOrderForLeague(leagueId).catch(() => null)
  if (lotterySlotOrder && lotterySlotOrder.length > 0 && isCompleteSlotOrder(lotterySlotOrder, teamCount)) {
    slotOrder = lotterySlotOrder
  }

  return slotOrder
}

/**
 * 🛑 A COMPLETE ORDER CAN STILL BE A DEAD ONE. `isCompleteSlotOrder` checks shape only — N slots,
 * N non-empty ids — so an order whose rosters were all deleted by a re-import passes it and is
 * never repaired. Measured 2026-11-17: every mirrored KBI draft had 16 of 16 seat ids pointing at
 * rosters that no longer exist, every header read "Unknown", and nothing on the board matched
 * the viewer's team.
 *
 * Repaired from data already in Postgres, never a provider call (this runs on the snapshot path):
 *   - a Sleeper-mirrored draft is re-seated from its own picks (`slotOrderFromMirroredPicks`), which
 *     only answers when every slot resolves to a distinct live roster;
 *   - a native draft is rebuilt by `buildSlotOrderForLeague`, and only before any pick is made,
 *     because picks already on the board were attributed against the old seats.
 * Anything it cannot resolve completely is left exactly as it was.
 */
async function repairSlotOrderSeatingDeletedRosters(
  leagueId: string,
  session: { id: string; slotOrder: unknown; teamCount: number; status: string; version: number; sleeperDraftId?: string | null },
): Promise<void> {
  // Cheap check first: this runs on every snapshot, and playerData is only needed when something is wrong.
  const liveIds = await prisma.roster.findMany({ where: { leagueId }, select: { id: true } })
  const rosterIdSet = new Set(liveIds.map((r) => r.id))
  if (!slotOrderHasMissingRosters(session.slotOrder, rosterIdSet)) return

  let next: SlotOrderEntry[] | null = null
  if (session.sleeperDraftId) {
    const [rosters, picks] = await Promise.all([
      prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, playerData: true } }),
      prisma.draftPick.findMany({
        where: { sessionId: session.id },
        select: { slot: true, rosterId: true, source: true, displayName: true },
      }),
    ])
    const nameById = new Map(rosters.map((r) => [r.id, rosterImportedName(r)]))
    next = slotOrderFromMirroredPicks({
      teamCount: session.teamCount,
      picks,
      sleeperUserToRosterId: buildSleeperUserToRosterIdMap(rosters),
      nameForRoster: (id) => nameById.get(id) ?? null,
    })
  } else if (session.status === 'pre_draft') {
    const rebuilt = await buildSlotOrderForLeague(leagueId)
    next = isCompleteSlotOrder(rebuilt, session.teamCount) ? rebuilt : null
  }
  if (!next || slotOrderHasMissingRosters(next, rosterIdSet)) return

  // Version-guarded: a concurrent writer (lottery, commissioner, the mirror) wins, and this simply no-ops.
  await prisma.draftSession.updateMany({
    where: { id: session.id, version: session.version },
    data: { slotOrder: next as unknown as Prisma.InputJsonValue, version: { increment: 1 } },
  })
}

async function repairDraftSessionSlotOrderIfNeeded(leagueId: string): Promise<void> {
  if (await isSeasonTournamentDraft(leagueId)) return
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (!session) return
  const teamCount = session.teamCount
  if (isCompleteSlotOrder(session.slotOrder, teamCount)) {
    // Never a reason for a snapshot to fail: on any error the room renders the order it has.
    try {
      await repairSlotOrderSeatingDeletedRosters(leagueId, session)
    } catch (err) {
      console.warn('[draft] slot order repair skipped', err instanceof Error ? err.message : String(err))
    }
    return
  }

  // Weighted lottery (dynasty rookie): apply stored lottery order first — do not replace with roster-based order.
  const lotteryOrder = await resolveWeightedLotterySlotOrderForLeague(leagueId).catch(() => null)
  if (lotteryOrder && isCompleteSlotOrder(lotteryOrder, teamCount)) {
    await prisma.draftSession.update({
      where: { id: session.id },
      data: {
        slotOrder: lotteryOrder as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
    })
    return
  }

  const slotOrder = await buildSlotOrderForLeague(leagueId)
  if (!isCompleteSlotOrder(slotOrder, teamCount)) return

  await prisma.draftSession.update({
    where: { id: session.id },
    data: {
      slotOrder: slotOrder as unknown as Prisma.InputJsonValue,
      version: { increment: 1 },
    },
  })
}

/**
 * The session's draft type and 3RR flag when it is created from `LeagueSettings.draftType`. Shared
 * with the rules popup (lib/league-rules-explainer/loadDraftRules.ts), which describes a draft that
 * has no session yet exactly as this will create it.
 */
export function sessionDraftTypeFromLeagueSettings(dt: string | null | undefined): { draftType: string; thirdRoundReversal: boolean } {
  if (dt === '3rd_reversal') return { draftType: 'snake', thirdRoundReversal: true }
  if (dt === 'auction') return { draftType: 'auction', thirdRoundReversal: false }
  if (dt === 'linear') return { draftType: 'linear', thirdRoundReversal: false }
  return { draftType: 'snake', thirdRoundReversal: false }
}

export async function getOrCreateDraftSession(leagueId: string): Promise<{
  session: { id: string; leagueId: string; status: string; slotOrder: unknown; teamCount: number; rounds: number; draftType: string; thirdRoundReversal: boolean; reversalRound?: number | null; timerSeconds: number | null; timerEndAt: Date | null; pausedRemainingSeconds: number | null; version: number; updatedAt: Date }
  created: boolean
}> {
  let session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (session) {
    return { session: session as any, created: false }
  }

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    include: { rosters: true, teams: true, leagueSettings: true },
  })
  if (!league) throw new Error('League not found')
  if (seasonSetupBlocked(league.settings)) throw new Error(SEASON_DRAFT_MUTATION_BLOCKED)

  const board = await firstDraftBoard(leagueId, league)
  const slotOrder = await buildSlotOrderForLeague(leagueId)

  session = await (prisma as any).draftSession.create({
    data: {
      leagueId,
      sportType: league.sport ?? null,
      status: 'pre_draft',
      teamCount: league.leagueSize ?? 12,
      ...board,
      slotOrder: slotOrder as any,
    },
  })
  return { session: session as any, created: true }
}

/**
 * The board a league's first draft is set up with, from its saved draft settings: type, rounds, clock and room rules.
 * A renewal uses it too, for a league that switched here with no draft on file (offseason/renewRedraftLeague.ts).
 */
export async function firstDraftBoard(
  leagueId: string,
  league: { leagueVariant: string | null; settings: unknown; leagueSettings: LeagueSettings | null },
) {
  const [config, uiSettings] = await Promise.all([
    getDraftConfigForLeague(leagueId),
    getDraftUISettingsForLeague(leagueId),
  ])
  let rounds = config?.rounds ?? 15
  let draftType = (config?.draft_type ?? 'snake') as string
  let thirdRoundReversal = config?.third_round_reversal ?? false
  const ls = league.leagueSettings
  const timerSeconds = computeEffectivePickTimerSeconds(ls, config, uiSettings)
  let aiAutoPick = false
  let cpuAutoPick = true
  let playerPool = 'all'
  let alphabeticalSort = false
  if (ls) {
    rounds = Math.max(1, Math.min(50, ls.rounds))
    ;({ draftType, thirdRoundReversal } = sessionDraftTypeFromLeagueSettings(ls.draftType))
    aiAutoPick = ls.aiAutoPick
    cpuAutoPick = ls.cpuAutoPick
    playerPool = ls.playerPool
    alphabeticalSort = ls.alphabeticalSort
  }

  if (league.leagueVariant === 'survivor_guillotine') {
    const settings = league.settings as { draft_rounds?: unknown; survivorGuillotine?: { rosterExpansionState?: unknown } } | null
    const configuredRounds = Number(settings?.draft_rounds)
    if (settings?.survivorGuillotine?.rosterExpansionState && Number.isInteger(configuredRounds) && configuredRounds >= 1 && configuredRounds <= 50) rounds = configuredRounds
  }

  return {
    draftType,
    rounds,
    thirdRoundReversal,
    // Reversal at any round (step 4b): only meaningful on a snake with reversal on.
    reversalRound: draftType === 'snake' && thirdRoundReversal ? (config?.reversal_round ?? null) : null,
    timerSeconds,
    // The clock by round (step 4b): League.settings.draft_timer_rules; [] = the base clock every round.
    timerRules: normalizePickTimerRules(config?.timer_rules, rounds) as unknown as Prisma.InputJsonValue,
    aiAutoPick,
    cpuAutoPick,
    playerPool,
    alphabeticalSort,
  }
}

export async function getDraftSessionByLeague(leagueId: string) {
  return prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'asc' } } },
  })
}

/**
 * Build full snapshot for client (reconnect/resync).
 */
export async function buildSessionSnapshot(
  leagueId: string,
  now: Date = new Date(),
  viewerUserId?: string | null,
  opts?: { skipRepair?: boolean },
): Promise<DraftSessionSnapshot | null> {
  if (!opts?.skipRepair) {
    await repairDraftSessionSlotOrderIfNeeded(leagueId)
    await reconcileOvernightDraftTimerForLeague(leagueId, now)
  }

  const session = await getDraftSessionByLeague(leagueId)
  if (!session) return null

  // Independent reads share the same loaded session. Badges remain optional.
  const slots = (session.slotOrder as unknown as SlotOrderEntry[]) ?? []
  const [effectiveRoster, slotOrderWithBadges, uiSettings] = await Promise.all([
    getEffectiveLeagueRosterTemplate(leagueId).catch(() => null),
    attachSurvivorTribeBadges(leagueId, slots).catch(() => slots),
    getDraftUISettingsForLeague(leagueId),
  ])
  const rosterConfigurationIncomplete = effectiveRoster ? !effectiveRoster.hasPersistedRosterSchema : false

  // An empty imported seat carries the import's "Unknown" (or no name at all). Every room surface reads
  // these names - strip, top bar, chat, roster tab - so name the seat once, here. Display only: the
  // stored order is untouched.
  const slotOrder = slotOrderWithBadges.map((entry) =>
    isPlaceholderSeatName(entry.displayName) ? { ...entry, displayName: OPEN_SEAT_LABEL } : entry,
  )
  const teamCount = session.teamCount
  const totalPicks = session.rounds * teamCount
  const picksCount = session.picks.length
  const progressPicks = session.picks.map((p) => ({
    overall: p.overall,
    playerName: p.playerName,
    position: p.position,
    pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
  }))
  const tradedPicks: TradedPickRecord[] = Array.isArray(session.tradedPicks)
    ? (session.tradedPicks as unknown as TradedPickRecord[])
    : []
  let currentPick = resolveCurrentOnTheClock({
    totalPicks,
    picks: progressPicks,
    teamCount,
    draftType: session.draftType as 'snake' | 'linear' | 'auction',
    thirdRoundReversal: session.thirdRoundReversal, reversalRound: session.reversalRound ?? null,
    slotOrder,
  })
  currentPick = applyTradedOwnerToCurrentPick(currentPick, slotOrder, tradedPicks)

  const pauseWindow = uiSettings.timerMode === 'overnight_pause' && uiSettings.slowDraftPauseWindow
    ? uiSettings.slowDraftPauseWindow
    : null
  const timer = computeTimerStateWithPauseWindow(
    {
      status: session.status,
      timerSeconds: session.timerSeconds,
      timerEndAt: session.timerEndAt,
      pausedRemainingSeconds: session.pausedRemainingSeconds,
      overnightFrozenPickSeconds: session.overnightFrozenPickSeconds ?? null,
      // An auction's clock is a bid clock and the reconciler leaves it alone, so it is never shown as stopped.
      softPause: uiSettings.timerMode === 'soft_pause' && session.draftType !== 'auction',
    },
    now,
    pauseWindow
  )

  const isSlowDraft = (session.timerSeconds ?? 0) >= 3600 || uiSettings.timerMode === 'overnight_pause'

  // A drafted college prospect's school crest rides on his pick, so the board tile, the "picked"
  // banner and the roster lists show it (draftPickSchoolCrests.ts). Reads nothing unless this draft
  // holds a college pick, is cached per sport, and never fails the snapshot.
  const schoolCrest = await loadSchoolCrestForPicks({
    sport: (session as { sportType?: string | null }).sportType ?? null,
    picks: session.picks,
    collegeRounds: collegeRoundsOfSession(session),
  })
  // A pick's side goes out where its round does not say it: the annual C2C draft, and a Devy or C2C auction.
  const picksCarrySide = session.draftModeLabel === ANNUAL_C2C_DRAFT || (session.draftType === 'auction' && collegeRoundsOfSession(session).rounds.size > 0)

  const picks: DraftPickSnapshot[] = session.picks.map((p) => {
    // Emit traded-pick metadata according to commissioner UI settings.
    // No-trade picks never receive override metadata.
    const rawMeta = (p.tradedPickMeta ?? null) as Record<string, unknown> | null
    let tradedMeta: DraftPickSnapshot['tradedPickMeta'] = null
    if (rawMeta) {
      const resolved = { ...rawMeta } as Record<string, unknown>
      if (uiSettings.tradedPickOwnerNameRedEnabled) {
        resolved.showNewOwnerInRed = true
      } else {
        resolved.showNewOwnerInRed = false
      }
      if (uiSettings.tradedPickColorModeEnabled) {
        const seed = String(resolved.newOwnerName ?? p.rosterId ?? p.displayName ?? 'manager')
        resolved.tintColor = String(resolved.tintColor ?? getManagerColorBySeed(seed).tintHex)
      } else {
        delete resolved.tintColor
      }
      tradedMeta = resolved as DraftPickSnapshot['tradedPickMeta']
    }
    const pickEditorEmpty = isDraftPickRowEmpty({
      playerName: p.playerName,
      position: p.position,
      pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
    })
    return {
    id: p.id,
    overall: p.overall,
    round: p.round,
    slot: p.slot,
    rosterId: p.rosterId,
    displayName: p.displayName,
    playerName: p.playerName,
    position: p.position,
    team: p.team,
    byeWeek: p.byeWeek,
    playerId: p.playerId,
    playerImageUrl: (p as { playerImageUrl?: string | null }).playerImageUrl ?? null,
    ...(schoolCrest(p) ? { teamLogoUrl: schoolCrest(p) } : {}),
    ...(pickEditorEmpty ? { pickEditorEmpty: true as const } : {}),
    tradedPickMeta: tradedMeta,
    source: p.source ?? 'user',
    ...(picksCarrySide ? { assetType: p.assetType } : {}),
    pickLabel: formatPickLabel(p.overall, teamCount),
    amount: (p as any).amount ?? undefined,
    ...(adpAtPickFromMetadata((p as { pickMetadata?: unknown }).pickMetadata) != null
      ? { adpAtPick: adpAtPickFromMetadata((p as { pickMetadata?: unknown }).pickMetadata) }
      : {}),
    ...(autoPickReasonFromMetadata((p as { pickMetadata?: unknown }).pickMetadata)
      ? { autoPickReason: autoPickReasonFromMetadata((p as { pickMetadata?: unknown }).pickMetadata) }
      : {}),
    createdAt: p.createdAt.toISOString(),
    }
  })

  // Mirrored picks carry a Sleeper USER id in `rosterId`; the room keys "mine" on `Roster.id`.
  // See lib/draft/sleeperMirrorRosterIds.ts for why platformUserId alone is not the join.
  const clientPicks: DraftPickSnapshot[] =
    session.sleeperDraftId && picks.some((p) => p.source === 'sleeper-mirror')
      ? remapSleeperMirrorPickRosterIds(
          picks,
          buildSleeperUserToRosterIdMap(
            await prisma.roster
              .findMany({ where: { leagueId }, select: { id: true, platformUserId: true, playerData: true } })
              .catch(() => []),
          ),
        )
      : picks

  let auction: AuctionSessionSnapshot | undefined
  if (session.draftType === 'auction') {
    const config = getAuctionConfigFromSession(session)
    const auctionState = getAuctionStateFromSession(session) ?? {
      nominationOrderIndex: 0,
      currentNomination: null,
      currentBid: 0,
      currentBidderRosterId: null,
      bidTimerEndAt: null,
      minNextBid: config.minBid,
    }
    auction = {
      draftType: 'auction',
      budgetPerTeam: config.budgetPerTeam,
      budgets: getBudgetsFromSession(session),
      auctionState,
      minBidIncrement: config.minBidIncrement,
      nominationOrder: auctionState.nominationOrder?.length ? auctionState.nominationOrder : slotOrder,
      // Auction keepers hold no pick but fill a roster spot: the room counts them in spots left and max bid.
      keeperSpots: auctionKeeperSpotsByRoster(session),
    }
    const nominationOrder = auction.nominationOrder
    const auctionNominator =
      nominationOrder[((Math.max(0, auctionState.nominationOrderIndex) % Math.max(1, nominationOrder.length)) + Math.max(1, nominationOrder.length)) % Math.max(1, nominationOrder.length)]
    /*
     * A Devy or C2C startup that fills pro spots and college seats: the room shows both counts and offers no side the
     * engine refuses. Every other auction returns null here before reading anything. A failed read shows no counts; the
     * engine still refuses.
     */
    if (auctionNominator && session.status !== 'completed') {
      const seatSides = auctionSeatSidesView(
        await loadAuctionSeatSides(leagueId, session).catch(() => null),
        auctionBoardOf(session),
        slotOrder.map((entry) => entry.rosterId),
        auctionNominator.rosterId,
        auctionState.currentNomination,
      )
      if (seatSides) auction.seatSides = seatSides
    }
    if (auctionNominator) {
      const overall = resolveNextOpenPickOverall(progressPicks, totalPicks) ?? picksCount + 1
      const round = Math.ceil(overall / teamCount)
      currentPick = {
        overall,
        round,
        slot: auctionNominator.slot,
        rosterId: auctionNominator.rosterId,
        displayName: auctionNominator.displayName,
        pickLabel: formatPickLabel(overall, teamCount),
      }
    }
  }

  let devy: DevySessionSnapshot | undefined
  const rawDevyConfig = session.devyConfig ?? (session as any).devyConfig
  if (rawDevyConfig && typeof rawDevyConfig === 'object' && (rawDevyConfig as any).enabled) {
    const cfg = rawDevyConfig as { devyRounds?: number[] }
    devy = {
      enabled: true,
      devyRounds: Array.isArray(cfg.devyRounds) ? cfg.devyRounds : [],
    }
  }

  let c2c: C2CSessionSnapshot | undefined
  const rawC2cConfig = session.c2cConfig ?? (session as any).c2cConfig
  if (rawC2cConfig && typeof rawC2cConfig === 'object' && (rawC2cConfig as any).enabled) {
    const cfg = rawC2cConfig as { collegeRounds?: number[] }
    c2c = {
      enabled: true,
      collegeRounds: Array.isArray(cfg.collegeRounds) ? cfg.collegeRounds : [],
    }
  }

  /*
   * Startup taxi rounds (lib/taxi/startupTaxiRounds.ts): the room labels them and opens the pool on rookies. Read only
   * for an unfinished plain startup draft, so every other room's snapshot pays nothing for it.
   */
  let taxiRounds: number[] | undefined
  if (!devy && !c2c && session.status !== 'completed' && isPlainStartupDraftLabel(session.draftModeLabel)) {
    const rounds = await loadStartupTaxiRounds(leagueId, session)
    if (rounds.length > 0) taxiRounds = rounds
  }

  let keeper: KeeperSessionSnapshot | undefined
  const rawKeeperConfig = session.keeperConfig ?? (session as any).keeperConfig
  const rawKeeperSelections = session.keeperSelections ?? (session as any).keeperSelections
  if (rawKeeperConfig && typeof rawKeeperConfig === 'object') {
    const config = rawKeeperConfig as KeeperConfig
    const selections: KeeperSelection[] = Array.isArray(rawKeeperSelections) ? rawKeeperSelections as KeeperSelection[] : []
    const locks = buildKeeperLocks(
      selections,
      slotOrder,
      tradedPicks,
      session.teamCount,
      session.rounds,
      session.draftType as 'snake' | 'linear' | 'auction',
      session.thirdRoundReversal,
      session.reversalRound ?? null,
    )
    keeper = {
      config: {
        maxKeepers: config.maxKeepers ?? 0,
        // No deadline here: the league has one keeper deadline (lib/keeper/keeperDeadline.ts), and a
        // draft session's own stored one is retired.
        maxKeepersPerPosition: config.maxKeepersPerPosition ?? undefined,
      },
      selections: selections.map((s) => ({
        rosterId: s.rosterId,
        roundCost: s.roundCost,
        playerName: s.playerName,
        position: s.position,
        team: s.team ?? null,
        playerId: s.playerId ?? null,
        commissionerOverride: s.commissionerOverride,
        ...(s.placementNote ? { placementNote: s.placementNote } : {}),
        ...(s.autoPlaced ? { autoPlaced: true as const } : {}),
        ...(s.pickSlot != null ? { pickSlot: s.pickSlot } : {}),
      })),
      locks,
      ...(config.autoPlacement ? { autoPlacement: config.autoPlacement } : {}),
    }
  }

  const commissionerAiDraft = buildApiResponse(
    parseCommissionerAiManagers((session as { commissionerAiManagers?: unknown }).commissionerAiManagers),
    slotOrder
  )

  const dispersalPool = parseDispersalPoolConfig((session as { dispersalPoolConfig?: unknown }).dispersalPoolConfig)

  return {
    id: session.id,
    leagueId: session.leagueId,
    status: session.status as any,
    draftType: session.draftType as any,
    rounds: session.rounds,
    teamCount: session.teamCount,
    playerCopies: session.playerCopies ?? 1,
    dispersalAssets: visibleLots(session),
    thirdRoundReversal: session.thirdRoundReversal,
    reversalRound: (session as { reversalRound?: number | null }).reversalRound ?? null,
    onClockTradeTimerBehavior:
      (session as { onClockTradeTimerBehavior?: string }).onClockTradeTimerBehavior === 'reset_timer'
        ? 'reset_timer'
        : 'inherit_remaining',
    inDraftPlayerTradesEnabled:
      (session as { inDraftPlayerTradesEnabled?: boolean }).inDraftPlayerTradesEnabled !== false,
    customRankingsEnabled:
      (session as { customRankingsEnabled?: boolean }).customRankingsEnabled !== false,
    // The clock by round (step 4b): what the room counts down and Chimmy paces against is THIS pick's clock.
    timerSeconds:
      session.draftType === 'auction' || !currentPick
        ? session.timerSeconds
        : pickClockSecondsForOverall(session.timerSeconds, session.timerRules, currentPick.overall, teamCount),
    baseTimerSeconds: session.timerSeconds,
    timerRules: normalizePickTimerRules(session.timerRules),
    timerEndAt: session.timerEndAt?.toISOString() ?? null,
    pausedRemainingSeconds: session.pausedRemainingSeconds,
    slotOrder,
    tradedPicks,
    version: session.version,
    picks: clientPicks,
    currentPick,
    timer,
    updatedAt: session.updatedAt.toISOString(),
    auction,
    isSlowDraft,
    /** Set when this session mirrors an externally-hosted Sleeper draft (lib/draft/sleeperSync). */
    sleeperDraftId: session.sleeperDraftId ?? null,
    keeper,
    devy,
    ...(taxiRounds ? { taxiRounds } : {}),
    commissionerAiDraft,
    c2c,
    draftModeLabel: (session as { draftModeLabel?: string | null }).draftModeLabel ?? null,
    dispersalPool,
    rosterConfigurationIncomplete,
    rosterConfigurationMessage: rosterConfigurationIncomplete ? DRAFT_ROSTER_CONFIGURATION_CLIENT_MESSAGE : null,
    pausedByUserId: session.pausedByUserId ?? null,
    allowPicksDuringOvernightPause: uiSettings.allowPicksDuringOvernightPause ?? false,
    viewerAutopick: viewerUserId
      ? await getViewerAutopickPreference(session.id, viewerUserId)
      : null,
    autoDraftRosterIds:
      session.status === 'completed'
        ? []
        : await listAutoDraftRosterIds({
            leagueId,
            draftSessionId: session.id,
            executionMode: uiSettings.executionMode ?? null,
          }).catch(() => []),
    currentUserRosterId: viewerUserId
      ? (await getCurrentUserRosterIdForLeague(leagueId, viewerUserId).catch(() => null)) ?? undefined
      : undefined,
  }
}

export type StartDraftSessionResult =
  | { ok: true }
  | { ok: false; reason: 'session_not_ready' | 'ROSTER_CONFIGURATION_INCOMPLETE' | 'SURVIVOR_CAST_INCOMPLETE' | 'ZOMBIE_RENEWAL_SEATS_INCOMPLETE' | 'KEEPERS_STILL_OPEN'; error?: string }

export async function startDraftSession(leagueId: string): Promise<StartDraftSessionResult> {
  const started = await startDraftSessionCore(leagueId)
  // A forfeited pick at the very top of the board is skipped before anyone is put on the clock for it
  // (./forfeitedPickSkips.ts); every later one is skipped as picks are made.
  if (started.ok) {
    await import('@/lib/draft-notifications')
      .then(m => m.notifyDraftLifecycle(leagueId, 'draft_started'))
      .catch((err) => console.error('[draft] start notification failed', err))
    await import('./forfeitedPickSkips')
      .then(async ({ skipForfeitedPicksOnClock }) => {
        const { submitPick } = await import('./PickSubmissionService')
        return skipForfeitedPicksOnClock(leagueId, submitPick)
      })
      .catch((err) => console.error('[draft] forfeited pick skip at start failed', err))
    await import('@/lib/draft-notifications')
      .then(m => m.notifyOnTheClockAfterPick(leagueId))
      .catch((err) => console.error('[draft] first pick notification failed', err))
  }
  return started
}

async function startDraftSessionCore(leagueId: string): Promise<StartDraftSessionResult> {
  const startLeague = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { settings: true, guillotineMode: true, leagueVariant: true, survivorMode: true },
  })
  const seasonSettings = startLeague?.settings
  if (seasonSetupBlocked(seasonSettings)) {
    if (!(await hasSeasonDraftRelease(leagueId, seasonSettings))) return { ok: false, reason: 'session_not_ready' }
    const { loadSeasonDraftContext, readSeasonDraftSnapshot } = await import('@/lib/tournament/seasonDraftRuntime')
    const context = await loadSeasonDraftContext(leagueId)
    const snapshot = context && await readSeasonDraftSnapshot(leagueId, context.manifestHash)
    if (!context || !snapshot || Date.parse(snapshot.expiresAt) <= Date.now()) return { ok: false, reason: 'session_not_ready' }
  }
  await repairDraftSessionSlotOrderIfNeeded(leagueId)
  const { isLeagueRosterDraftReady } = await import('@/lib/league/league-roster-draft-gate')
  if (!(await isLeagueRosterDraftReady(leagueId))) {
    return { ok: false, reason: 'ROSTER_CONFIGURATION_INCOMPLETE' }
  }

  const sessionAtStart = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (!sessionAtStart || sessionAtStart.status !== 'pre_draft') return { ok: false, reason: 'session_not_ready' }
  // Read again below when a Guilly league's seats are sized, so every later step sees the board that will be drafted.
  let session = sessionAtStart

  // A draft that starts while the keeper window is open hands every team both the kept player and the
  // pick he costs: keepers reach the board when the window LOCKS (lib/keeper/keeperAutoBoard.ts).
  // A read that fails does not block the draft.
  if (session.draftModeLabel !== 'rookie') {
    const openKeeperWindow = await Promise.resolve()
      .then(() => prisma.keeperSelectionSession.findFirst({ where: { leagueId, status: 'open' }, select: { id: true } }))
      .catch(() => null)
    if (openKeeperWindow) {
      return { ok: false, reason: 'KEEPERS_STILL_OPEN', error: 'Keepers are still open. Lock keepers first, then start the draft.' }
    }
  }

  const renewalSeats=await zombieRenewalDraftReadiness(prisma,leagueId,session.teamCount,seasonSettings)
  if(!renewalSeats.ready) return {ok:false,reason:'ZOMBIE_RENEWAL_SEATS_INCOMPLETE',error:renewalSeats.error}

  const { getSurvivorDraftStartReadiness } = await import('@/lib/survivor/survivorDraftStartReadiness')
  const cast = await getSurvivorDraftStartReadiness(leagueId, session)
  if (!cast.ready) return { ok: false, reason: 'SURVIVOR_CAST_INCOMPLETE', error: cast.error }

  /*
   * 🛑 A DRAFT STARTED BY HAND SIZES A GUILLY LEAGUE TOO (2026-12-15). Only the scheduled start did
   * (startScheduledSurvivorDrafts -> prepareGuillotineSeatsForStart): the Start button and every other caller of
   * this function kept every open seat however late the draft was, so a league could draft more teams than the
   * weeks left can chop and finish with several still standing. It is done HERE, past every check that can still
   * refuse the start, so no seat is removed for a draft that then does not begin, and before the claim, so the
   * draft starts on the resized board.
   *
   * It can never stop the draft: a person asked for it. Whatever it throws is logged and the start goes on, it
   * removes only unclaimed seats, and it never rolls or holds. Only a league flagged Guilly on the row already
   * read above reaches it; every other league takes no extra read and no extra import. A mock draft or a board
   * mirrored from Sleeper is not the league's draft (the scheduled starts skip both), so neither resizes it.
   */
  const guillyStart =
    startLeague != null &&
    (startLeague.guillotineMode === true || startLeague.leagueVariant === 'guillotine') &&
    startLeague.survivorMode !== true &&
    session.sessionKind !== 'mock' &&
    !session.sleeperDraftId
  if (guillyStart) {
    const prepared = await import('@/lib/guillotine/lateStartSeats')
      .then((m) => m.prepareGuillotineSeatsForManualStart(leagueId))
      .catch((err) => {
        console.error('[draft] Guilly seat preparation failed; starting the draft anyway', {
          leagueId,
          error: err instanceof Error ? err.message : String(err),
        })
        return null
      })
    if (prepared && prepared.removed > 0) {
      // Removing seats rewrote the session's slot order and team count; start from what is stored now.
      const resized = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
      if (!resized || resized.status !== 'pre_draft') return { ok: false, reason: 'session_not_ready' }
      session = resized
    }
  }

  const startedAtNow = new Date()

  const [ls, config, uiSettings] = await Promise.all([
    prisma.leagueSettings.findUnique({ where: { leagueId } }),
    getDraftConfigForLeague(leagueId),
    getDraftUISettingsForLeague(leagueId),
  ])
  /*
   * CLAIM THE SESSION BEFORE STARTING IT: a conditional update on status AND the version just read.
   * Only one caller can match, so two overlapping draft ticks, a tick and the commissioner's Start
   * button, or a double click cannot both start the draft. The control lock callers take is not
   * enough on its own: it fails open on a lock-store outage and its TTL is shorter than a start.
   * Every later write below is pinned to the claimed version.
   */
  const claim = await prisma.draftSession.updateMany({
    where: { id: session.id, status: 'pre_draft', version: session.version },
    data: {
      ...(ls
        ? { aiAutoPick: ls.aiAutoPick, cpuAutoPick: ls.cpuAutoPick, playerPool: session.draftModeLabel === 'rookie' || session.draftModeLabel === 'startup_veteran' || session.draftModeLabel === ANNUAL_C2C_DRAFT ? session.playerPool : ls.playerPool, alphabeticalSort: ls.alphabeticalSort }
        : {}),
      startedAt: startedAtNow,
      version: { increment: 1 },
    },
  })
  if (claim.count !== 1) return { ok: false, reason: 'session_not_ready' }
  const claimedVersion = session.version + 1

  // G15.2b — best-effort emit (never throws). Past the pre_draft guard above, so the
  // draft is committing to start; deterministic key → exactly one event per session.
  // Draft is concept-agnostic here, so leagueConcept is left unset (not assumed).
  await getPlatformEvents().emit(EVENT.DRAFT_STARTED, {
    leagueId,
    actor: { type: 'commissioner' },
    source: 'service:draft',
    subjects: [{ kind: 'draft', id: session.id }],
    idempotencyKey: `draft.started:${session.id}`,
    payload: { draftId: session.id },
  })

  if (session.draftType === 'auction') {
    const { buildInitialAuctionSessionUpdate } = await import('./auction/AuctionEngine')
    let auctionStart: Awaited<ReturnType<typeof buildInitialAuctionSessionUpdate>>
    try {
      auctionStart = await buildInitialAuctionSessionUpdate(leagueId, session)
    } catch (error) {
      return { ok: false, reason: 'session_not_ready', error: error instanceof Error ? error.message : 'Auction settings are unavailable.' }
    }
    try {
      const { isSalaryCapLeague } = await import('@/lib/salary-cap/SalaryCapLeagueConfig')
      const { initializeStartupLedgers } = await import('@/lib/salary-cap/AuctionStartupService')
      if (await isSalaryCapLeague(leagueId)) {
        const ledgers = await initializeStartupLedgers(leagueId)
        if (!ledgers.ok) console.warn('[startDraftSession] Salary cap ledger init:', ledgers.error)
      }
    } catch (e) {
      console.warn('[startDraftSession] Salary cap startup ledger init non-fatal:', e)
    }
    if (!(await startClaimedSession(session, {
      ...auctionStart, status: 'in_progress', overnightFrozenPickSeconds: null,
      startedAt: startedAtNow, completedAt: null, version: { increment: 1 },
    }, claimedVersion))) return { ok: false, reason: 'session_not_ready' }
    await ensureDraftingLifecycleForActiveSession(leagueId)
    return { ok: true }
  }

  const timerSeconds = computeEffectivePickTimerSeconds(ls, config, uiSettings)
  // An offline draft runs no pick clock: the commissioner enters every pick (see PickSubmissionService).
  const timerEndAt =
    uiSettings.executionMode !== 'offline' && timerSeconds != null && timerSeconds > 0
      ? new Date(Date.now() + (pickClockSecondsForRound(timerSeconds, (session as { timerRules?: unknown }).timerRules, 1) ?? timerSeconds) * 1000)
      : null
  if (!(await startClaimedSession(session, {
    status: 'in_progress', timerSeconds, timerEndAt, pausedRemainingSeconds: null,
    overnightFrozenPickSeconds: null, startedAt: startedAtNow, completedAt: null,
    version: { increment: 1 },
  }, claimedVersion))) return { ok: false, reason: 'session_not_ready' }
  await ensureDraftingLifecycleForActiveSession(leagueId)
  return { ok: true }
}

/**
 * The in_progress transition, pinned to the version `startDraftSession` claimed. A P2025 means
 * another writer moved the session after the claim; that start lost, and it is not an error.
 */
async function startClaimedSession(
  session: Parameters<typeof updateSessionWithArchive>[0],
  data: Prisma.DraftSessionUpdateInput,
  claimedVersion: number,
): Promise<boolean> {
  try {
    await updateSessionWithArchive(session, data, 'start', {}, claimedVersion)
    return true
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'P2025') return false
    throw error
  }
}

export async function pauseDraftSession(leagueId: string, pausedByUserId?: string | null): Promise<boolean> {
  const tournamentResult = await controlSeasonDraft(leagueId, 'pause', pausedByUserId)
  if (tournamentResult !== null) {
    if (tournamentResult) await import('@/lib/draft-notifications').then(m => m.notifyDraftPaused(leagueId)).catch(err => console.error('[draft] pause notification failed', err))
    return tournamentResult
  }
  const lockResult = await withControlLock(leagueId, async () => {
    const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    if (!session || session.status !== 'in_progress') return false
    const now = new Date()
    const frozen = session.overnightFrozenPickSeconds
    const remaining =
      frozen != null
        ? frozen
        : session.timerEndAt
          ? Math.max(0, Math.ceil((session.timerEndAt.getTime() - now.getTime()) / 1000))
          : session.timerSeconds ?? 0
    await updateSessionWithArchive(session, {
      status: 'paused', timerEndAt: null, overnightFrozenPickSeconds: null,
      pausedRemainingSeconds: remaining, pausedByUserId: pausedByUserId ?? null,
      version: { increment: 1 },
    }, 'pause', {actorUserId:pausedByUserId??null})
    return true
  })
  if (!lockResult.acquired) {
    logStructured('warn', 'draft_session_service', 'control_lock_contended', { leagueId, action: 'pause' })
    return false
  }
  if (lockResult.value) await import('@/lib/draft-notifications').then(m => m.notifyDraftPaused(leagueId)).catch(err => console.error('[draft] pause notification failed', err))
  return lockResult.value
}

export async function resumeDraftSession(leagueId: string): Promise<boolean> {
  const tournamentResult = await controlSeasonDraft(leagueId, 'resume')
  if (tournamentResult !== null) {
    if (tournamentResult) await import('@/lib/draft-notifications').then(m => m.notifyDraftResumed(leagueId)).catch(err => console.error('[draft] resume notification failed', err))
    return tournamentResult
  }
  const lockResult = await withControlLock(leagueId, async () => {
    const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    if (!session || session.status !== 'paused') return false
    const [ls, config, uiSettings] = await Promise.all([
      prisma.leagueSettings.findUnique({ where: { leagueId } }),
      getDraftConfigForLeague(leagueId),
      getDraftUISettingsForLeague(leagueId),
    ])
    const effectiveStored = computeEffectivePickTimerSeconds(ls, config, uiSettings)
    // Use stored remainder only when it's a positive number — 0 means the timer had
    // already expired when the draft was paused, so restore the full configured clock.
    const hasUsableRemaining =
      typeof session.pausedRemainingSeconds === 'number' && session.pausedRemainingSeconds > 0
    const sec = hasUsableRemaining ? Number(session.pausedRemainingSeconds) : ((await clockForCurrentPick(session, effectiveStored)) ?? 0)
    // An offline draft resumes with no pick clock, as it started (the commissioner enters every pick).
    const timerEndAt =
      uiSettings.executionMode !== 'offline' && effectiveStored != null && effectiveStored > 0
        ? new Date(Date.now() + sec * 1000)
        : null
    const auctionState =
      session.draftType === 'auction' &&
      session.auctionState &&
      typeof session.auctionState === 'object' &&
      !Array.isArray(session.auctionState)
        ? (session.auctionState as Record<string, unknown>)
        : null
    await updateSessionWithArchive(session, {
        status: 'in_progress',
        timerSeconds: effectiveStored,
        timerEndAt,
        pausedRemainingSeconds: null,
        overnightFrozenPickSeconds: null,
        pausedByUserId: null,
        ...(auctionState
          ? {
              auctionState: {
                ...auctionState,
                ...(timerEndAt ? { bidTimerEndAt: timerEndAt.toISOString() } : { bidTimerEndAt: null }),
              } as any,
            }
          : {}),
        version: { increment: 1 },
    }, 'resume')
    return true
  })
  if (!lockResult.acquired) {
    logStructured('warn', 'draft_session_service', 'control_lock_contended', { leagueId, action: 'resume' })
    return false
  }
  if (lockResult.value) await import('@/lib/draft-notifications').then(m => m.notifyDraftResumed(leagueId)).catch(err => console.error('[draft] resume notification failed', err))
  return lockResult.value
}

export async function resetTimer(leagueId: string): Promise<boolean> {
  const tournamentResult = await controlSeasonDraft(leagueId, 'reset')
  if (tournamentResult !== null) return tournamentResult
  const lockResult = await withControlLock(leagueId, async () => {
    const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    if (!session || (session.status !== 'in_progress' && session.status !== 'paused')) return false
    const [ls, config, uiSettings] = await Promise.all([
      prisma.leagueSettings.findUnique({ where: { leagueId } }),
      getDraftConfigForLeague(leagueId),
      getDraftUISettingsForLeague(leagueId),
    ])
    const timerSeconds = computeEffectivePickTimerSeconds(ls, config, uiSettings)
    const currentClock = await clockForCurrentPick(session, timerSeconds)

    /** Full clock refresh while commissioner-paused: stay paused; only refresh stored remainder (do not resume). */
    if (session.status === 'paused') {
      await updateSessionWithArchive(session, {
          timerSeconds,
          overnightFrozenPickSeconds: null,
          pausedRemainingSeconds: currentClock ?? session.pausedRemainingSeconds,
          version: { increment: 1 },
      }, 'reset_timer')
      return true
    }

    const timerEndAt =
      currentClock != null && currentClock > 0 ? new Date(Date.now() + currentClock * 1000) : null
    const auctionState =
      session.draftType === 'auction' &&
      session.auctionState &&
      typeof session.auctionState === 'object' &&
      !Array.isArray(session.auctionState)
        ? (session.auctionState as Record<string, unknown>)
        : null
    await updateSessionWithArchive(session, {
        status: 'in_progress',
        timerSeconds,
        timerEndAt,
        pausedRemainingSeconds: null,
        overnightFrozenPickSeconds: null,
        pausedByUserId: null,
        ...(auctionState
          ? {
              auctionState: {
                ...auctionState,
                ...(timerEndAt ? { bidTimerEndAt: timerEndAt.toISOString() } : { bidTimerEndAt: null }),
              } as any,
            }
          : {}),
        version: { increment: 1 },
    }, 'reset_timer')
    return true
  })
  if (!lockResult.acquired) {
    logStructured('warn', 'draft_session_service', 'control_lock_contended', { leagueId, action: 'reset_timer' })
    return false
  }
  return lockResult.value
}

/**
 * Update draft session timer length (seconds). Optionally reset current timer with new value.
 */
export async function setTimerSeconds(
  leagueId: string,
  seconds: number,
  options?: { resetCurrentTimer?: boolean }
): Promise<boolean> {
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (!session) return false
  if (await loadSeasonDraftContext(leagueId)) return false // Accepted tournament clocks are immutable.
  // Same ceiling as the settings Draft tab / draft/controls (72h, lib/draft/draftSettingsPolicy.ts).
  const sec = Math.max(0, Math.min(CUSTOM_TIMER_MAX_SECONDS, Math.round(seconds)))
  const data: Prisma.DraftSessionUpdateInput = {
    timerSeconds: sec,
    version: { increment: 1 },
  }
  if (options?.resetCurrentTimer && (session.status === 'in_progress' || session.status === 'paused')) {
    if (session.status === 'paused') {
      // Bug-stab: while the draft is paused, changing the timer length must NOT
      // start a countdown. Stage the new value into pausedRemainingSeconds so
      // that resumeDraft() picks it up (see line 704: `session.pausedRemainingSeconds
      // ?? effectiveStored ?? 0`). Leaving `timerEndAt` untouched keeps the clock
      // visibly frozen until the commissioner clicks Resume — at which point a
      // fresh countdown starts with the new value, NOT the old timer or 30s.
      data.pausedRemainingSeconds = (await clockForCurrentPick(session, sec)) ?? sec
    } else {
      // Live (in_progress) — restart the current pick's countdown immediately, at this round's clock.
      data.timerEndAt = new Date(Date.now() + ((await clockForCurrentPick(session, sec)) ?? sec) * 1000)
      data.pausedRemainingSeconds = null
      // A clock that is stopped (Soft pause, overnight) held the OLD length; the reconciler freezes the new one.
      data.overnightFrozenPickSeconds = null
      if (
        session.draftType === 'auction' &&
        session.auctionState &&
        typeof session.auctionState === 'object' &&
        !Array.isArray(session.auctionState)
      ) {
        data.auctionState = {
          ...(session.auctionState as Record<string, unknown>),
          bidTimerEndAt: data.timerEndAt.toISOString(),
        } as Prisma.InputJsonValue
      }
    }
  }
  await updateSessionWithArchive(session, { ...data, updatedAt: new Date() }, 'reset_timer')
  await persistPickTimerToLeague(leagueId, sec)
  return true
}

/**
 * 🛑 A TIMER CHANGED IN THE ROOM USED TO LAST ONE PICK (2026-11-24). `setTimerSeconds` wrote only the
 * session, but resume and reset re-derive the clock from LeagueSettings / the draft config
 * (`computeEffectivePickTimerSeconds`), so the first resume or reset put the OLD length back and
 * every later pick ran on it. The new length is written where those readers look, too.
 * Best-effort: the session already holds the new length, which is what the next pick reads.
 */
async function persistPickTimerToLeague(leagueId: string, seconds: number): Promise<void> {
  try {
    const { classifySeconds } = await import('@/lib/draft/timer-presets')
    const { preset, customSeconds } = classifySeconds(seconds)
    await prisma.leagueSettings.updateMany({ where: { leagueId }, data: { pickTimerPreset: preset, pickTimerCustomValue: customSeconds } })
    const ui = await getDraftUISettingsForLeague(leagueId)
    const slow = ui.timerMode === 'overnight_pause'
    const { updateDraftConfigForLeague } = await import('@/lib/draft-defaults/DraftVariantSettingsHub')
    await updateDraftConfigForLeague(leagueId, { timer_seconds: seconds, ...(slow && seconds >= 300 ? { slow_timer_seconds: seconds } : {}) })
  } catch (error) {
    logStructured('warn', 'draft_session_service', 'pick_timer_persist_failed', { leagueId, error: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * Slice 4 — commissioner undo with required reason.
 * `reason` and `actorUserId` are passed by the route after authz; both are persisted to
 * `DraftPickAuditLog`. The reason is commissioner-visible only (read endpoint hides it for non-commissioners).
 * Optional args keep the function backward-compatible for legacy callers; routes always pass them.
 */
/**
 * An auction budget map with `amount` given back to `rosterId` — the inverse of the winner's deduction in
 * auction/AuctionEngine.ts. A missing or unreadable map is left alone rather than invented (null).
 */
export function refundAuctionBudget(budgets: unknown, rosterId: string, amount: number): Record<string, number> | null {
  if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets)) return null
  const current = (budgets as Record<string, unknown>)[rosterId]
  if (typeof current !== 'number' || !Number.isFinite(current)) return null
  return { ...(budgets as Record<string, number>), [rosterId]: current + amount }
}

export async function undoLastPick(
  leagueId: string,
  options?: { reason?: string; actorUserId?: string | null },
): Promise<boolean> {
  if (await isSeasonTournamentDraft(leagueId)) return false
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    include: { picks: { orderBy: { overall: 'desc' }, take: 1 } },
  })
  if (!session || session.picks.length === 0) return false
  // A completed draft has already written its rosters and season; removing its last pick would
  // leave that player on a roster with no pick behind him.
  if (session.status === COMPLETED_DRAFT_SESSION_STATUS) return false
  const last = session.picks[0]
  const reason = typeof options?.reason === 'string' ? options.reason.trim() : ''
  const actorUserId = options?.actorUserId ?? null

  // Compute fresh timer before entering the transaction so the timestamp is stable.
  // Only reset when in_progress — if paused, leave pausedRemainingSeconds so resume still works.
  const freshTimerEndAt =
    session.status === 'in_progress' && session.timerSeconds != null && session.timerSeconds > 0 && !(await isOfflineDraft(leagueId))
      ? new Date(Date.now() + (session.draftType === 'auction' ? session.timerSeconds : pickClockSecondsForOverall(session.timerSeconds, session.timerRules, last.overall, session.teamCount) ?? session.timerSeconds) * 1000)
      : null

  await prisma.$transaction(async (tx) => {
    /*
     * 🛑 UNDO LEFT TWO THINGS BEHIND (2026-11-15). An NBA devy / C2C college pick creates a draft right; undo deleted
     * the pick and kept the right, so the player stayed owned and could not be drafted again. An auction pick spent
     * the winner's budget; undo deleted the pick and kept the money spent. Both are reversed with the pick — the
     * pick editor and draft reset already did the first.
     */
    const { removeDraftCollegeRight } = await import('@/lib/devy/nbaDraftRights')
    await removeDraftCollegeRight(tx, leagueId, last)
    if (session.draftType === 'auction') {
      const { reverseStartupAuctionPicks } = await import('@/lib/salary-cap/AuctionStartupService')
      await reverseStartupAuctionPicks(tx, leagueId, [last], 'undo_pick')
    } else {
      const { removeRookieDraftContract } = await import('@/lib/salary-cap/RookieContractService')
      await removeRookieDraftContract(tx, leagueId, last)
    }
    const refund = session.draftType === 'auction' && last.rosterId ? auctionPickCost(last) : 0
    const refundedBudgets = refund ? refundAuctionBudget(session.auctionBudgets, last.rosterId!, refund) : null
    await tx.draftPick.delete({ where: { id: last.id } })
    let updatedSession: Parameters<typeof recordArchiveEvent>[1] = session
    if (freshTimerEndAt !== null) {
      updatedSession = await tx.draftSession.update({
        where: { id: session.id, ...(session.draftType === 'auction' && { version: session.version }) },
        data: {
          version: { increment: 1 },
          updatedAt: new Date(),
          timerEndAt: freshTimerEndAt,
          pausedRemainingSeconds: null,
          overnightFrozenPickSeconds: null,
          ...(refundedBudgets ? { auctionBudgets: refundedBudgets } : {}),
        },
      })
    } else {
      updatedSession = await tx.draftSession.update({
        where: { id: session.id, ...(session.draftType === 'auction' && { version: session.version }) },
        data: { version: { increment: 1 }, updatedAt: new Date(), ...(refundedBudgets ? { auctionBudgets: refundedBudgets } : {}) },
      })
    }
    await syncDraftProgressPointer(tx as any, session.id)
    await recordArchiveEvent(tx, updatedSession, 'reset_timer', { actorUserId, correction: 'undo_pick' })
    if (actorUserId) {
      await tx.draftPickAuditLog.create({
        data: {
          leagueId,
          draftSessionId: session.id,
          overallPickNumber: last.overall,
          round: last.round,
          action: 'undo_pick',
          actorUserId,
          oldRosterId: last.rosterId ?? null,
          oldPlayerId: last.playerId ?? null,
          oldPlayerName: last.playerName ?? null,
          reason: reason ? reason : null,
          metadata: {
            slot: last.slot,
            position: last.position,
            team: last.team,
            source: last.source,
            ...(refund ? { refundedAuctionAmount: refund } : {}),
          },
        },
      })
    }
  }, session.draftType === 'auction' ? { isolationLevel: 'Serializable', timeout: 30_000 } : undefined)
  return true
}

/**
 * Slice 5 — Swap two draft slots' managers.
 *
 * Touches `slotOrder` ONLY. Does NOT modify any DraftPick row, does NOT move
 * players between rosters, does NOT auto-pause, does NOT reset the timer.
 * Past picks remain tied to their original rosterId; only future control of
 * each slot transfers. Traded picks are keyed by rosterId (originalRosterId),
 * so they follow the manager automatically — no separate bookkeeping needed.
 *
 * Allowed in pre_draft, in_progress, and paused states. Self-swap rejected.
 * Atomic: slotOrder update + audit log entry land in the same transaction.
 */
export type SwapDraftManagersResult =
  | { ok: true; fromRosterId: string; toRosterId: string }
  | {
      ok: false
      code: 'TOURNAMENT_RULES_FROZEN' | 'NO_SESSION' | 'INVALID_SWAP_SAME_SLOT' | 'SWAP_SLOT_NOT_FOUND' | 'INVALID_STATUS'
      error: string
    }

export async function swapDraftManagers(
  leagueId: string,
  fromSlot: number,
  toSlot: number,
  actorUserId: string,
): Promise<SwapDraftManagersResult> {
  if (await isSeasonTournamentDraft(leagueId)) return { ok: false, code: 'TOURNAMENT_RULES_FROZEN', error: SEASON_DRAFT_MUTATION_BLOCKED }
  if (!Number.isInteger(fromSlot) || !Number.isInteger(toSlot)) {
    return { ok: false, code: 'SWAP_SLOT_NOT_FOUND', error: 'fromSlot and toSlot must be integers' }
  }
  if (fromSlot === toSlot) {
    return {
      ok: false,
      code: 'INVALID_SWAP_SAME_SLOT',
      error: 'fromSlot and toSlot must be different',
    }
  }

  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true, slotOrder: true, picks: { select: { overall: true } } },
  })
  if (!session) return { ok: false, code: 'NO_SESSION', error: 'No draft session for league' }
  if (
    session.status !== 'pre_draft' &&
    session.status !== 'in_progress' &&
    session.status !== 'paused'
  ) {
    return {
      ok: false,
      code: 'INVALID_STATUS',
      error: `Cannot swap managers when draft status is ${session.status}`,
    }
  }

  const slotOrder = (Array.isArray(session.slotOrder) ? session.slotOrder : []) as Array<{
    slot: number
    rosterId: string
    displayName: string
    platformUserId?: string | null
  }>
  const fromIndex = slotOrder.findIndex((e) => e.slot === fromSlot)
  const toIndex = slotOrder.findIndex((e) => e.slot === toSlot)
  if (fromIndex < 0 || toIndex < 0) {
    return { ok: false, code: 'SWAP_SLOT_NOT_FOUND', error: 'One or both slots not found in slotOrder' }
  }

  const fromEntry = slotOrder[fromIndex]
  const toEntry = slotOrder[toIndex]
  // Swap rosterId / displayName / platformUserId; keep `slot` numbers fixed.
  const nextSlotOrder = slotOrder.map((entry) => {
    if (entry.slot === fromSlot) {
      return {
        ...entry,
        rosterId: toEntry.rosterId,
        displayName: toEntry.displayName,
        platformUserId: toEntry.platformUserId ?? null,
      }
    }
    if (entry.slot === toSlot) {
      return {
        ...entry,
        rosterId: fromEntry.rosterId,
        displayName: fromEntry.displayName,
        platformUserId: fromEntry.platformUserId ?? null,
      }
    }
    return entry
  })

  // Effective-from overall is the next unsubmitted overall. Past picks keep their existing rosterId on DraftPick rows.
  const effectiveFromOverall = session.picks.length + 1

  await prisma.$transaction(async (tx) => {
    const updatedSession = await tx.draftSession.update({
      where: { id: session.id },
      data: {
        slotOrder: nextSlotOrder as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
        updatedAt: new Date(),
      },
    })
    await recordArchiveEvent(tx, updatedSession, 'ownership', { actorUserId })
    await tx.draftPickAuditLog.create({
      data: {
        leagueId,
        draftSessionId: session.id,
        // Audit log row uses overallPickNumber to anchor the swap to the next-unmade pick boundary.
        overallPickNumber: effectiveFromOverall,
        // Round derived from the next overall (helps post-draft analytics; harmless if the draft hasn't started).
        round: Math.max(1, Math.ceil(effectiveFromOverall / Math.max(1, slotOrder.length))),
        action: 'swap_manager',
        actorUserId,
        oldRosterId: fromEntry.rosterId,
        newRosterId: toEntry.rosterId,
        reason: null,
        metadata: {
          fromSlot,
          toSlot,
          fromRosterId: fromEntry.rosterId,
          toRosterId: toEntry.rosterId,
          fromDisplayName: fromEntry.displayName,
          toDisplayName: toEntry.displayName,
          effectiveFromOverall,
        },
      },
    })
  })

  return { ok: true, fromRosterId: fromEntry.rosterId, toRosterId: toEntry.rosterId }
}

/**
 * Finish the current draft. Safe to call from every completer at once — the last pick, draft-tick,
 * auto-draft fill, import commit, the self-heal — and EXACTLY ONE of them announces it.
 *
 * 🛑 THE TRANSITION IS A COMPARE-AND-SET, NOT A READ FOLLOWED BY A WRITE. This used to read the status,
 * then `update` by id with no condition. Two callers could both read `in_progress`; the second's
 * update waited on the first's row lock and then wrote anyway, so both returned `transitioned` and
 * the league got two `draft_ended` notifications, two lifecycle log rows, two achievements. The
 * season-tournament branch had the same race one level up: it compared a status read BEFORE the call
 * with the result after it. Now the write is `updateMany … status <> 'completed'` and only the caller
 * whose write changed the row (count 1) runs the once-only side effects. Under Postgres READ COMMITTED
 * the blocked second update re-checks its WHERE against the committed row and matches nothing.
 */
export async function completeDraftSession(leagueId: string, expectedId?: string): Promise<boolean> {
  const season = await completeSeasonDraftWithOutcome(leagueId)
  if (season !== null) {
    if (season.transitioned) await import('@/lib/draft-notifications').then(m => m.notifyDraftLifecycle(leagueId, 'draft_ended', season.sessionId ?? undefined)).catch(err => console.error('[draft] completion notification failed', err))
    return season.completed
  }
  const outcome = await prisma.$transaction(async (tx) => {
    const session = await tx.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    if (!session || (expectedId && expectedId !== session.id) || !nativeBoard(session)) return { ok: false as const, transitioned: false as const, lifecycle: null }

    /** Idempotent: board already finalized in DB — outer callers may heal artifacts. */
    if (session.status === 'completed') {
      return { ok: true as const, transitioned: false as const, lifecycle: null, sessionId: session.id }
    }

    const totalPicks = session.rounds * session.teamCount
    const pickRows = await tx.draftPick.findMany({
      where: { sessionId: session.id },
      select: { overall: true, playerName: true, position: true, pickMetadata: true },
    })
    const { isDraftBoardFull } = await import('./draftPickEmpty')
    if (!isDraftBoardFull(pickRows as any, totalPicks)) {
      return { ok: false as const, transitioned: false as const, lifecycle: null }
    }

    const completedAt = session.completedAt ?? new Date()
    const claimed = await tx.draftSession.updateMany({
      where: { id: session.id, version: session.version, status: { in: ['paused','in_progress'] } },
      data: {
        status: 'completed',
        timerEndAt: null,
        pausedRemainingSeconds: null,
        pausedByUserId: null,
        completedAt,
        version: { increment: 1 },
      },
    })
    if (claimed.count !== 1) {
      // Another completer won the race. Re-read: completed means it is done (idempotent, no announce);
      // anything else (the row vanished under a reset) is not a completion.
      const now = await tx.draftSession.findUnique({ where: { id: session.id }, select: { status: true } })
      return now?.status === COMPLETED_DRAFT_SESSION_STATUS
        ? { ok: true as const, transitioned: false as const, lifecycle: null, sessionId: session.id }
        : { ok: false as const, transitioned: false as const, lifecycle: null }
    }

    await recordArchiveEvent(tx, {...session, status:'completed'}, 'complete', {}, completedAt)
    // A startup's first draft opens its second, and a yearly rookie draft the devy draft: the season waits for that one.
    const { openStartupFollowUpDraftInTransaction } = await import('@/lib/draft-defaults/startupFollowUpDraft')
    if (await openStartupFollowUpDraftInTransaction(tx, leagueId, session)) {
      return { ok: true as const, transitioned: true as const, sessionId: session.id, followUp: true }
    }
    await enqueueFinalization(tx, leagueId, session.id)
    await tx.draftFinalization.updateMany({
      where: { sessionId: session.id, step: 'board', readyAt: null },
      data: { state: 'pending', nextAttempt: new Date(), issue: null },
    })
    return { ok: true as const, transitioned: true as const, sessionId: session.id }
  })

  if (!outcome.ok) return false
  if ('followUp' in outcome && outcome.followUp) {
    const { placeBoardBeforeNextDraft } = await import('@/lib/draft-defaults/followUpBoard')
    await placeBoardBeforeNextDraft(leagueId, outcome.sessionId)
  } else {
    const { runPostDraftFinalizationArtifacts } = await import('./postDraftFinalizeArtifacts')
    await runPostDraftFinalizationArtifacts(leagueId, outcome.sessionId).catch(() => {
      console.error('[draft] preparation pending', { leagueId, sessionId: outcome.sessionId })
    })
  }

  // Idempotent specialty bootstrap runs after drafted players are mirrored into live rosters.
  try {
    const { bootstrapSGAfterDraft } = await import('@/lib/survivor-guillotine/operations')
    await bootstrapSGAfterDraft(leagueId)
  } catch (err) {
    console.error('[completeDraftSession] Survivor Guilly bootstrap failed', {
      leagueId, error: err instanceof Error ? err.message : String(err),
    })
  }

  if (outcome.transitioned) {
    await import('@/lib/draft-notifications').then(m => m.notifyDraftLifecycle(leagueId, 'draft_ended', outcome.sessionId)).catch(err => console.error('[draft] completion notification failed', err))
    // G12: emit DRAFT_COMPLETED for ALL league types. Previously only Redraft leagues
    // emitted this event (from syncCompletedDraftToRedraftSeason). SEASON_ACTIVATED is
    // still emitted from the Redraft path for the season-specific payload.
    const draftId = outcome.sessionId
    getPlatformEvents().emit(EVENT.DRAFT_COMPLETED, {
      leagueId,
      idempotencyKey: `draft.completed:${draftId}`,
      source: 'engine:draft-complete',
      subjects: [{ kind: 'draft', id: draftId }],
      payload: { draftId },
    }).catch(() => {})

    // Keep legacy bootstrap on the original completion transition only. Canonical
    // native setup is also awaited/retried by the artifact path above.
    try {
      const { runSurvivorPostDraftBootstrap } = await import('@/lib/survivor/SurvivorDraftBootstrapService')
      await runSurvivorPostDraftBootstrap(leagueId, { legacyOnly: true })
    } catch (error) {
      console.error('[completeDraftSession] Survivor bootstrap failed', { leagueId, error: error instanceof Error ? error.message : String(error) })
    }
    prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } }).then((league) => {
      if (league?.userId) {
        import('@/lib/achievement-system').then((m) => m.awardAchievement(league.userId, 'draft_completed', { leagueId })).catch(() => {})
      }
    }).catch(() => {})
    recordProductEvent(ENGAGEMENT.DRAFT_COMPLETED, {
      meta: { leagueId, source: 'completeDraftSession' },
    })
  }

  return true
}

/**
 * Commissioner-only: reset draft to pre_draft (delete all picks, clear timer/auction state).
 */
/**
 * Clear every pick and return the draft to pre-draft.
 *
 * A COMPLETED draft is refused unless `allowCompleted` is set: its rosters and season were built
 * from these picks, so deleting them from the draft room left rosters with no draft behind them —
 * and "reset" was also the only way to draft a second time, erasing the first draft to do it.
 * The full league reset (commissioner "start over") passes `allowCompleted`.
 */
export async function resetDraftSession(
  leagueId: string,
  options?: { allowCompleted?: boolean },
): Promise<boolean> {
  if (await isSeasonTournamentDraft(leagueId)) return false
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (!session) return false
  if (session.status === COMPLETED_DRAFT_SESSION_STATUS && !options?.allowCompleted) return false
  const auctionState = session.auctionState && typeof session.auctionState === 'object' && !Array.isArray(session.auctionState)
    ? session.auctionState as Record<string, unknown> : null
  const rookieAuction = session.draftModeLabel === 'rookie' && session.draftType === 'auction' ? auctionState?.rookieAuction : null
  const outcome = await prisma.$transaction(async (tx) => {
    const archivedPicks = await tx.draftPick.findMany({where:{sessionId:session.id},orderBy:{overall:'asc'}})
    await recordArchiveEvent(tx, session, 'reset_draft', {priorSession:session, archivedPicks})
    // Remove only rights this draft created; a changed or transferred right aborts the reset.
    const { removeDraftCollegeRight } = await import('@/lib/devy/nbaDraftRights')
    for (const pick of archivedPicks) await removeDraftCollegeRight(tx, leagueId, pick)
    if (session.draftType === 'auction') {
      const { reverseStartupAuctionPicks } = await import('@/lib/salary-cap/AuctionStartupService')
      await reverseStartupAuctionPicks(tx, leagueId, archivedPicks, 'reset_draft')
    } else {
      const { removeRookieDraftContract } = await import('@/lib/salary-cap/RookieContractService')
      for (const pick of archivedPicks) await removeRookieDraftContract(tx, leagueId, pick)
    }
    await tx.draftFinalization.deleteMany({ where: { sessionId: session.id } })
    await tx.draftPick.deleteMany({ where: { sessionId: session.id } })
    await tx.draftSession.update({
      where: { id: session.id, ...(session.draftType === 'auction' && { version: session.version }) },
      data: {
        status: 'pre_draft',
        nextOverallPick: 1,
        currentRoundNum: 1,
        startedAt: null,
        completedAt: null,
        overnightFrozenPickSeconds: null,
        pausedByUserId: null,
        timerEndAt: null,
        pausedRemainingSeconds: null,
        auctionBudgets: Prisma.JsonNull,
        auctionState: rookieAuction ? ({ rookieAuction } as Prisma.InputJsonValue) : Prisma.JsonNull,
        version: { increment: 1 },
        updatedAt: new Date(),
      },
    })
    return applyDraftingLifecycleOnDraftResetInTransaction(tx as Prisma.TransactionClient, leagueId)
  }, session.draftType === 'auction' ? { isolationLevel: 'Serializable', timeout: 30_000 } : undefined)

  if (outcome.applied && outcome.commissionerUserId && outcome.from != null && outcome.to != null) {
    void logAction({
      leagueId,
      userId: outcome.commissionerUserId,
      actionType: 'lifecycle_transition',
      entityType: 'league',
      entityId: leagueId,
      beforeState: { lifecycleState: outcome.from },
      afterState: { lifecycleState: outcome.to },
      metadata: { source: 'draft_reset' },
    }).catch(() => {})
  }

  return true
}
