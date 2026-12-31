/**
 * [NEW] lib/big-brother/BigBrotherPhaseStateMachine.ts
 * Week state machine: HOH_OPEN → … → EVICTION_RESOLVED → JURY_UPDATE → RESET_NEXT_WEEK.
 * All transitions are deterministic and auditable. PROMPT 3.
 */

import { prisma } from '@/lib/prisma'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { resolveBigBrotherDeadlines } from './schedule'
import { appendBigBrotherAudit } from './BigBrotherAuditLog'
import { announceVetoUsed, announceVetoWinner, announceVotingOpen } from './BigBrotherChatAnnouncements'
import { getExcludedRosterIds } from './bigBrotherGuard'
import { getEligibleReplacementRosterIds, getFinalNomineeRosterIds } from './BigBrotherNominationEngine'
import { getBigBrotherVetoDetail } from './BigBrotherScores'
import { loadBigBrotherRoundTimingFor } from './roundTiming'
import type { BigBrotherWeekPhase } from './types'

const VALID_PHASES: BigBrotherWeekPhase[] = [
  'HOH_OPEN',
  'HOH_LOCKED',
  'NOMINATION_OPEN',
  'NOMINATION_LOCKED',
  'VETO_DRAW',
  'VETO_CHALLENGE_OPEN',
  'VETO_DECISION_OPEN',
  'REPLACEMENT_NOMINATION_OPEN',
  'VOTING_OPEN',
  'VOTING_LOCKED',
  'EVICTION_RESOLVED',
  'JURY_UPDATE',
  'RESET_NEXT_WEEK',
]

export function isValidPhase(s: string): s is BigBrotherWeekPhase {
  return VALID_PHASES.includes(s as BigBrotherWeekPhase)
}

/** Valid transitions from each phase (deterministic). */
const TRANSITIONS: Record<BigBrotherWeekPhase, BigBrotherWeekPhase[]> = {
  HOH_OPEN: ['HOH_LOCKED'],
  HOH_LOCKED: ['NOMINATION_OPEN'],
  NOMINATION_OPEN: ['NOMINATION_LOCKED'],
  NOMINATION_LOCKED: ['VETO_DRAW', 'VOTING_OPEN'], // VOTING_OPEN at the final three: a Veto could save nobody
  VETO_DRAW: ['VETO_CHALLENGE_OPEN'],
  VETO_CHALLENGE_OPEN: ['VETO_DECISION_OPEN'],
  VETO_DECISION_OPEN: ['REPLACEMENT_NOMINATION_OPEN', 'VOTING_OPEN'], // VOTING_OPEN if veto not used
  REPLACEMENT_NOMINATION_OPEN: ['VOTING_OPEN'],
  VOTING_OPEN: ['VOTING_LOCKED'],
  VOTING_LOCKED: ['EVICTION_RESOLVED'],
  EVICTION_RESOLVED: ['JURY_UPDATE', 'RESET_NEXT_WEEK'],
  JURY_UPDATE: ['RESET_NEXT_WEEK'],
  RESET_NEXT_WEEK: [],
}

export function canTransition(from: BigBrotherWeekPhase, to: BigBrotherWeekPhase): boolean {
  const allowed = TRANSITIONS[from]
  return allowed?.includes(to) ?? false
}

export async function getCyclePhase(cycleId: string): Promise<BigBrotherWeekPhase | null> {
  const cycle = await prisma.bigBrotherCycle.findUnique({
    where: { id: cycleId },
    select: { phase: true },
  })
  if (!cycle?.phase) return null
  return isValidPhase(cycle.phase) ? (cycle.phase as BigBrotherWeekPhase) : 'HOH_OPEN'
}

export async function getCurrentCycleForLeague(leagueId: string): Promise<{ id: string; week: number; phase: string; createdAt: Date; voteDeadlineAt: Date | null; voteOpenedAt: Date | null } | null> {
  const cycle = await prisma.bigBrotherCycle.findFirst({
    where: { leagueId },
    orderBy: { week: 'desc' },
    select: { id: true, week: true, phase: true, createdAt: true, voteDeadlineAt: true, voteOpenedAt: true },
  })
  return cycle
}

/**
 * Transition cycle to a new phase. Validates transition; updates DB; audits.
 */
