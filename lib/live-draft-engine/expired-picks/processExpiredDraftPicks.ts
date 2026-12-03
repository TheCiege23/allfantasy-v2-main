/**
 * Server-side expired-pick processor: advances snake/linear drafts when timerEndAt has passed
 * and no browser is open. Uses the same queue-first → BPA flow as slow-draft automation.
 *
 * Auction drafts are advanced too, by the SAME automation an open draft room runs
 * (`runAuctionAutomationTick`): resolve an expired bid, and auto-bid / auto-nominate only where the
 * league's settings already allow it. Before, auctions were skipped here (`auction_not_supported`),
 * so an expired bid only closed while someone had the room open — with everyone gone, an auction
 * sat on one nominated player indefinitely.
 */

import 'server-only'

import { prisma } from '@/lib/prisma'
import { getDraftConfigForLeague } from '@/lib/draft-defaults/DraftRoomConfigResolver'
import { getDraftUISettingsForLeague, isSoftTimerEnabled } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { submitPick } from '@/lib/live-draft-engine/PickSubmissionService'
import { appendPickToRosterDraftSnapshot } from '@/lib/live-draft-engine/RosterAssignmentService'
import { computeTimerStateWithPauseWindow } from '@/lib/live-draft-engine/DraftTimerService'
import { reconcileOvernightDraftTimerForLeague } from '@/lib/live-draft-engine/DraftSessionService'
import { resolveCurrentOnTheClock } from '@/lib/live-draft-engine/CurrentOnTheClockResolver'
import { resolvePickOwner } from '@/lib/live-draft-engine/PickOwnershipResolver'
import { tryQueueAutoPick } from '@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService'
import { submitBestAvailableAutopickForExpiredTimer } from '@/lib/live-draft-engine/autopickBestAvailableSubmit'
import { instantAutopickReason, shouldPickNow } from '@/lib/live-draft-engine/instantAutopick'
import { invalidateLeagueDraftCaches } from '@/lib/league/invalidateLeagueDraftCaches'
import { isLeagueRosterDraftReady } from '@/lib/league/league-roster-draft-gate'
import {
  notifyAutoPickFired,
  notifyDraftIntelPickConfirmation,
  notifyDraftIntelOnClockUrgent,
  notifyDraftIntelQueueReady,
  notifyOnTheClockAfterPick,
  notifyQueuePlayerUnavailable,
} from '@/lib/draft-notifications'
import { publishDraftIntelForUpcomingManagers, sendDraftIntelDm } from '@/lib/draft-intelligence'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { runAuctionAutomationTick } from '@/lib/live-draft-engine/auction'

type SlotOrderEntry = { slot: number; rosterId: string; displayName: string }
type TradedPickRecord = {
  round: number
  originalRosterId: string
  previousOwnerName: string
  newRosterId: string
  newOwnerName: string
}

export type ExpiredPickProcessDetail =
  | { leagueId: string; outcome: 'processed_queue'; rosterId: string; playerName: string }
  | { leagueId: string; outcome: 'processed_bpa'; rosterId: string; playerName: string }
  | { leagueId: string; outcome: 'processed_skip' }
  | { leagueId: string; outcome: 'processed_auction'; actions: string[] }
  | { leagueId: string; outcome: 'skipped'; reason: string }
  | { leagueId: string; outcome: 'error'; message: string }

export type ProcessExpiredDraftPicksSummary = {
  scanned: number
  processed: number
  skipped: number
  errors: Array<{ leagueId: string; message: string }>
  details: ExpiredPickProcessDetail[]
}

async function fireAutopickSideEffects(
  leagueId: string,
  rosterId: string,
  playerName: string,
  queuePlayerUnavailable: boolean | undefined,
  pickLabel: string | null | undefined,
): Promise<void> {
  if (queuePlayerUnavailable) {
    void Promise.resolve(notifyQueuePlayerUnavailable(leagueId, rosterId)).catch(() => {})
  }
  void Promise.resolve(notifyAutoPickFired(leagueId, rosterId, playerName.trim())).catch(() => {})
  void Promise.resolve(notifyDraftIntelPickConfirmation(leagueId, rosterId, playerName.trim())).catch(() => {})
  void Promise.resolve(notifyOnTheClockAfterPick(leagueId)).catch(() => {})
  void (async () => {
    const states = await publishDraftIntelForUpcomingManagers({
      leagueId,
      trigger: 'pick_update',
    }).catch(() => [])
    for (const result of states) {
      const state = result.state
      await sendDraftIntelDm(state).catch(() => null)
      if (state.status === 'active' && state.picksUntilUser === 5 && state.queue[0]) {
        await notifyDraftIntelQueueReady(leagueId, state.rosterId, {
          playerName: state.queue[0].playerName,
          availabilityProbability: state.queue[0].availabilityProbability,
        }).catch(() => null)
      }
      if (state.status === 'on_clock') {
        await notifyDraftIntelOnClockUrgent(leagueId, state.rosterId, {
          playerName: state.queue[0]?.playerName,
          pickLabel: pickLabel ?? undefined,
        }).catch(() => null)
      }
    }
  })()
}

