import { readContractYears } from '@/lib/salary-cap/contractTerms'
import { isPirateLeague } from '@/lib/pirate/rules'
import { applyLegacyWaiverToCanonical, mirrorCanonicalRosters } from '@/lib/redraft/legacyWaiverBridge'
import { claimsRunOnAllFantasy, isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { prisma } from '@/lib/prisma'
import { getEffectiveLeagueWaiverSettings } from './settings-service'
import {
  getRosterPlayerIds,
  addPlayerToRosterData,
  removePlayerFromRosterData,
  rosterContainsPlayer,
} from './roster-utils'
import { countTowardRosterLimit, importedIrOverflow, leagueRosterLimit } from '@/lib/league/rosterLimit'
import { positionLimitRefusal } from '@/lib/league/positionLimitsServer'
import { onWaiverRunComplete } from './run-hooks'
import { getSpecialtySpecByVariant } from '@/lib/specialty-league/registry'
import { isWaiverFrozenForRoster } from '@/lib/survivor/SurvivorEffectEngine'
import type { ProcessedClaimResult, WaiverClaimOutcomeCode } from './types'
import { normalizeWaiverTypeForEngine } from './waiver-engine-config'
import { isAutomatedWaiverRunBlocked, resolveEngineWaiverTypeForDate } from '@/lib/waivers/dailyWaiverSchedule'
import { commissionerOverrideAllowed, getCommissionerOverrides } from './commissioner-claim-override'
import { waiverRunDropRefusal } from './transaction-eligibility'
import { readWaiverExtras } from '@/lib/waivers/waiverExtras'
import { loadRebuildPriorityRosterIds } from './season-phase-gate'

/** A conditional claim skipped because an earlier choice in its group was won this run. */
export const CONDITIONAL_SKIPPED_MESSAGE = 'Skipped: an earlier choice in this group was won.'
import { recordAfLearningEvent } from '@/lib/ai-learning-system/recordEvent'
import { resolveLeagueSport } from '@/lib/ai-learning-system/resolveLeagueSport'
import { upsertLeagueWaiverStateAfterRun, getLeagueWaiverState, refreshLeagueWaiverNextRunAt, nextScheduledWaiverRunAfter } from './waiver-state-service'
import { assertNonEmptyIdempotencyKey } from '@/lib/engine-testing/hardening/engineInvariants'
import { logEngineInvariantOptional } from '@/lib/engine-testing/runtime/invariantRuntime'
import { ENGAGEMENT } from '@/lib/analytics/eventNames'
import { recordProductEvent } from '@/lib/analytics/recordAnalyticsEvent'
import { isCommissionerRosterLocked } from '@/lib/league/commissioner-roster-lock'
import { claimSnapshotWhere, isClaimSnapshotConflict, isRosterSnapshotConflict, rosterSnapshotWhere } from './claim-snapshot'
import { withLeagueWaiverLock } from './leagueWaiverLock'
import { redraftHolderOtherThan } from './redraftRosterHolder'
import { planRedraftRosterMoveWrites } from '@/lib/league-runtime/redraftRosterMoveSync'
import { guillotineClaimsCutoff } from '@/lib/guillotine/blindWaiverCutoff'
import { guillotineChopPendingForWaivers } from '@/lib/guillotine/chopBeforeWaivers'
import { isGuillotineLeague } from '@/lib/guillotine/GuillotineLeagueConfig'
import { getChoppedRosterIds } from '@/lib/guillotine/guillotineGuard'
import { nativeGuillotineState } from '@/lib/league/nativeFormatPatch'
import { guillyHoldWakeAt } from './guilly-held-claims'
import { recordChopReleaseClaim } from '@/lib/guillotine/choppedReleases'
import { CHOP_AUCTION_WAIVER_MESSAGE, loadChopAuctionHeldPlayerIds } from '@/lib/guillotine/chopAuctionHold'
import { loadWaiverRunPhaseGate } from './season-phase-gate'
import { DROPPER_RECLAIM_MESSAGE, droppedPlayerHoldPolicy, loadDroppedPlayerHolds, maxHoldHours, type DroppedPlayerHold } from './dropped-player-waivers'
import { currentSeasonRosterId } from '@/lib/league-runtime/seasonRosterLink'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { copyGenericFaabToRedraft } from '@/lib/league/faabMirror'
import { isRedraftLeagueMovesLocked } from '@/lib/redraft/tradeMoveLock'
import { ensureSeasonRosterLinksBeforeMove } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import {
  isFantraxProspectId,
  resolveNhlProspectClaimAward,
  type ProspectFreeAgencyLeague,
} from './nhlProspectFreeAgency'
import { isSoccerYouthFreeAgentId, resolveSoccerYouthClaimAward } from './soccerYouthFreeAgency'

/** What a chopped Guilly team's claim fails with at the run (see the chopped-team guard in the run below). */
export const CHOPPED_TEAM_CLAIM_MESSAGE = 'This team has been chopped, so it can no longer win waiver claims.'

/** Why a run settled nothing on purpose, leaving every pending claim pending (reported through `opts.onSkip`). */
export type WaiverRunSkipReason =
  | 'league_moves_locked'
  | 'run_in_progress'
  | 'guillotine_chop_pending'
  /** The commissioner paused waiver processing. */
  | 'processing_locked'
  /** Today is a Free-agents or Locked day on the league's daily schedule. */
  | 'not_a_waiver_day'
  /** Every pending claim is on a player still in his drop hold, or inside a blind-auction window. */
  | 'claims_not_due'
  /** A Guilly league whose chopped teams could not be read: nothing is settled rather than risk awarding one. */
  | 'guillotine_state_unreadable'

type ClaimRow = {
  id: string
  leagueId: string
  rosterId: string
  addPlayerId: string
  dropPlayerId: string | null
  faabBid: number | null
  priorityOrder: number
  status: string
  createdAt?: Date
  metadata?: unknown
  roster: {
    id: string
    platformUserId: string
    redraftRosterId?: string | null
    playerData: unknown
    faabRemaining: number | null
    waiverPriority: number | null
  }
}

function outcomeFromFailureMessage(msg: string): WaiverClaimOutcomeCode {
  const m = msg.toLowerCase()
  if (m.includes('locked by the commissioner')) return 'blocked_by_roster_lock'
  if (m.includes('insufficient faab')) return 'insufficient_faab'
  if (m.includes('no longer available')) return 'player_no_longer_available'
  if (m.includes('frozen')) return 'blocked_by_lineup_lock'
  if (m.startsWith('position limit:')) return 'blocked_by_position_limit'
  if (m.includes('roster full') || m.includes('drop player not on roster')) return 'invalid_due_to_roster'
  return 'failed'
}

type GuillyDetectionLeague = {
  platform?: string | null
  leagueType?: string | null
  leagueVariant?: string | null
  guillotineMode?: boolean | null
}

/**
 * Whether the run's league is a Guilly league, however it is marked (2026-12-15). A native league is
 * read from its own columns (`nativeGuillotineState`); any other league counts when a Guilly column
 * says so or it has a Guilly config row (`isGuillotineLeague`). `leagueVariant` alone is NOT the test:
 * league creation leaves it null on every native Guilly league.
 */
async function isGuillyLeagueForWaiverRun(leagueId: string, league: GuillyDetectionLeague): Promise<boolean> {
  const native = nativeGuillotineState(league)
  if (native !== null) return native
  if (
    league.guillotineMode === true ||
    league.leagueType === 'guillotine' ||
    String(league.leagueVariant ?? '').toLowerCase() === 'guillotine'
  ) {
    return true
  }
  // No Guilly mark on the row: only a leftover config row could still make it one. A config row that
  // cannot be read leaves the league as its own columns describe it (not Guilly), as before this check.
  try {
    return await isGuillotineLeague(leagueId)
  } catch (err) {
    console.warn('[waiver-wire] Guilly config row unreadable; league treated as its columns describe it', { leagueId, err })
    return false
  }
}

type ProcessWaiverOpts = {
  processedByUserId?: string | null
  runType?: string
  idempotencyKey?: string | null
  onSkip?: (reason: WaiverRunSkipReason) => void
}

/**
 * 🛑 ONLY THE CRON TOOK A LOCK, SO TWO RUNS FOR ONE LEAGUE COULD OVERLAP. `processLeagueWaiversJob`
 * holds `waiver:league:{id}`, but the commissioner's "Process waivers", the manual process route,
 * FCFS-immediate processing on every claim submit and the workers all called straight in here. Each run
 * builds its own "who is rostered" map from one read and writes rosters from that read, so two runs
 * settling the same league could both award one player, or the later write could erase the earlier
 * one's award and FAAB spend. In Guilly that is the released-roster auction.
 *
 * Every run now serializes on `waiver:process:{leagueId}`, taken HERE so no caller can skip it. It is a
 * different key from the cron's, because the cron already holds that one around this call and the lock
 * is not re-entrant.
 *   - Busy: wait briefly for the other run to finish, then skip. Its claims stay pending; nothing is lost.
 *   - The lock cannot be read at all (infrastructure): run anyway, loudly. A broken lock table must not
 *     stop every league's waivers; the per-roster compare-and-set below still refuses a lost update.
 */
export async function processWaiverClaimsForLeague(
  leagueId: string,
  opts?: ProcessWaiverOpts,
): Promise<ProcessedClaimResult[]> {
  const out = await withLeagueWaiverLock(leagueId, 'waiver-process', () => processWaiverClaimsForLeagueLocked(leagueId, opts))
  if (out.ran) return out.value
  console.info(`[waiver-process] league ${leagueId} skipped: another waiver run is in progress; pending claims stay pending`)
  opts?.onSkip?.('run_in_progress')
  return []
}

async function processWaiverClaimsForLeagueLocked(
  leagueId: string,
  opts?: ProcessWaiverOpts,
): Promise<ProcessedClaimResult[]> {
  // Before any claim is planned: an unlinked team's won claims would never reach the season roster.
  await ensureSeasonRosterLinksBeforeMove(leagueId)
  if (opts?.idempotencyKey != null) {
    logEngineInvariantOptional(assertNonEmptyIdempotencyKey(opts.idempotencyKey), 'waiver_process.idempotency_key', {
      leagueId,
    })
  }

  if (opts?.idempotencyKey && String(opts.idempotencyKey).trim() !== '') {
    const recent = await (prisma as any).waiverRun.findMany({
      where: { leagueId, status: 'completed' },
      orderBy: { runAt: 'desc' },
      take: 30,
      select: { id: true, metadata: true },
    })
    const key = String(opts.idempotencyKey)
    const dup = recent.some(
      (r: { metadata: unknown }) =>
        r.metadata &&
        typeof r.metadata === 'object' &&
        !Array.isArray(r.metadata) &&
        (r.metadata as Record<string, unknown>).idempotencyKey === key,
    )
    if (dup) {
      return []
    }
  }

  const locked = await getLeagueWaiverState(leagueId).catch(() => null)
  if (locked?.processingLocked) {
    opts?.onSkip?.('processing_locked')
    return []
  }

  // 🛑 The commissioner's "Lock all roster moves" (`League.lockAllMoves`), re-read when the run executes:
  // a claim filed before the lock went on must not settle while it is on. Nothing is touched — no run
  // row, no claim update — so every claim stays pending and the first run after the lift settles it.
  // A commissioner's manual run is exempt, like `commissionerOverride` in the waiver and trade runtimes.
  if (opts?.runType !== 'manual' && (await isRedraftLeagueMovesLocked(leagueId))) {
    console.info(`[waiver-process] league ${leagueId} skipped: the commissioner has locked all roster moves; pending claims stay pending`)
    opts?.onSkip?.('league_moves_locked')
    return []
  }

  const [effectiveSettings, league, pendingClaims, allRosters, leagueTeams] = await Promise.all([
    getEffectiveLeagueWaiverSettings(leagueId),
    (prisma as any).league.findUnique({
      where: { id: leagueId },
      select: { id: true, name: true, season: true, rosterSize: true, leagueType: true, isDynasty: true, leagueVariant: true, guillotineMode: true, sport: true, settings: true, timezone: true, waiverHours: true, platform: true, irSlots: true },
    }),
    (prisma as any).waiverClaim.findMany({
      where: { leagueId, status: 'pending' },
      include: {
        roster: {
          select: {
            id: true,
            platformUserId: true,
            redraftRosterId: true,
            playerData: true,
            faabRemaining: true,
            waiverPriority: true,
          },
        },
      },
    }),
    (prisma as any).roster.findMany({
      where: { leagueId },
      select: { id: true, playerData: true, waiverPriority: true, faabRemaining: true },
    }),
    (prisma as any).leagueTeam
      .findMany({
        where: { leagueId },
        select: { id: true, externalId: true, currentRank: true },
      })
      .catch(() => []),
  ])

  if (!league) return []
  /*
   * A switching league made official here (lib/league/switching): only teams that switched make their
   * waiver moves on AllFantasy. A claim from a team still on the old platform is left pending and never
   * settles here, since that team's roster is copied in from the platform and the next copy would undo it.
   * Every league that is not official runs every claim, as before.
   */
  if (isOfficialOnAllFantasy(league.settings)) {
    const kept = claimsRunOnAllFantasy(league.settings, leagueTeams as Array<{ id: string; externalId: string | null }>, pendingClaims)
    pendingClaims.splice(0, pendingClaims.length, ...kept)
  }
  if (league.leagueVariant === 'survivor_guillotine') {
    const cutoff = (league.settings as { survivorGuillotine?: { waiversNotBefore?: string } } | null)?.survivorGuillotine?.waiversNotBefore
    if (cutoff && (!Number.isFinite(Date.parse(cutoff)) || Date.now() < Date.parse(cutoff))) return []
  }
  // 🛑 A Guilly week's chop lands BEFORE the run that follows it (lib/guillotine/chopBeforeWaivers.ts):
  // run first and the doomed team wins claims while bids on its players fail. Nothing is touched — every
  // claim stays pending for the first run after the chop. A commissioner's manual run is exempt, as from
  // every other hold here.
  if (opts?.runType !== 'manual') {
    const chop = await guillotineChopPendingForWaivers(leagueId, league)
    if (chop.hold) {
      console.info(`[waiver-process] league ${leagueId} skipped: week ${chop.week}'s Guilly chop has not landed; pending claims stay pending`)
      opts?.onSkip?.('guillotine_chop_pending')
      return []
    }
  }
  /*
   * 🛑 ONE ROSTER OBJECT PER TEAM FOR THE WHOLE RUN. Each claim row arrives with its OWN copy of its
   * roster, and only the awarded claim's copy was refreshed after an award. A team winning two claims
   * in one run had the second award written from the stale copy: the first player vanished from
   * `playerData` and the second bid was charged against the balance before the first one.
   */
  {
    const shared = new Map<string, unknown>()
    for (const c of pendingClaims as Array<{ rosterId: string; roster: unknown }>) {
      const seen = shared.get(c.rosterId)
      if (seen) c.roster = seen
      else shared.set(c.rosterId, c.roster)
    }
  }
  // Per-day schedule: an automated run on a Free-agents or Locked day processes nothing (guards stale
  // engine processing days). A commissioner's manual run is never blocked.
  /*
   * 🛑 A RUN THAT SETTLES NOTHING MUST SAY SO AND MOVE THE CLOCK (2026-11-26). These returns used to be
   * silent: the job finished "completed", the idempotency key (league + UTC day of nextRunAt) was spent,
   * nextRunAt never moved, and every later 5-minute discovery reused the spent key — so the claims were
   * never settled. Each one now reports a skip (the job is not completed) and moves nextRunAt to the
   * next real run.
   */
  if (isAutomatedWaiverRunBlocked(league.settings, new Date(), league.timezone, opts?.runType)) {
    await refreshLeagueWaiverNextRunAt(leagueId, new Date(Date.now() + 60_000)).catch(() => null)
    opts?.onSkip?.('not_a_waiver_day')
    return []
  }
  const specialtySpec = getSpecialtySpecByVariant(league.leagueVariant ?? null)
  const rosterGuard = specialtySpec?.rosterGuard
  const configuredWaiverType =
    effectiveSettings.normalizedWaiverType ?? normalizeWaiverTypeForEngine(effectiveSettings.waiverType)
  // A commissioner's per-day schedule (lib/waivers/dailyWaiverSchedule.ts) may name THIS day's type
  // (Mon reverse standings, Tue rolling …). Null — no schedule, or a non-processing day reached by
  // a manual run — keeps the configured type. FCFS leagues are never overridden.
  const dayWaiverType =
    configuredWaiverType === 'fcfs'
      ? null
      : resolveEngineWaiverTypeForDate(league.settings, new Date(), league.timezone)
  const waiverType = dayWaiverType ?? configuredWaiverType
  const tiebreakRule =
    (effectiveSettings.tiebreakRule ?? effectiveSettings.waiverEngineConfig?.faab_tiebreaker ?? '')
      .toString()
      .trim()
      .toLowerCase() || 'priority_lowest_first'
  const faabMinBid = effectiveSettings.faabMinBid ?? 0
  const allowZeroFaab = effectiveSettings.allowZeroFaabBid

  const rankByPlatformUserId = new Map<string, number>()
  for (const t of (leagueTeams as { externalId: string; currentRank: number | null }[]) || []) {
    if (t.externalId != null && t.currentRank != null) rankByPlatformUserId.set(t.externalId, t.currentRank)
  }

  const rosteredByPlayer = new Map<string, string>()
  for (const r of allRosters as { id: string; playerData: unknown }[]) {
    const ids = getRosterPlayerIds(r.playerData)
    for (const id of ids) rosteredByPlayer.set(id, r.id)
  }

  // Guilly blind FAAB auction (lib/guillotine/blindWaiverCutoff.ts): inside the window, claims made since
  // it opened wait for the run so every bid on a chopped roster competes together. A manual
  // commissioner run is not held.
  const blindCutoffAsOf = new Date()
  const blindCutoff = opts?.runType === 'manual' ? null : await guillotineClaimsCutoff(leagueId, blindCutoffAsOf, league)
  /*
   * 🛑 A RUN INSIDE A GUILLY HOLD MUST COME BACK WHEN THE HOLD ENDS (2026-12-15, ./guilly-held-claims.ts).
   * This run settles the claims older than the cutoff and then moves nextRunAt to the league's next
   * scheduled run. On a weekly schedule that is next week, past the end of the hold, and by then the
   * run is held again by that week's pending chop — so the bids on a chopped roster went out about a
   * week late. The next run is now no later than the instant the hold ends. Null (no hold in force:
   * every league that is not a blind-hold Guilly league, and a manual run) leaves the schedule as it was.
   */
  const holdWakeAt = (completes: boolean): Promise<Date | null> =>
    guillyHoldWakeAt({
      leagueId,
      league,
      cutoff: blindCutoff,
      heldAsOf: blindCutoffAsOf,
      own: { key: opts?.idempotencyKey, completes },
      nextScheduledRunAfter: (from) =>
        nextScheduledWaiverRunAfter(
          from,
          {
            processingDayOfWeek: effectiveSettings.processingDayOfWeek,
            processingTimeUtc: effectiveSettings.processingTimeUtc,
            processingDays: effectiveSettings.processingDays,
          },
          { settings: league.settings, timezone: league.timezone },
        ),
    }).catch((err: unknown) => {
      // The wake-up is an improvement on the schedule, never a condition of the run: without it the
      // league keeps the next scheduled run it would have had before.
      console.warn('[waiver-wire] Guilly hold wake-up not worked out; the next run stays on the schedule', { leagueId, err })
      return null
    })
  const dueClaims = blindCutoff
    ? (pendingClaims as Array<ClaimRow & { createdAt: Date | string }>).filter((c) => new Date(c.createdAt) < blindCutoff)
    : (pendingClaims as ClaimRow[])

  const orderedAll = orderClaimsForProcessing(
    dueClaims as ClaimRow[],
    waiverType,
    rankByPlatformUserId,
    tiebreakRule,
  )

  if (orderedAll.length === 0) {
    // Only a blind-auction cutoff can empty this here (pendingClaims was non-empty to be discovered).
    if (pendingClaims.length > 0) opts?.onSkip?.('claims_not_due')
    return []
  }

  // Season phase (season-phase-policy.ts): in a closed or first-come offseason, with rosters locked
  // for the playoffs, or for a team out of the title bracket under the alive-only rule, a claim fails
  // with the reason. Read once per run; an unreadable phase keeps the regular season's rules.
  const phaseRefusal = await loadWaiverRunPhaseGate(leagueId).catch(() => (): string | null => null)
  // A dropped player on waivers (dropped-player-waivers.ts) cannot go back to the team that dropped
  // him: that claim fails. Every other claim on him waits — it stays pending, untouched, until the
  // first run after his hold ends, and there competes with the other claims on him in the order
  // above, like any claim. An unreadable hold processes nothing this run rather than run a held
  // player's claims early; they are all still pending for the next one.
  const runAt = new Date()
  const holdPolicy = droppedPlayerHoldPolicy({
    normalizedWaiverType: configuredWaiverType,
    waiverHours: league.waiverHours,
    waiverEngineConfig: effectiveSettings.waiverEngineConfig,
    sport: league.sport ? String(league.sport) : null,
  })
  let dropHolds: Map<string, DroppedPlayerHold> = new Map()
  if (maxHoldHours(holdPolicy) > 0) {
    try {
      dropHolds = await loadDroppedPlayerHolds(leagueId, holdPolicy, {
        now: runAt,
        playerIds: Array.from(new Set(orderedAll.map((c) => String(c.addPlayerId)))),
        // A Guilly chop's players settle in the blind FAAB run, not after a drop hold
        // (lib/waiver-wire/dropped-player-waivers.ts header). The free-agent path still holds them.
        includeChopReleases: false,
      })
    } catch (err) {
      console.warn('[waiver-wire] dropped-player holds unreadable; waiver run deferred', { leagueId, err })
      return []
    }
  }
  // A Guilly chop-night auction's players (lib/guillotine/chopAuctionHold.ts): a claim on one FAILS with the reason
  // below, so the auction and the waiver run can never both award him. Unreadable while the league has the auction on:
  // nothing is settled this run (every claim stays pending), as with an unreadable drop hold above.
  let auctionHeld: Set<string> = new Set()
  if (league.guillotineMode) {
    try {
      auctionHeld = await loadChopAuctionHeldPlayerIds(leagueId, league.settings, { now: runAt })
    } catch (err) {
      console.warn('[waiver-wire] chop auction hold unreadable; waiver run deferred', { leagueId, err })
      return []
    }
  }
  const ordered = orderedAll.filter((c) => {
    const hold = dropHolds.get(String(c.addPlayerId))
    return !(hold && hold.until > runAt && hold.droppedByRosterId !== c.rosterId)
  })
  const deferredHeldClaimCount = orderedAll.length - ordered.length
  if (ordered.length === 0) {
    // Every claim waits on a drop hold: the next run is the first scheduled one after the earliest hold ends.
    const holdEnds = orderedAll
      .map((c) => dropHolds.get(String(c.addPlayerId))?.until)
      .filter((d): d is Date => d instanceof Date && d.getTime() > runAt.getTime())
    const earliest = holdEnds.length ? new Date(Math.min(...holdEnds.map((d) => d.getTime()))) : null
    // This run is reported as a skip, so its job runs again: its own day key stays usable (completes: false).
    const wakeAt = await holdWakeAt(false)
    await refreshLeagueWaiverNextRunAt(leagueId, runAt, earliest, { markRan: true, ...(wakeAt ? { notAfter: wakeAt } : {}) }).catch(() => null)
    opts?.onSkip?.('claims_not_due')
    return []
  }

  /*
   * 🛑 A CHOPPED TEAM NEVER WINS A CLAIM, IN ANY GUILLY LEAGUE (2026-12-15). The only refusal was the
   * specialty `rosterGuard` below, looked up by `league.leagueVariant` — and creation leaves that null on
   * every native Guilly league, so the guard never ran. A team that filed a no-drop claim, was chopped,
   * and still had its FAAB was awarded the player over a team still alive. The league is now recognised
   * however it is marked, and the chopped teams are read once, before the run opens.
   * Unreadable: nothing is settled and the run says so (a skip, so the next tick tries again) — every
   * claim stays pending rather than one going to a team that may be out.
   */
  let choppedRosterIds: Set<string> = new Set()
  if (await isGuillyLeagueForWaiverRun(leagueId, league)) {
    try {
      choppedRosterIds = new Set(await getChoppedRosterIds(leagueId))
    } catch (err) {
      console.warn('[waiver-wire] chopped Guilly teams unreadable; waiver run deferred', { leagueId, err })
      opts?.onSkip?.('guillotine_state_unreadable')
      return []
    }
  }

  const waiverRun = await (prisma as any).waiverRun.create({
    data: {
      leagueId,
      runType: opts?.runType ?? 'scheduled',
      status: 'running',
      processedByUserId: opts?.processedByUserId ?? null,
      metadata: {
        claimCount: ordered.length,
        ...(deferredHeldClaimCount > 0 ? { deferredHeldClaimCount } : {}),
        ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
      },
    },
  })
  const runId: string = waiverRun.id
  const waiverRunStartedAt = Date.now()

  const results: ProcessedClaimResult[] = []
  // The same limit trades and the draft use (lib/league/rosterLimit.ts): active spots, IR / taxi aside.
  const rosterLimit = leagueRosterLimit(league, 20)
  const { limit: rosterSize, counts: rosterCounts } = rosterLimit
  // An imported roster over the provider's IR spots is reported once per run, never refused.
  const irOverflowReported = new Set<string>()
  // NHL dynasty `fantrax:` claims only (nhlProspectFreeAgency.ts, AWARD TIME): the league fields the
  // rule needs, read once and only when such a claim is reached, so every other run reads nothing new.
  let prospectLeague: Promise<ProspectFreeAgencyLeague | null> | null = null
  const loadProspectLeague = () =>
    (prospectLeague ??= (prisma as any).league
      .findUnique({ where: { id: leagueId }, select: { sport: true, isDynasty: true, leagueType: true } })
      .catch(() => null) as Promise<ProspectFreeAgencyLeague | null>)
  const resultRows: Array<{
    claimId: string | null
    rosterId: string
    addPlayerId: string
    dropPlayerId: string | null
    faabDelta: number | null
    priorityBefore: number | null
    priorityAfter: number | null
    rosterApplied: boolean
    resultType: string
    metadata?: Record<string, unknown>
  }> = []

  /*
   * 🛑 ROLLING ORDER IS RE-READ AFTER EVERY AWARD (2026-11-26). The order used to be sorted once, so a
   * team at priority 1 with three claims won all three before priority 2 got one — the winner's move to
   * the back of the line changed nothing until the next run. Each team's roster object is shared across
   * its claims (above) and refreshed after an award, so re-sorting the queue by the CURRENT priority
   * gives every team its next claim in turn, the way rolling waivers are run by hand.
   */
  /*
   * AF Commissioner waiver extras (lib/waivers/waiverExtras.ts), read once per run:
   *  - rebuild priority: once the playoffs begin, teams out of the bracket claim first (FAAB: they win ties);
   *  - conditional claims: "get A; if I lose A, try B" — the first claim WON in a group ends that group;
   *  - second chance: a FAAB bid that loses by <= maxGap moves that team's next claim in the group to the front.
   */
  const extras = readWaiverExtras(league.settings)
  const rebuildIds: Set<string> = extras.rebuildPriority ? await loadRebuildPriorityRosterIds(leagueId).catch(() => new Set<string>()) : new Set()
  const rebuildFirst = (a: ClaimRow, b: ClaimRow) => Number(rebuildIds.has(b.rosterId)) - Number(rebuildIds.has(a.rosterId))
  const groupOf = (c: ClaimRow): string | null => {
    if (!extras.conditionalClaims) return null
    const meta = c.metadata && typeof c.metadata === 'object' && !Array.isArray(c.metadata) ? (c.metadata as Record<string, unknown>) : null
    const g = meta?.conditionalGroup
    return typeof g === 'string' && g.trim() ? `${c.rosterId}:${g.trim()}` : null
  }
  const wonGroups = new Set<string>()
  const winningBidByPlayer = new Map<string, number>()

  const queue = [...ordered]
  if (rebuildIds.size > 0) {
    if (waiverType === 'faab') queue.sort((a, b) => (b.faabBid ?? 0) - (a.faabBid ?? 0) || rebuildFirst(a, b))
    else queue.sort(rebuildFirst) // stable: the waiver order holds within each side
  }
  const rollingNow = (a: ClaimRow, b: ClaimRow) =>
    rebuildFirst(a, b) ||
    (a.roster?.waiverPriority ?? 999) - (b.roster?.waiverPriority ?? 999) ||
    a.priorityOrder - b.priorityOrder
  /** Second chance: indices into `queue` that must not be re-sorted away from the front this turn. */
  let pinnedFront: ClaimRow | null = null
  while (queue.length > 0) {
    if (waiverType === 'rolling' && !pinnedFront) queue.sort(rollingNow)
    pinnedFront = null
    const claim = queue.shift()!
    const group = groupOf(claim)
    try {
    const roster = claim.roster
    const pushFail = async (msg: string, extra?: Record<string, unknown>) => {
      const oc = outcomeFromFailureMessage(msg)
      const prevMeta =
        claim.metadata && typeof claim.metadata === 'object' && !Array.isArray(claim.metadata)
          ? (claim.metadata as Record<string, unknown>)
          : {}
      await (prisma as any).waiverClaim.update({
        where: claimSnapshotWhere(claim),
        data: {
          status: 'failed',
          processedAt: new Date(),
          resultMessage: msg,
          metadata: { ...prevMeta, outcomeCode: oc, ...extra },
        },
      })
      resultRows.push({
        claimId: claim.id,
        rosterId: claim.rosterId,
        addPlayerId: claim.addPlayerId,
        dropPlayerId: claim.dropPlayerId ?? null,
        faabDelta: null,
        priorityBefore: roster.waiverPriority ?? null,
        priorityAfter: roster.waiverPriority ?? null,
        rosterApplied: false,
        resultType: 'failed',
        metadata: { reason: msg, outcomeCode: oc, ...extra },
      })
      results.push({
        claimId: claim.id,
        rosterId: claim.rosterId,
        success: false,
        addPlayerId: claim.addPlayerId,
        dropPlayerId: claim.dropPlayerId ?? undefined,
        faabBid: claim.faabBid ?? null,
        message: msg,
        waiverRunId: runId,
        outcomeCode: oc,
      })
    }

    // Conditional claims: an earlier choice in this group was already won this run.
    if (group && wonGroups.has(group)) {
      await pushFail(CONDITIONAL_SKIPPED_MESSAGE)
      continue
    }

    if (await isCommissionerRosterLocked(leagueId, claim.rosterId)) {
      await pushFail('This roster is locked by the commissioner.')
      continue
    }
    const waiversFrozen = await isWaiverFrozenForRoster(leagueId, claim.rosterId).catch(() => false)
    if (waiversFrozen) {
      await pushFail("Roster's waiver moves are frozen by an active Survivor idol effect.")
      continue
    }
    if (league.leagueVariant === 'survivor_guillotine' &&
        await prisma.survivorGuillotineChop.count({ where: { leagueId, rosterId: claim.rosterId, reversedAt: null } })) {
      await pushFail('Eliminated Survivor Guilly rosters cannot win waiver claims.')
      continue
    }
    if (choppedRosterIds.has(claim.rosterId)) {
      await pushFail(CHOPPED_TEAM_CLAIM_MESSAGE)
      continue
    }
    if (rosterGuard && !(await rosterGuard(leagueId, claim.rosterId))) {
      await pushFail('Roster cannot make waiver claims (eliminated or inactive).')
      continue
    }

    const phaseBlock = phaseRefusal(claim.rosterId)
    if (phaseBlock) {
      await pushFail(phaseBlock)
      continue
    }

    let addId = claim.addPlayerId
    const dropId = claim.dropPlayerId

    if (dropHolds.get(String(addId))?.droppedByRosterId === claim.rosterId) {
      await pushFail(DROPPER_RECLAIM_MESSAGE)
      continue
    }

    if (auctionHeld.has(String(addId))) {
      await pushFail(CHOP_AUCTION_WAIVER_MESSAGE)
      continue
    }

    const ownerRosterId = rosteredByPlayer.get(addId)
    if (ownerRosterId) {
      const earlier =
        ownerRosterId !== claim.rosterId
          ? 'Player no longer available (awarded to another team in this run).'
          : 'Player no longer available.'
      await pushFail(earlier, { competingRosterId: ownerRosterId })
      // Second chance: lost a FAAB bid by no more than the commissioner's gap → this team's next claim
      // in the same group goes to the front of the queue (it still has to be legal and available).
      if (extras.secondChance.enabled && waiverType === 'faab' && ownerRosterId !== claim.rosterId) {
        const winning = winningBidByPlayer.get(addId)
        const gap = winning != null ? winning - (claim.faabBid ?? 0) : Infinity
        const g = groupOf(claim)
        if (g && gap >= 0 && gap <= extras.secondChance.maxGap) {
          const nextIdx = queue.findIndex((c) => groupOf(c) === g)
          if (nextIdx > 0) {
            const [next] = queue.splice(nextIdx, 1)
            queue.unshift(next!)
            pinnedFront = next!
          }
        }
      }
      continue
    }

    // A `fantrax:` prospect claim: the submit-time rule again, now (nhlProspectFreeAgency.ts, AWARD
    // TIME). He may have been linked to an NHL identity since — then he is awarded under his pro id,
    // or fails if that man is on a roster already. Every other claim skips this block entirely.
    let prospectAliases: string[] = []
    let claimedProspectId: string | null = null
    if (isFantraxProspectId(addId) || isSoccerYouthFreeAgentId(addId)) {
      // SOCCER academy youth (`apifootball:`) get the same award-time rule (soccerYouthFreeAgency.ts).
      const decision = await (isFantraxProspectId(addId) ? resolveNhlProspectClaimAward : resolveSoccerYouthClaimAward)(
        prisma as never,
        await loadProspectLeague(),
        addId,
        claim.rosterId,
        rosteredByPlayer,
      )
      if (decision.kind === 'fail') {
        await pushFail(decision.message, decision.extra)
        continue
      }
      prospectAliases = decision.aliases
      if (decision.playerId !== addId) {
        claimedProspectId = addId
        addId = decision.playerId
      }
    }

    // The redraft engine (the hourly window run, the waiver runtime's add) awards into
    // `RedraftRosterPlayer` only, which `rosteredByPlayer` above never reads: without this the run
    // could award a man that engine already put on another team (redraftRosterHolder.ts — native
    // leagues, newest season, the claiming team's own row excluded). Checked on the id actually awarded.
    const redraftHolder = await redraftHolderOtherThan(prisma, { leagueId, genericRosterId: claim.rosterId, playerId: addId })
    if (redraftHolder) {
      await pushFail('Player no longer available.', { competingRedraftRosterId: redraftHolder })
      continue
    }

    const irOverflow = irOverflowReported.has(claim.rosterId) ? null : importedIrOverflow(roster.playerData, rosterLimit)
    if (irOverflow) {
      irOverflowReported.add(claim.rosterId)
      console.warn(`[waiver-process] league ${leagueId} roster ${claim.rosterId}: IR holds ${irOverflow.held} players against ${irOverflow.slots} imported IR spots (not enforced)`)
    }
    const needDrop = countTowardRosterLimit(roster.playerData, rosterCounts) >= rosterSize && !dropId
    if (needDrop) {
      await pushFail('Roster full; no drop specified')
      continue
    }

    if (dropId && !rosterContainsPlayer(roster.playerData, dropId)) {
      await pushFail('Drop player not on roster')
      continue
    }

    // The drop rules again, now: game started, undroppable list, weekly drop limit (transaction-eligibility.ts).
    if (dropId) {
      const overridesOn = commissionerOverrideAllowed(
        effectiveSettings.waiverEngineConfig ?? {},
        effectiveSettings.commissionerOverrideRules ?? null,
      )
      const dropRefusal = await waiverRunDropRefusal({
        leagueId,
        rosterId: claim.rosterId,
        dropPlayerId: dropId,
        playerData: roster.playerData,
        league,
        engineConfig: (effectiveSettings.waiverEngineConfig ?? {}) as Record<string, unknown>,
        maxDropsPerWeek: effectiveSettings.maxDropsPerWeek ?? null,
        bypassWeeklyDropLimit: overridesOn && getCommissionerOverrides(claim.metadata).bypassWeeklyDropLimit === true,
      }).catch(() => null)
      if (dropRefusal) {
        await pushFail(dropRefusal)
        continue
      }
    }

    const bid = claim.faabBid ?? 0
    const faabRem = roster.faabRemaining ?? 0
    const bypassInsufficientFaab =
      commissionerOverrideAllowed(
        effectiveSettings.waiverEngineConfig ?? {},
        effectiveSettings.commissionerOverrideRules ?? null,
      ) && getCommissionerOverrides(claim.metadata).bypassInsufficientFaab

    let faabSpent: number | null = null
    if (waiverType === 'faab') {
      if (!allowZeroFaab && bid <= 0) {
        await pushFail('This league requires a FAAB bid greater than zero.')
        continue
      }
      if (bid < faabMinBid) {
        await pushFail(`Minimum FAAB bid is $${faabMinBid}.`)
        continue
      }
      if (bid > faabRem && !bypassInsufficientFaab) {
        await pushFail('Insufficient FAAB')
        continue
      }
      faabSpent = Math.min(bid, faabRem)
    }

    let newPlayerData = addPlayerToRosterData(roster.playerData, addId)
    if (dropId) newPlayerData = removePlayerFromRosterData(newPlayerData, dropId)
    // The position limit again, now: an earlier claim in this run, or a trade since, may have filled the spot.
    const overPosition = await positionLimitRefusal(league, roster.playerData, newPlayerData)
    if (overPosition) {
      await pushFail(overPosition)
      continue
    }
    const priorityBefore = roster.waiverPriority ?? null
    /** Rolling: winner moves to the back of the line (max priority + 1). Standard: order is fixed for the period. */
    const isRolling = waiverType === 'rolling'
    let newWaiverPriority: number | undefined
    let priorityAfter: number | null = priorityBefore
    if (isRolling) {
      const maxPri = Math.max(
        0,
        ...(allRosters as { waiverPriority: number | null }[]).map((r) => r.waiverPriority ?? 0),
      )
      newWaiverPriority = maxPri + 1
      priorityAfter = newWaiverPriority
    }

    /*
     * Native scoring reads `RedraftRosterPlayer`, not `playerData` — without this an awarded
     * player never scores and the dropped one keeps scoring. Survivor Guillotine writes its own
     * rows above, so it is excluded here rather than written twice.
     */
    const pirate = isPirateLeague(league)
    const rosterMoves = {
      leagueId,
      acquisitionType: 'waiver' as const,
      moves: [
        { playerId: addId, fromRosterId: null, toRosterId: claim.rosterId },
        ...(dropId ? [{ playerId: dropId, fromRosterId: claim.rosterId, toRosterId: null }] : []),
      ],
      playerDataByRoster: new Map([[claim.rosterId, newPlayerData]]),
    }
    const redraftMoveWrites = league.leagueVariant === 'survivor_guillotine' || pirate
      ? [] : await planRedraftRosterMoveWrites(prisma, rosterMoves)

    // While a dynasty draft is pending the permanent link still names last
    // season. Settle the debit and priority with the incoming roster move.
    const target = league.leagueVariant !== 'survivor_guillotine' && isDynastyFamilyLeague(league)
      && (faabSpent != null || newWaiverPriority != null)
      ? await currentSeasonRosterId(prisma, league, roster.redraftRosterId ?? null) : null
    const settlementWrites = (db: any) => [
      ...(target ? [db.redraftRoster.updateMany({
        where: { id: target, leagueId, season: { status: { not: 'complete' } } },
        data: {
          ...(faabSpent != null && { faabBalance: Math.max(0, faabRem - faabSpent) }),
          ...(newWaiverPriority != null && { waiverPriority: newWaiverPriority }),
        },
      })] : []),
      db.waiverClaim.update({
        where: claimSnapshotWhere(claim),
        data: { status: 'processed', processedAt: new Date(), resultMessage: 'Awarded' },
      }),
      db.roster.update({
        // Compare-and-set (`isRosterSnapshotConflict`): written only if the roster is still what this run
        // read. An instant add, a FAAB trade or a Guilly chop's FAAB split in between leaves the claim
        // pending for the next run instead of being overwritten.
        where: rosterSnapshotWhere(claim.rosterId, roster),
        data: {
          playerData: newPlayerData,
          ...(faabSpent != null && { faabRemaining: Math.max(0, faabRem - faabSpent) }),
          ...(newWaiverPriority != null && { waiverPriority: newWaiverPriority }),
        },
      }),
      db.waiverTransaction.create({
        data: {
          leagueId,
          sportType: league.sport ?? null,
          rosterId: claim.rosterId,
          claimId: claim.id,
          waiverRunId: runId,
          addPlayerId: addId,
          dropPlayerId: dropId,
          faabSpent,
          waiverPriorityBefore: priorityBefore,
          waiverPriorityAfter: priorityAfter ?? null,
        },
      }),
    ]


    if (league.leagueVariant === 'survivor_guillotine') {
      try {
        await prisma.$transaction(async tx => {
          const origin = (claim.metadata as { originRedraftClaimId?: string } | null)?.originRedraftClaimId
          if (origin) {
            const source = await tx.redraftWaiverClaim.updateMany({ where: { id: origin, status: 'pending' }, data: { status: 'approved', processedAt: new Date() } })
            if (source.count !== 1) throw new Error('Source scoring claim changed before settlement.')
          }
          await applyLegacyWaiverToCanonical(tx, { leagueId, rosterId: claim.rosterId, addPlayerId: addId, dropPlayerId: dropId, faabSpent, claimId: claim.id, originRedraftClaimId: origin, priorityAfter: priorityAfter ?? undefined })
          for (const write of settlementWrites(tx)) await write
          const linked = await tx.roster.findFirst({ where: { id: claim.rosterId, leagueId }, select: { redraftRosterId: true } })
          if (linked?.redraftRosterId) await mirrorCanonicalRosters(tx, [linked.redraftRosterId])
        })
      } catch (error) {
        if (isClaimSnapshotConflict(error) || isRosterSnapshotConflict(error)) throw error
        await pushFail(error instanceof Error ? error.message : 'Native waiver settlement failed; no roster changes were applied.')
        continue
      }
    } else if (pirate || league.leagueType === 'salary_cap' || league.leagueVariant === 'salary_cap') {
      try {
        await prisma.$transaction(async (tx) => {
          if (!pirate) {
            const { settleSalaryCapAcquisition } = await import('@/lib/salary-cap/ContractBidService')
            await settleSalaryCapAcquisition(tx, { leagueId, rosterId: claim.rosterId, addPlayerId: addId,
              dropPlayerId: dropId, bid: faabSpent, previousRosterData: roster.playerData,
              contractYears: faabSpent == null ? undefined : readContractYears(claim.metadata) })
          }
          const moves = await planRedraftRosterMoveWrites(tx, rosterMoves)
          for (const write of [...settlementWrites(tx), ...moves]) await write
        }, { isolationLevel: 'Serializable', ...(!pirate && { timeout: 20_000 }) })
      } catch (error) {
        if (isClaimSnapshotConflict(error) || isRosterSnapshotConflict(error) ||
            (error instanceof Error && 'code' in error && error.code === 'P2034')) throw error
        await pushFail(error instanceof Error ? error.message : 'Waiver settlement failed.')
        continue
      }
    } else {
      await (prisma as any).$transaction([...settlementWrites(prisma), ...redraftMoveWrites])
    }

    // Survivor Guilly wrote faabBalance itself, above; every other native league copies it across.
    if (!target && faabSpent != null && league.leagueVariant !== 'survivor_guillotine') {
      await copyGenericFaabToRedraft(prisma, [claim.rosterId])
    }

    // A Guilly award on a chopped team's player: record who won him and the bid. Never fails the award.
    if (league.guillotineMode) {
      await recordChopReleaseClaim({ leagueId, playerId: addId, rosterId: claim.rosterId, winningBid: faabSpent }).catch((error) => {
        console.error('[waiver-process] chop release claim not recorded', { leagueId, claimId: claim.id, error: error instanceof Error ? error.message : String(error) })
      })
    }

    rosteredByPlayer.set(addId, claim.rosterId)
    winningBidByPlayer.set(addId, faabSpent ?? claim.faabBid ?? 0)
    if (group) wonGroups.add(group)
    // A prospect award: every id he is known by, so a later claim in this run on any of them fails.
    for (const alias of prospectAliases) rosteredByPlayer.set(alias, claim.rosterId)
    if (dropId) rosteredByPlayer.delete(dropId)

    if (newWaiverPriority != null) {
      const row = (allRosters as { id: string; waiverPriority: number | null }[]).find((r) => r.id === claim.rosterId)
      if (row) row.waiverPriority = newWaiverPriority
      // The team's shared roster object: the rolling queue re-sorts on it before the next claim.
      if (claim.roster) claim.roster.waiverPriority = newWaiverPriority
    }

    resultRows.push({
      claimId: claim.id,
      rosterId: claim.rosterId,
      addPlayerId: addId,
      dropPlayerId: dropId,
      faabDelta: faabSpent != null ? -faabSpent : null,
      priorityBefore,
      priorityAfter: priorityAfter ?? null,
      rosterApplied: true,
      resultType: 'awarded',
      // Awarded under his pro id: the claim row keeps the `fantrax:` id it was filed with.
      ...(claimedProspectId ? { metadata: { claimedPlayerId: claimedProspectId } } : {}),
    })

    const uid = roster.platformUserId?.trim()
    if (uid) {
      void resolveLeagueSport(leagueId).then((sport) =>
        recordAfLearningEvent({
          eventType: 'waiver_claim_awarded',
          sport,
          leagueId,
          userId: uid,
          source: 'waiver_process_engine',
          payload: {
            claimId: claim.id,
            addPlayerId: addId,
            dropPlayerId: dropId ?? null,
            faabSpent: faabSpent ?? null,
            waiverRunId: runId,
          },
        }),
      )
    }

    results.push({
      claimId: claim.id,
      rosterId: claim.rosterId,
      success: true,
      addPlayerId: addId,
      dropPlayerId: dropId ?? undefined,
      faabSpent: faabSpent ?? undefined,
      message: 'Awarded',
      waiverRunId: runId,
      outcomeCode: 'won',
    })

    const fresh = await (prisma as any).roster.findUnique({
      where: { id: claim.rosterId },
      select: { faabRemaining: true, waiverPriority: true, playerData: true },
    })
    if (fresh) {
      claim.roster.faabRemaining = fresh.faabRemaining
      claim.roster.waiverPriority = fresh.waiverPriority
      claim.roster.playerData = fresh.playerData
    }
    } catch (error) {
      // A newer override/cancellation or another processor won. The guarded
      // award transaction rolls back its roster and ledger writes. Leave a
      // changed pending claim for the next run to evaluate with fresh metadata.
      if (isClaimSnapshotConflict(error)) continue
      if (!isRosterSnapshotConflict(error)) throw error
      // A Roster P2025 is either the compare-and-set losing a race (the roster still exists: leave the
      // claim pending for the next run) or the roster being gone, which stays the hard failure it was.
      const stillThere = await (prisma as any).roster.findUnique({ where: { id: claim.rosterId }, select: { id: true } })
      if (!stillThere) throw error
    }
  }

  if (resultRows.length > 0) {
    await (prisma as any).waiverResult.createMany({
      data: resultRows.map((r) => ({
        waiverRunId: runId,
        claimId: r.claimId,
        leagueId,
        rosterId: r.rosterId,
        addPlayerId: r.addPlayerId,
        dropPlayerId: r.dropPlayerId,
        faabDelta: r.faabDelta,
        priorityBefore: r.priorityBefore,
        priorityAfter: r.priorityAfter,
        rosterApplied: r.rosterApplied,
        resultType: r.resultType,
        metadata: r.metadata ?? undefined,
      })),
    })
  }

  await (prisma as any).waiverRun.update({
    where: { id: runId },
    data: {
      status: 'completed',
      metadata: {
        claimCount: ordered.length,
        resultCount: results.length,
        ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
      },
    },
  })

  const rostersAfter = await (prisma as any).roster.findMany({
    where: { leagueId },
    select: { id: true, waiverPriority: true, faabRemaining: true },
    orderBy: { waiverPriority: 'asc' },
  })
  // This run settled claims, so its job completes and its day key is spent (completes: true).
  const wakeAt = await holdWakeAt(true)
  await upsertLeagueWaiverStateAfterRun(leagueId, {
    schedule: {
      processingDayOfWeek: effectiveSettings.processingDayOfWeek,
      processingTimeUtc: effectiveSettings.processingTimeUtc,
      processingDays: effectiveSettings.processingDays,
    },
    league: { settings: league.settings, timezone: league.timezone },
    ...(wakeAt ? { notAfter: wakeAt } : {}),
    priorityOrder: rostersAfter.map((x: { id: string; waiverPriority: number | null; faabRemaining: number | null }) => ({
      rosterId: x.id,
      waiverPriority: x.waiverPriority,
      faabRemaining: x.faabRemaining,
    })),
  }).catch(() => {})

  await onWaiverRunComplete(leagueId, results).catch(() => {})
  recordProductEvent(ENGAGEMENT.WAIVER_RUN, {
    meta: {
      leagueId,
      runId,
      durationMs: Date.now() - waiverRunStartedAt,
      claimCount: ordered.length,
      resultCount: results.length,
      waiverType,
      sport: league?.sport ? String(league.sport) : null,
      runType: opts?.runType ?? 'scheduled',
    },
  })
  return results
}

/** Exported for deterministic unit tests (FAAB / priority / rolling tie-breaks). */
/**
 * Reverse standings: the WORST team claims first. `LeagueTeam.currentRank` 1 is first place
 * (standings are read `orderBy currentRank asc`), so the highest rank number goes first. A team
 * with no rank yet goes after every ranked team rather than ahead of them.
 */
/**
 * A team's standing. `LeagueTeam.externalId` is the provider manager id in an IMPORTED league but the
 * Roster id in a NATIVE one (createCanonicalLeagueInTransaction), so the rank is looked up under both —
 * looking up only the manager id left every native team unranked, and reverse standings (and the FAAB
 * reverse-standings tiebreak) silently fell back to claim order (2026-11-26).
 */
function standingOf(c: ClaimRow, rankByTeamKey: Map<string, number>): number | undefined {
  return rankByTeamKey.get(c.roster?.platformUserId ?? '') ?? rankByTeamKey.get(c.rosterId)
}

function worstStandingFirst(a: ClaimRow, b: ClaimRow, rankByPlatformUserId: Map<string, number>): number {
  const rankA = standingOf(a, rankByPlatformUserId)
  const rankB = standingOf(b, rankByPlatformUserId)
  if (rankA === rankB) return 0
  if (rankA == null) return 1
  if (rankB == null) return -1
  return rankB - rankA
}

export function orderClaimsForProcessing(
  claims: ClaimRow[],
  waiverType: string,
  rankByPlatformUserId: Map<string, number>,
  tiebreakRule: string = 'priority_lowest_first',
): ClaimRow[] {
  if (waiverType === 'faab') {
    return [...claims].sort((a, b) => {
      const bidA = a.faabBid ?? 0
      const bidB = b.faabBid ?? 0
      if (bidB !== bidA) return bidB - bidA
      const tb = tiebreakRule
      if (tb === 'reverse_standings' || tb === 'reverse_standings_order') {
        const byStanding = worstStandingFirst(a, b, rankByPlatformUserId)
        if (byStanding !== 0) return byStanding
      }
      if (tb === 'earliest_claim' || tb === 'earliest_claim_timestamp') {
        const ta = (a as any).createdAt
        const tbAt = (b as any).createdAt
        const t1 = ta instanceof Date ? ta.getTime() : typeof ta === 'string' ? new Date(ta).getTime() : 0
        const t2 = tbAt instanceof Date ? tbAt.getTime() : typeof tbAt === 'string' ? new Date(tbAt).getTime() : 0
        if (t1 !== t2) return t1 - t2
      }
      const pA = a.roster?.waiverPriority ?? 999
      const pB = b.roster?.waiverPriority ?? 999
      if (pA !== pB) return pA - pB
      return a.priorityOrder - b.priorityOrder
    })
  }

  if (waiverType === 'reverse_standings') {
    return [...claims].sort((a, b) => {
      const byStanding = worstStandingFirst(a, b, rankByPlatformUserId)
      if (byStanding !== 0) return byStanding
      return a.priorityOrder - b.priorityOrder
    })
  }

  if (waiverType === 'rolling' || waiverType === 'standard') {
    return [...claims].sort((a, b) => {
      const pA = a.roster?.waiverPriority ?? 999
      const pB = b.roster?.waiverPriority ?? 999
      if (pA !== pB) return pA - pB
      return a.priorityOrder - b.priorityOrder
    })
  }

  if (waiverType === 'fcfs') {
    return [...claims].sort((a, b) => {
      const at = (a as any).createdAt
      const bt = (b as any).createdAt
      const ta = at instanceof Date ? at.getTime() : typeof at === 'string' ? new Date(at).getTime() : 0
      const tb = bt instanceof Date ? bt.getTime() : typeof bt === 'string' ? new Date(bt).getTime() : 0
      return ta - tb
    })
  }

  return [...claims].sort((a, b) => a.priorityOrder - b.priorityOrder)
}