export async function transitionPhase(
  cycleId: string,
  toPhase: BigBrotherWeekPhase,
  metadata?: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  const cycle = await prisma.bigBrotherCycle.findUnique({
    where: { id: cycleId },
    select: { leagueId: true, configId: true, week: true, phase: true, createdAt: true, voteOpenedAt: true, voteDeadlineAt: true },
  })
  if (!cycle) return { ok: false, error: 'Cycle not found' }

  const from = (isValidPhase(cycle.phase) ? cycle.phase : 'HOH_OPEN') as BigBrotherWeekPhase
  if (!canTransition(from, toPhase)) {
    return { ok: false, error: `Invalid transition from ${from} to ${toPhase}` }
  }

  const now = new Date()
  const timed = toPhase === 'VOTING_OPEN' || toPhase === 'VETO_DECISION_OPEN' || toPhase === 'REPLACEMENT_NOMINATION_OPEN'
  const config = timed ? await getBigBrotherConfig(cycle.leagueId) : null
  // The step opens now; the log row that says so is written below, so it is added here by hand.
  const logged = timed ? await loadBigBrotherRoundTimingFor(cycle.leagueId, { id: cycleId, week: cycle.week }) : null
  const timing = logged ? { ...logged, opened: { ...logged.opened, [toPhase]: now } } : null
  const dates = config ? resolveBigBrotherDeadlines(config, cycle, timing) : null
  const voteOpenedAt = dates?.voting_open && dates.voting_open > now ? dates.voting_open : now
  const changed = await prisma.bigBrotherCycle.updateMany({
    where: { id: cycleId, phase: from },
    data: { phase: toPhase, ...(toPhase === 'VOTING_OPEN' ? { voteOpenedAt, voteDeadlineAt: cycle.voteDeadlineAt ?? dates?.eviction ?? null } : {}) },
  })
  if (changed.count !== 1) return { ok: false, error: 'Cycle changed; refresh and retry' }

  await appendBigBrotherAudit(cycle.leagueId, cycle.configId, 'phase_transition', {
    cycleId,
    week: cycle.week,
    fromPhase: from,
    toPhase,
    ...metadata,
  })
  if (timed) {
    const dueAt = toPhase === 'VOTING_OPEN' ? cycle.voteDeadlineAt ?? dates?.eviction : toPhase === 'VETO_DECISION_OPEN' ? dates?.veto_decision : dates?.replacement
    // The step stands whether or not chat could be reached.
    await announceStep(cycleId, cycle.leagueId, cycle.week, toPhase, dueAt ?? null).catch(() => undefined)
  }
  return { ok: true }
}

/**
 * Tell the house what just opened and how long it has.
 *
 * 🛑 THE VETO AND THE VOTE OPENED IN SILENCE. Only the Head of Household, the nominations and the eviction were posted,
 * so nobody was told who won the Veto, what they did with it, who the final nominees were, or that voting was open.
 * Said here because every path into a step comes through here: the clock, the manager's own screen and Chimmy.
 */
async function announceStep(cycleId: string, leagueId: string, round: number, step: BigBrotherWeekPhase, dueAt: Date | null): Promise<void> {
  const cycle = await prisma.bigBrotherCycle.findUnique({
    where: { id: cycleId },
    select: { hohRosterId: true, vetoWinnerRosterId: true, vetoUsed: true, vetoSavedRosterId: true, replacementNomineeRosterId: true },
  })
  if (!cycle) return
  if (step === 'VETO_DECISION_OPEN' && cycle.vetoWinnerRosterId) {
    const detail = await getBigBrotherVetoDetail(leagueId, round, cycle.vetoWinnerRosterId)
    const cannotBeUsed = (await getEligibleReplacementRosterIds(cycleId)).length === 0
    await announceVetoWinner({ leagueId, week: round, vetoWinnerRosterId: cycle.vetoWinnerRosterId, playerName: detail?.playerName ?? null, points: detail?.points ?? null, dueAt, cannotBeUsed })
  } else if (step === 'REPLACEMENT_NOMINATION_OPEN' && cycle.vetoSavedRosterId) {
    await announceVetoUsed({ leagueId, week: round, vetoWinnerRosterId: cycle.vetoWinnerRosterId, savedRosterId: cycle.vetoSavedRosterId, dueAt })
  } else if (step === 'VOTING_OPEN') {
    const [nomineeRosterIds, evicted, teams] = await Promise.all([getFinalNomineeRosterIds(cycleId), getExcludedRosterIds(leagueId), prisma.roster.count({ where: { leagueId } })])
    if (nomineeRosterIds.length === 0) return
    await announceVotingOpen({
      leagueId, week: round, nomineeRosterIds, vetoWinnerRosterId: cycle.vetoWinnerRosterId, vetoUsed: cycle.vetoUsed,
      replacementRosterId: cycle.replacementNomineeRosterId,
      soleVoterRosterId: teams - new Set(evicted).size <= 3 ? cycle.hohRosterId : null,
      dueAt,
    })
  }
}

/**
 * Create the first cycle (week 1) for a Big Brother league. Idempotent: if week 1 exists, returns it.
 * Commissioner uses this to start the game. PROMPT 6.
 */
export async function createFirstCycleIfNeeded(leagueId: string): Promise<{ ok: boolean; cycleId?: string; week?: number; error?: string }> {
  const config = await prisma.bigBrotherLeagueConfig.findUnique({
    where: { leagueId },
    select: { id: true },
  })
  if (!config) return { ok: false, error: 'Big Brother config not found' }

  const existing = await prisma.bigBrotherCycle.findFirst({
    where: { leagueId },
    orderBy: { week: 'desc' },
    select: { id: true, week: true },
  })
  if (existing) {
    if (existing.week === 1) return { ok: true, cycleId: existing.id, week: 1 }
    return { ok: false, error: 'League already has cycles; use advance to start next week' }
  }

  const cycle = await prisma.bigBrotherCycle.create({
    data: {
      leagueId,
      configId: config.id,
      week: 1,
      phase: 'HOH_OPEN',
    },
    select: { id: true, week: true },
  })
  await appendBigBrotherAudit(leagueId, config.id, 'phase_transition', { event: 'first_cycle_created', cycleId: cycle.id, week: 1 })
  return { ok: true, cycleId: cycle.id, week: cycle.week }
}
