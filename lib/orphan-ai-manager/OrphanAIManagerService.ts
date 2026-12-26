/**
 * Orphan / empty team automated drafter: CPU (rules-based) or AI (optional API, fallback to CPU).
 * Commissioner chooses mode; all actions logged and auditable.
 */

import { prisma } from '@/lib/prisma'
import { getDraftUISettingsForLeague } from '@/lib/draft-defaults/DraftUISettingsResolver'
import { getOrphanRosterIdsForLeague } from './orphanRosterResolver'
import { buildSessionSnapshot } from '@/lib/live-draft-engine/DraftSessionService'
import { submitPick } from '@/lib/live-draft-engine/PickSubmissionService'
import type { SubmitPickResult } from '@/lib/live-draft-engine/PickSubmissionService'
import { DRAFT_PICK_AUCTION_DRAFT, DRAFT_PICK_STALE_OVERALL } from '@/lib/live-draft-engine/pickAuthorityCodes'
import { AUCTION_PICK_ERROR, refusesPickInAuction } from '@/lib/live-draft-engine/auction/auctionPickRule'
import { appendPickToRosterDraftSnapshot } from '@/lib/live-draft-engine/RosterAssignmentService'
import { getPlayerPoolForLeague } from '@/lib/sport-teams/SportPlayerPoolResolver'
import { computeCPUPick } from '@/lib/automated-drafter/CPUDrafterService'
import { computeAIDrafterPick, isAIDrafterProviderAvailable } from '@/lib/automated-drafter/AIDrafterService'
import { getRosterSlotLabelsForLeagueDraft } from '@/lib/draft-room'
import {
  draftPickTradeGraderSource,
  reviewDraftPickSwap,
  type DraftPickSwapSession,
  type DraftPickTradeReview,
} from '@/lib/live-draft-engine/draftPickTradeCanonicalReview'
import type { LeagueSport } from '@prisma/client'
import { getAssignmentForRoster, parseCommissionerAiManagers } from '@/lib/commissioner-ai-draft-manager'
import { mapAiStyleToCpuMode } from '@/lib/commissioner-ai-draft-manager/mapAiStyle'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { ANNUAL_C2C_DRAFT } from '@/lib/live-draft-engine/annualC2CDraft'
import { draftRoundSide, isStartupCollegeDraft } from '@/lib/draft-defaults/startupCollegeDraft'
import { filterCandidatesForRound } from '@/lib/live-draft-engine/draftRoundSideFilter'
import { filterCandidatesForPlayerPool } from '@/lib/live-draft-engine/serverRookieStatus'
import { guardCandidates, loadStarterGuard } from '@/lib/live-draft-engine/autopickStarterGuard'
import { playerPoolForRound, startupTaxiRoundsForDraft } from '@/lib/taxi/startupTaxiRounds'

export type AiManagerAuditAction = 'draft_pick' | 'trade_accept' | 'trade_reject' | 'trade_counter' | 'trade_send' | 'trade_hold'

export interface LogActionInput {
  leagueId: string
  rosterId: string
  action: AiManagerAuditAction
  payload: Record<string, unknown>
  reason: string | null
  triggeredBy: string | null
}

export async function logAction(input: LogActionInput): Promise<void> {
  await (prisma as any).aiManagerAuditLog.create({
    data: {
      leagueId: input.leagueId,
      rosterId: input.rosterId,
      action: input.action,
      payload: input.payload as any,
      reason: input.reason,
      triggeredBy: input.triggeredBy,
    },
  })
}

export interface ExecuteDraftPickForOrphanInput {
  leagueId: string
  triggeredByUserId: string | null
  /**
   * The pick the caller means. When set, a board that has moved on refuses the pick
   * (DRAFT_PICK_STALE_OVERALL) instead of spending the AI on the next one — several rooms can
   * trigger the same automatic pick, and only the first may land.
   */
  expectedOverall?: number
}

export interface ExecuteDraftPickForOrphanResult {
  success: boolean
  error?: string
  /** Pick-authority code from submitPick (e.g. DRAFT_PICK_STALE_OVERALL) when the pick was refused. */
  code?: SubmitPickResult['code']
  pick?: { playerName: string; position: string; overall: number; round: number; slot: number }
  reason?: string
  requestedMode?: 'cpu' | 'ai'
  executedMode?: 'cpu' | 'ai'
  aiProviderAvailable?: boolean
  usedFallback?: boolean
}