/**
 * Process one league if its draft timer is expired (snake/linear only). Idempotent under concurrency:
 * re-checks session/timer after roster gate; `submitPick` transaction rejects stale pick counts.
 */
export async function processExpiredDraftPickForLeague(
  leagueId: string,
  now: Date = new Date(),
): Promise<ExpiredPickProcessDetail> {
  try {
    if (!(await isLeagueRosterDraftReady(leagueId))) {
      return { leagueId, outcome: 'skipped', reason: 'roster_configuration_incomplete' }
    }

    const uiSettings = await getDraftUISettingsForLeague(leagueId)
    if (!uiSettings.autoPickEnabled) {
      return { leagueId, outcome: 'skipped', reason: 'auto_pick_disabled' }
    }
    // Slice 3 — Soft timer ON: expired clock does nothing. Draft waits for human / commissioner / NPC trigger.
    if (isSoftTimerEnabled(uiSettings)) {
      return { leagueId, outcome: 'skipped', reason: 'soft_timer_enabled' }
    }

    await reconcileOvernightDraftTimerForLeague(leagueId, now)

    const session = await prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      include: { picks: { orderBy: { overall: 'asc' } }, queues: true },
    })
    if (!session) {
      return { leagueId, outcome: 'skipped', reason: 'no_session' }
    }
    if (session.sleeperDraftId) {
      // Sleeper owns this draft — we only mirror it. See the scan filter in
      // processExpiredDraftPicks; this guards the per-league entrypoint too.
      return { leagueId, outcome: 'skipped', reason: 'sleeper_mirrored' }
    }
    if (session.status !== 'in_progress') {
      return { leagueId, outcome: 'skipped', reason: `status_${session.status}` }
    }
    if (session.draftType === 'auction') {
      return { leagueId, outcome: 'skipped', reason: 'auction_not_supported' }
    }
    if (session.cpuAutoPick === false) {
      return { leagueId, outcome: 'skipped', reason: 'cpu_autopick_disabled' }
    }
    const pauseWindow =
      uiSettings.timerMode === 'overnight_pause' && uiSettings.slowDraftPauseWindow
        ? uiSettings.slowDraftPauseWindow
        : null
    const timer = computeTimerStateWithPauseWindow(
      {
        status: session.status,
        timerSeconds: session.timerSeconds,
        timerEndAt: session.timerEndAt,
        pausedRemainingSeconds: session.pausedRemainingSeconds,
        overnightFrozenPickSeconds: session.overnightFrozenPickSeconds ?? null,
      },
      now,
      pauseWindow,
    )
    // Paused (by the commissioner or overnight): nobody picks. A clock still running — or no clock
    // at all — only for a team that picks without waiting (../instantAutopick.ts), checked below.
    if (timer.status !== 'expired' && timer.status !== 'running' && timer.status !== 'none') {
      return { leagueId, outcome: 'skipped', reason: `timer_${timer.status}` }
    }

    const versionAtEntry = session.version
    const timerEndAtEntry = session.timerEndAt?.getTime() ?? null

    const slotOrder = (session.slotOrder as unknown as SlotOrderEntry[]) ?? []
    const tradedPicks = Array.isArray(session.tradedPicks)
      ? (session.tradedPicks as unknown as TradedPickRecord[])
      : []
    const teamCount = session.teamCount
    const totalPicks = session.rounds * teamCount
    const progressPicks = session.picks.map((p) => ({
      overall: p.overall,
      playerName: p.playerName,
      position: p.position,
      pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
    }))
    const current = resolveCurrentOnTheClock({
      totalPicks,
      picks: progressPicks,
      teamCount,
      draftType: session.draftType as 'snake' | 'linear' | 'auction',
      thirdRoundReversal: session.thirdRoundReversal, reversalRound: session.reversalRound ?? null,
      slotOrder,
    })
    if (!current) {
      /*
       * 🛑 A FULL BOARD WITH NOBODY ON THE CLOCK IS A DRAFT WHOSE COMPLETION STEP FAILED. The last
       * pick commits in its own transaction and `completeDraftSession` runs after it; when that one
       * times out the board stays `in_progress` with an expired clock, and until now only a person
       * opening the draft room or roster (`repairDraftCompletionIfBoardFull`) finished it. Measured
       * in the full-season Survivor rehearsal (NHL 20, 2026-10-27): 320/320 picks, still in_progress,
       * so a league nobody opened would never start. This tick is the one caller that is always
       * there, so it finishes the draft here.
       */
      const { isDraftBoardFull } = await import('@/lib/live-draft-engine/draftPickEmpty')
      if (isDraftBoardFull(progressPicks, totalPicks)) {
        const { repairDraftCompletionIfBoardFull } = await import('@/lib/live-draft-engine/postDraftFinalizeArtifacts')
        const completed = await repairDraftCompletionIfBoardFull(leagueId)
        return { leagueId, outcome: 'skipped', reason: completed ? 'board_full_completed' : 'board_full_completion_pending' }
      }
      return { leagueId, outcome: 'skipped', reason: 'no_current_pick' }
    }
    const resolvedOwner = resolvePickOwner(current.round, current.slot, slotOrder, tradedPicks)
    const onClockRosterId = resolvedOwner?.rosterId ?? current.rosterId
    if (!onClockRosterId) {
      return { leagueId, outcome: 'skipped', reason: 'no_on_clock_roster' }
    }
    const instant =
      timer.status === 'expired'
        ? null
        : await instantAutopickReason({ leagueId, draftSessionId: session.id, rosterId: onClockRosterId }).catch(() => null)
    if (!shouldPickNow(timer.status, instant)) {
      return { leagueId, outcome: 'skipped', reason: 'timer_not_expired' }
    }

    const fresh = await prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: {
        version: true,
        timerEndAt: true,
        status: true,
      },
    })
    if (
      !fresh ||
      fresh.status !== 'in_progress' ||
      fresh.version !== versionAtEntry ||
      (fresh.timerEndAt?.getTime() ?? null) !== timerEndAtEntry
    ) {
      return { leagueId, outcome: 'skipped', reason: 'stale_session' }
    }

    const queuePick = await tryQueueAutoPick(leagueId, onClockRosterId)
    if (queuePick.success && queuePick.playerName) {
      invalidateLeagueDraftCaches(leagueId)
      try {
        const lastPick = await prisma.draftPick.findFirst({
          where: { sessionId: session.id },
          orderBy: { overall: 'desc' },
          select: { playerName: true, position: true, team: true, playerId: true, byeWeek: true },
        })
        if (lastPick) {
          await appendPickToRosterDraftSnapshot(leagueId, onClockRosterId, {
            playerName: lastPick.playerName,
            position: lastPick.position,
            team: lastPick.team,
            playerId: lastPick.playerId,
            byeWeek: lastPick.byeWeek,
          }).catch(() => {})
        }
      } catch {
        /* non-fatal */
      }
      void fireAutopickSideEffects(
        leagueId,
        onClockRosterId,
        queuePick.playerName,
        queuePick.queuePlayerUnavailable,
        current.pickLabel,
      )
      return {
        leagueId,
        outcome: 'processed_queue',
        rosterId: onClockRosterId,
        playerName: queuePick.playerName.trim(),
      }
    }

    const mid = await prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: {
        version: true,
        status: true,
        timerEndAt: true,
      },
    })
    if (!mid || mid.status !== 'in_progress') {
      return { leagueId, outcome: 'skipped', reason: 'stale_mid' }
    }
    if (mid.version !== versionAtEntry) {
      return { leagueId, outcome: 'skipped', reason: 'stale_after_queue' }
    }
    if (!instant && mid.timerEndAt && mid.timerEndAt > now) {
      return { leagueId, outcome: 'skipped', reason: 'timer_advanced' }
    }

    const draftRoomConfig = await getDraftConfigForLeague(leagueId)
    const autoPickBehavior = String(draftRoomConfig?.autopick_behavior ?? 'queue-first').toLowerCase()

    // Commit Q — overall this expired-pick processor is targeting; flow
    // it into both submitPick (skip) and the BPA autopick helper so the
    // Commit-M stale-overall guard fires when another writer beats us
    // to the commit.
    // The slot actually on the clock. `picks.length + 1` is wrong once a commissioner has cleared an
    // earlier slot: every autopick was then refused as stale and the draft sat until a person picked.
    const expectedOverall = current.overall ?? session.picks.length + 1

    // A team that asked for a pick is never skipped (../instantAutopick.ts).
    if (autoPickBehavior === 'skip' && !instant) {
      const skip = await submitPick({
        leagueId,
        playerName: '(Skipped)',
        position: 'SKIP',
        rosterId: onClockRosterId,
        source: 'auto',
        expectedOverall,
      })
      if (!skip.success) {
        return { leagueId, outcome: 'error', message: skip.error ?? 'skip_submit_failed' }
      }
      invalidateLeagueDraftCaches(leagueId)
      if (queuePick.queuePlayerUnavailable) {
        void notifyQueuePlayerUnavailable(leagueId, onClockRosterId)
      }
      void notifyOnTheClockAfterPick(leagueId)
      void (async () => {
        const states = await publishDraftIntelForUpcomingManagers({
          leagueId,
          trigger: 'pick_update',
        }).catch(() => [])
        for (const result of states) {
          await sendDraftIntelDm(result.state).catch(() => null)
        }
      })()
      return { leagueId, outcome: 'processed_skip' }
    }

    const bpa = await submitBestAvailableAutopickForExpiredTimer(leagueId, onClockRosterId, expectedOverall)
    if (!bpa.ok) {
      return {
        leagueId,
        outcome: 'skipped',
        reason: bpa.error === 'no_pool' ? 'no_bpa_candidate' : 'bpa_submit_failed',
      }
    }

    invalidateLeagueDraftCaches(leagueId)
    try {
      const lastPick = await prisma.draftPick.findFirst({
        where: { sessionId: session.id },
        orderBy: { overall: 'desc' },
        select: { playerName: true, position: true, team: true, playerId: true, byeWeek: true },
      })
      if (lastPick) {
        await appendPickToRosterDraftSnapshot(leagueId, onClockRosterId, {
          playerName: lastPick.playerName,
          position: lastPick.position,
          team: lastPick.team,
          playerId: lastPick.playerId,
          byeWeek: lastPick.byeWeek,
        }).catch(() => {})
      }
    } catch {
      /* non-fatal */
    }
    void fireAutopickSideEffects(
      leagueId,
      onClockRosterId,
      bpa.pick.playerName,
      queuePick.queuePlayerUnavailable,
      current.pickLabel,
    )
    return {
      leagueId,
      outcome: 'processed_bpa',
      rosterId: onClockRosterId,
      playerName: bpa.pick.playerName.trim(),
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { leagueId, outcome: 'error', message }
  }
}

/**
 * One auction league whose timer has expired: run the room's own automation tick, server-side.
 *
 * ⚠ NOT GATED ON `autoPickEnabled` OR THE SOFT TIMER, AND THAT IS PARITY, NOT AN OVERSIGHT. Closing
 * an expired bid is the auction's clock doing its job, not a pick made on a manager's behalf — the
 * open-room path (`runAutomationTicksThrottled`) runs this tick with no such gate. The parts that DO
 * act for a manager (auto-bid, auto-nominate) are gated inside the tick on the league's own settings.
 *
 * Concurrency with a browser in the room: every resolve / bid / nomination takes the per-league
 * auction lock and re-reads the session under it, and the pick row is unique on (session, overall),
 * so this tick and a room poll racing each other cannot sell one nomination twice.
 */
export async function processExpiredAuctionForLeague(leagueId: string): Promise<ExpiredPickProcessDetail> {
  try {
    if (!(await isLeagueRosterDraftReady(leagueId))) {
      return { leagueId, outcome: 'skipped', reason: 'roster_configuration_incomplete' }
    }
    // The cron is all an unattended room gets: Chimmy bids on the open lot until nobody raises (bounded).
    const tick = await runAuctionAutomationTick(leagueId, { settleChimmyBids: true })
    if (!tick.changed) return { leagueId, outcome: 'skipped', reason: 'auction_no_action' }
    void invalidateLeagueDraftCaches(leagueId)
    return { leagueId, outcome: 'processed_auction', actions: tick.actions.map((a) => a.type) }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { leagueId, outcome: 'error', message }
  }
}