/** `hold`: the swap is not graded, so the AI manager takes no action on it. */
export type OrphanAiTradeDecision = 'accept' | 'reject' | 'counter' | 'hold'

export interface OrphanTradeDecisionInput {
  leagueId: string
  /** The acting commissioner, when there is one — membership/commissioner access is already proven. */
  userId?: string | null
  session: DraftPickSwapSession
  /** The ORPHAN roster's side: what it gives and what it gets. */
  give: { round: number; slot: number }
  get: { round: number; slot: number }
  partnerName?: string | null
}

export interface OrphanTradeDecisionResult {
  decision: OrphanAiTradeDecision
  action: 'trade_accept' | 'trade_reject' | 'trade_counter' | 'trade_hold'
  reason: string
  review: DraftPickTradeReview
}

type StrategyProfile = {
  id: 'balanced' | 'value_hunter' | 'upside_chaser' | 'positional_anchor'
  label: string
  defaultMode: 'needs' | 'bpa'
  preferredPositions: string[]
}

const STRATEGY_PROFILES: StrategyProfile[] = [
  {
    id: 'balanced',
    label: 'Balanced Builder',
    defaultMode: 'needs',
    preferredPositions: ['RB', 'WR', 'QB', 'TE'],
  },
  {
    id: 'value_hunter',
    label: 'Value Hunter',
    defaultMode: 'bpa',
    preferredPositions: ['WR', 'RB', 'TE', 'QB'],
  },
  {
    id: 'upside_chaser',
    label: 'Upside Chaser',
    defaultMode: 'needs',
    preferredPositions: ['WR', 'QB', 'RB', 'TE'],
  },
  {
    id: 'positional_anchor',
    label: 'Positional Anchor',
    defaultMode: 'needs',
    preferredPositions: ['QB', 'TE', 'RB', 'WR'],
  },
]

function hashDeterministic(input: string): number {
  let hash = 0
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0
  }
  return hash
}

function resolveStrategyProfile(rosterId: string, sport: string): StrategyProfile {
  const hash = hashDeterministic(`${rosterId}:${sport}`)
  return STRATEGY_PROFILES[hash % STRATEGY_PROFILES.length] ?? STRATEGY_PROFILES[0]
}

function scoreAvailablePlayerForProfile(
  player: { name: string; position: string; adp: number | null },
  profile: StrategyProfile
): number {
  const pos = String(player.position ?? '').toUpperCase()
  const prefIdx = profile.preferredPositions.findIndex((p) => p === pos)
  const positionScore = prefIdx >= 0 ? (profile.preferredPositions.length - prefIdx) * 28 : 0
  const adpScore = player.adp != null && Number.isFinite(player.adp) ? Math.max(0, 220 - player.adp) : 40
  return positionScore + adpScore
}

function buildDeterministicQueuePreview(
  available: Array<{ name: string; position: string; team: string | null; adp: number | null; byeWeek: number | null }>,
  profile: StrategyProfile
) {
  return [...available]
    .map((player, idx) => ({
      idx,
      player,
      score: scoreAvailablePlayerForProfile(player, profile),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return a.idx - b.idx
    })
    .slice(0, 8)
    .map((entry) => entry.player)
}

/**
 * 🛑 THE ORPHAN MANAGER'S TRADE ANSWER IS THE LEAGUE GRADE (2026-11-26) — `draftPickTradeCanonicalReview`,
 * for the orphan's own side. An even (C) grade is accepted: a fair swap. A withheld grade is `hold`: no
 * action on a judgement nobody made.
 */
export async function evaluateOrphanTradeDecision(input: OrphanTradeDecisionInput): Promise<OrphanTradeDecisionResult> {
  const { review } = await reviewDraftPickSwap(
    draftPickTradeGraderSource({ leagueId: input.leagueId, userId: input.userId ?? null }),
    input.session,
    { give: input.give, get: input.get },
    input.partnerName ?? null,
  )
  const decision: OrphanAiTradeDecision =
    review.verdict === 'accept' || review.verdict === 'even'
      ? 'accept'
      : review.verdict === 'counter'
        ? 'counter'
        : review.verdict === 'reject'
          ? 'reject'
          : 'hold'
  const action =
    decision === 'accept' ? 'trade_accept' : decision === 'counter' ? 'trade_counter' : decision === 'reject' ? 'trade_reject' : 'trade_hold'
  return { decision, action, reason: review.summary || review.reasons[0] || 'Trade reviewed.', review }
}

/**
 * If current on-the-clock roster is orphan and AI manager is enabled, compute recommendation and submit pick. Log action.
 */
export async function executeDraftPickForOrphan(
  input: ExecuteDraftPickForOrphanInput
): Promise<ExecuteDraftPickForOrphanResult> {
  const { leagueId, triggeredByUserId } = input
  const uiSettings = await getDraftUISettingsForLeague(leagueId)
  if (!uiSettings.orphanTeamAiManagerEnabled) {
    return { success: false, error: 'Orphan team Chimmy manager is not enabled for this league.' }
  }
  if (uiSettings.executionMode === 'offline') {
    return { success: false, error: 'This is an offline draft: the commissioner enters every pick.' }
  }

  const snapshot = await buildSessionSnapshot(leagueId)
  if (!snapshot || snapshot.status !== 'in_progress' || !snapshot.currentPick) {
    return { success: false, error: 'No draft in progress or no current pick.' }
  }
  // A team with no manager nominates and bids through AuctionAutomationService.
  if (refusesPickInAuction(snapshot.draftType, 'auto')) {
    return { success: false, error: AUCTION_PICK_ERROR, code: DRAFT_PICK_AUCTION_DRAFT }
  }

  if (input.expectedOverall != null && snapshot.currentPick.overall !== input.expectedOverall) {
    return { success: false, error: 'Draft board moved; this pick was already made.', code: DRAFT_PICK_STALE_OVERALL }
  }

  const orphanRosterIds = await getOrphanRosterIdsForLeague(leagueId)
  const currentRosterId = snapshot.currentPick.rosterId
  if (!orphanRosterIds.includes(currentRosterId)) {
    return { success: false, error: 'Current pick is not an orphan roster. Only orphan rosters use Chimmy manager.' }
  }

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, isDynasty: true, leagueType: true, settings: true, taxiSlots: true },
  })
  if (!league) return { success: false, error: 'League not found.' }

  const draftedNames = new Set(snapshot.picks.map((p) => p.playerName))
  const sport = (league.sport as LeagueSport) ?? 'NFL'
  const sessionPool = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { playerPool: true, draftModeLabel: true, rounds: true, devyConfig: true, c2cConfig: true },
  })
  /*
   * A startup college draft (Devy or C2C) takes college players only, and the pool below is the league sport's
   * PROS: every pick this built there was refused, so a team with no manager waited out its whole clock for the
   * timer's auto-pick. It goes straight to that pick, which reads the draft's own board. So does a merged draft's
   * college round.
   */
  if (sessionPool?.draftModeLabel === ANNUAL_C2C_DRAFT || isStartupCollegeDraft(sessionPool) || draftRoundSide(sessionPool, snapshot.currentPick.round) === 'college') {
    const { submitBestAvailableAutopickForExpiredTimer } = await import('@/lib/live-draft-engine/autopickBestAvailableSubmit')
    const overall = snapshot.currentPick.overall
    const result = await submitBestAvailableAutopickForExpiredTimer(leagueId, currentRosterId, input.expectedOverall ?? overall)
    if (!result.ok) return { success: false, error: 'No eligible pick could be made on the draft board.' }
    return {
      success: true,
      pick: { playerName: result.pick.playerName, position: result.pick.position, overall, round: snapshot.currentPick.round, slot: snapshot.currentPick.slot },
      reason: result.pick.reason,
    }
  }
  const pool = await getPlayerPoolForLeague(leagueId, sport, { limit: 500 })
  // Pick validation refuses an ineligible `auto` pick in a rookies-only / veterans-only draft.
  // A taxi round is rookies-only (lib/taxi/startupTaxiRounds.ts), and a refused auto pick would be retried.
  const enabledConfig = (c: unknown) => Boolean(c && typeof c === 'object' && (c as { enabled?: unknown }).enabled === true)
  const taxiRounds = sessionPool
    ? startupTaxiRoundsForDraft({
        settings: league.settings,
        leagueType: league.leagueType,
        isDynasty: league.isDynasty,
        taxiSlots: league.taxiSlots,
        draftModeLabel: sessionPool.draftModeLabel,
        rounds: sessionPool.rounds,
        collegeRoundsEnabled: enabledConfig(sessionPool.devyConfig) || enabledConfig(sessionPool.c2cConfig),
      })
    : []
  const roundPool = playerPoolForRound(sessionPool?.playerPool, snapshot.currentPick.round, taxiRounds)
  const sidePool = await filterCandidatesForRound({ session: sessionPool, round: snapshot.currentPick.round, sport }, pool, (p) => ({
    playerId: p.external_source_id ?? p.player_id,
    playerName: p.full_name,
  }))
  const eligiblePool = await filterCandidatesForPlayerPool(leagueId, roundPool, sidePool, (p) => ({
    playerName: p.full_name,
  }))
  // The pool row's id, kept beside the drafter's name-only candidates: the pick is submitted with it.
  // (It was submitted with none, so an AI manager's pick could finish the draft with a made-up id.)
  const poolIdOf = new Map<string, string>()
  const poolKey = (name: string, position: string | null | undefined) => `${name.trim().toLowerCase()}|${String(position ?? '').trim().toUpperCase()}`
  for (const p of eligiblePool) {
    const id = String(p.external_source_id ?? p.player_id ?? '').trim()
    const key = poolKey(p.full_name, p.position)
    // Two pool rows under one name and position cannot be told apart here: neither id is used.
    if (id) poolIdOf.set(key, poolIdOf.has(key) && poolIdOf.get(key) !== id ? '' : id)
  }
  const available = eligiblePool
    .filter((p) => !draftedNames.has(p.full_name))
    .slice(0, 250)
    .map((p) => ({
      name: p.full_name,
      position: p.position ?? '',
      team: p.team_abbreviation ?? null,
      adp: null as number | null,
      byeWeek: null as number | null,
    }))

  if (available.length === 0) {
    return { success: false, error: 'No available players in pool for this pick.' }
  }

  const myPicks = snapshot.picks.filter((p) => p.rosterId === currentRosterId)
  const teamRoster = myPicks.map((p) => ({ position: p.position }))
  // The same starter guard autopick applies (autopickStarterGuard.ts): once this team's remaining picks
  // only just cover its open starting spots, Chimmy chooses only among players who can start in one.
  const guard = await loadStarterGuard(leagueId, myPicks.map((p) => p.position), snapshot.rounds, sessionPool, {
    round: snapshot.currentPick.round,
    ownRounds: myPicks.map((p) => p.round),
  })
  const candidates = guardCandidates(guard, available, (p) => p.position)
  const rosterSlots = await getRosterSlotLabelsForLeagueDraft(leagueId, String(sport))

  const isSuperflex = (() => {
    const normalizedSlots = rosterSlots.map((slot) => String(slot || '').toUpperCase())
    return (
      normalizedSlots.includes('SUPER_FLEX') ||
      normalizedSlots.includes('SUPERFLEX') ||
      normalizedSlots.includes('OP') ||
      normalizedSlots.filter((slot) => slot === 'QB').length >= 2
    )
  })()

  const requestedMode = uiSettings.orphanDrafterMode ?? 'cpu'
  const aiProviderAvailable = isAIDrafterProviderAvailable()
  const shouldAttemptAIMode = requestedMode === 'ai' && aiProviderAvailable
  const strategyProfile = resolveStrategyProfile(currentRosterId, String(sport))
  const queuePreview = buildDeterministicQueuePreview(candidates, strategyProfile)

  const dsAi = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { commissionerAiManagers: true },
  })
  const commissionerBlob = parseCommissionerAiManagers((dsAi as { commissionerAiManagers?: unknown } | null)?.commissionerAiManagers)
  const commissionerAssign = getAssignmentForRoster(commissionerBlob, currentRosterId)
  const modeFromCommissioner = commissionerAssign ? mapAiStyleToCpuMode(commissionerAssign.aiStyle) : null

  const cpuInput = {
    available: candidates,
    teamRoster,
    rosterSlots,
    round: snapshot.currentPick.round,
    slot: snapshot.currentPick.slot,
    totalTeams: snapshot.teamCount,
    sport: String(sport),
    isDynasty: league.isDynasty ?? false,
    isSF: isSuperflex,
    mode: modeFromCommissioner ?? strategyProfile.defaultMode,
    // Deterministic strategy queue gives each orphan AI manager a stable "brain."
    queueFirst: queuePreview,
  }

  const pickResult = shouldAttemptAIMode
    ? await computeAIDrafterPick(cpuInput, { useAIProvider: true })
    : computeCPUPick(cpuInput)

  if (!pickResult) {
    return { success: false, error: 'Could not compute pick (no available players or recommendation).' }
  }
  const executedMode = pickResult.drafterMode === 'ai' ? 'ai' : 'cpu'
  const usedFallback = requestedMode === 'ai' && executedMode === 'cpu'

  const submitResult = await submitPick({
    leagueId,
    playerName: pickResult.player.name,
    position: pickResult.player.position,
    team: pickResult.player.team ?? null,
    playerId: poolIdOf.get(poolKey(pickResult.player.name, pickResult.player.position)) || null,
    rosterId: currentRosterId,
    source: 'auto',
    ...(input.expectedOverall != null ? { expectedOverall: input.expectedOverall } : {}),
  })

  if (!submitResult.success) {
    return { success: false, error: submitResult.error, code: submitResult.code }
  }

  const reasonBits = [
    usedFallback
      ? aiProviderAvailable
        ? 'Chimmy mode fell back to deterministic CPU execution for this pick.'
        : 'Chimmy providers unavailable; deterministic CPU fallback executed.'
      : null,
    `${strategyProfile.label} profile.`,
    pickResult.reason,
    pickResult.narrative,
  ].filter(Boolean)
  const reason = reasonBits.join(' ').trim() || pickResult.reason
  await logAction({
    leagueId,
    rosterId: currentRosterId,
    action: 'draft_pick',
    payload: {
      playerName: pickResult.player.name,
      position: pickResult.player.position,
      team: pickResult.player.team,
      round: snapshot.currentPick.round,
      slot: snapshot.currentPick.slot,
      overall: snapshot.currentPick.overall,
      confidence: pickResult.confidence,
      requestedMode,
      drafterMode: executedMode,
      aiProviderAvailable,
      usedFallback,
      narrative: pickResult.narrative ?? undefined,
      strategyProfile: {
        id: strategyProfile.id,
        label: strategyProfile.label,
        defaultMode: strategyProfile.defaultMode,
        preferredPositions: strategyProfile.preferredPositions,
      },
      queuePreview: queuePreview.slice(0, 3).map((p) => ({
        name: p.name,
        position: p.position,
        team: p.team,
      })),
    },
    reason,
    triggeredBy: triggeredByUserId,
  })

  try {
    await appendPickToRosterDraftSnapshot(leagueId, currentRosterId, {
      playerName: pickResult.player.name,
      position: pickResult.player.position,
      team: pickResult.player.team ?? null,
      playerId: null,
      byeWeek: null,
    }).catch(() => {})
  } catch (_) {}

  return {
    success: true,
    pick: {
      playerName: pickResult.player.name,
      position: pickResult.player.position,
      overall: snapshot.currentPick.overall,
      round: snapshot.currentPick.round,
      slot: snapshot.currentPick.slot,
    },
    reason,
    requestedMode,
    executedMode,
    aiProviderAvailable,
    usedFallback,
  }
}

/**
 * Get recent AI manager audit entries for commissioner status.
 */
export async function getRecentAuditEntries(
  leagueId: string,
  options?: { limit?: number; rosterId?: string }
): Promise<Array<{ id: string; rosterId: string; action: string; payload: unknown; reason: string | null; triggeredBy: string | null; createdAt: Date }>> {
  const where: { leagueId: string; rosterId?: string } = { leagueId }
  if (options?.rosterId) where.rosterId = options.rosterId
  const rows = await (prisma as any).aiManagerAuditLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: options?.limit ?? 20,
    select: { id: true, rosterId: true, action: true, payload: true, reason: true, triggeredBy: true, createdAt: true },
  })
  return rows
}