export type ProcessExpiredDraftPicksOptions = {
  now?: Date
  /** Max leagues to scan from DB (safety cap). */
  maxLeagues?: number
}

/**
 * Find in-progress snake/linear/auction drafts with expired timers and process each.
 */
/** Most picks one league gets in one tick when team after team picks without waiting. */
export const INSTANT_CHAIN_MAX_PICKS = 40
/** The tick stops chaining once it has run this long, so one long board cannot hold the cron. */
export const INSTANT_CHAIN_BUDGET_MS = 25_000

export async function processExpiredDraftPicks(
  options: ProcessExpiredDraftPicksOptions = {},
): Promise<ProcessExpiredDraftPicksSummary> {
  const now = options.now ?? new Date()
  const maxLeagues = Math.min(Math.max(options.maxLeagues ?? 40, 1), 200)

  const candidates: Array<{ leagueId: string; draftType: string }> = await prisma.draftSession.findMany({
    where: {
      status: 'in_progress',
      draftType: { in: ['snake', 'linear', 'auction'] },
      timerEndAt: { lte: now },
      // Sleeper-mirrored drafts are never ours to advance. sleeperSync does not write
      // timerEndAt, but a session our engine started BEFORE it was linked to Sleeper can
      // carry a stale one — without this filter, enabling DRAFT_TICK_CRON_ENABLED would
      // autopick into a board the mirror rewrites every tick, in a league we do not run.
      sleeperDraftId: null,
    },
    select: { leagueId: true, draftType: true },
    orderBy: { timerEndAt: 'asc' },
    take: maxLeagues,
  })
  // Drafts whose clock has NOT run out (or is untimed), for a team on the clock that picks without
  // waiting — an autopilot team, or a manager on "Auto-pick me" (../instantAutopick.ts). Each is
  // checked per league and skipped as `timer_not_expired` when the team on the clock is neither.
  const seen = new Set(candidates.map((c) => c.leagueId))
  const running = await prisma.draftSession.findMany({
    where: {
      status: 'in_progress',
      // An auction whose clock is still running is here for the teams Chimmy runs: they nominate on
      // their turn and bid on the open lot (auction/AuctionAutomationService.ts), which an expired-only
      // scan never reaches. With no Chimmy team in the room the tick does nothing.
      draftType: { in: ['snake', 'linear', 'auction'] },
      sleeperDraftId: null,
      OR: [{ timerEndAt: null }, { timerEndAt: { gt: now } }],
    },
    select: { leagueId: true, draftType: true },
    orderBy: { updatedAt: 'asc' },
    take: maxLeagues,
  })
  for (const row of running) {
    if (seen.has(row.leagueId)) continue
    seen.add(row.leagueId)
    candidates.push(row)
  }

  const details: ExpiredPickProcessDetail[] = []
  const errors: Array<{ leagueId: string; message: string }> = []
  let processed = 0
  let skipped = 0

  const isPick = (d: ExpiredPickProcessDetail) =>
    d.outcome === 'processed_queue' || d.outcome === 'processed_bpa' || d.outcome === 'processed_skip' || d.outcome === 'processed_auction'
  const startedAt = Date.now()

  for (const row of candidates) {
    const detail =
      row.draftType === 'auction'
        ? await processExpiredAuctionForLeague(row.leagueId)
        : await processExpiredDraftPickForLeague(row.leagueId, now)
    details.push(detail)
    if (detail.outcome === 'error') {
      errors.push({ leagueId: detail.leagueId, message: detail.message })
      continue
    }
    if (!isPick(detail)) {
      skipped += 1
      continue
    }
    processed += 1
    if (row.draftType === 'auction') continue
    /*
     * KEEP GOING WHILE THE NEXT TEAM PICKS WITHOUT WAITING. One pick a tick is one pick a minute in
     * production, so a board of Chimmy teams with nobody in the draft room took hours: a 12-team,
     * 12-round survivor league is 144 picks. After a pick the clock is fresh, so the next call only
     * picks when the team now on the clock is one that never waits (../instantAutopick.ts) and stops
     * at the first manager who gets their clock. Bounded per league and per tick.
     */
    for (let chained = 0; chained < INSTANT_CHAIN_MAX_PICKS && Date.now() - startedAt < INSTANT_CHAIN_BUDGET_MS; chained++) {
      const next = await processExpiredDraftPickForLeague(row.leagueId, new Date())
      if (next.outcome === 'error') {
        errors.push({ leagueId: next.leagueId, message: next.message })
        break
      }
      if (!isPick(next)) break
      processed += 1
    }
  }

  return {
    scanned: candidates.length,
    processed,
    skipped,
    errors,
    details,
  }
}
