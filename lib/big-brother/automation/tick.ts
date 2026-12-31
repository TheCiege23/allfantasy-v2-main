import { prisma } from '@/lib/prisma'
import { runAutomation, type AutomationRunInput } from '../BigBrotherAutomationService'
import { applyBigBrotherSetupRules } from '../bigBrotherSetupRulesApply'
import { getCurrentCycleForLeague } from '../BigBrotherPhaseStateMachine'
import { loadBigBrotherRoundTimingFor, loadBigBrotherSeasonPlan } from '../roundTiming'
import { BB_DEADLINES, deadlineForPhase, type DeadlineConfig } from '../schedule'
import type { BigBrotherSeasonPlan } from '../seasonPlan'
import { ensureBigBrotherSeasonStarted } from '../startBigBrotherSeason'
import type { BigBrotherWeekPhase } from '../types'
import type { BbAutomationTickInput, BbAutomationTickResult } from './types'

/** A whole round has eleven steps; a double eviction week never plays two of them in one sweep. */
const MAX_STEPS_PER_SWEEP = 12
/** Steps that need nobody's decision. */
const AUTOMATIC_STEPS: BigBrotherWeekPhase[] = ['HOH_LOCKED', 'NOMINATION_LOCKED', 'VETO_CHALLENGE_OPEN', 'EVICTION_RESOLVED', 'JURY_UPDATE', 'RESET_NEXT_WEEK']

type CurrentCycle = NonNullable<Awaited<ReturnType<typeof getCurrentCycleForLeague>>>
type DueStep = { action: AutomationRunInput['action']; deadline: Date | null; decision: boolean }

/** What this round needs next, or null when it is waiting for a manager or a kickoff. */
async function dueStep(leagueId: string, config: DeadlineConfig, cycle: CurrentCycle, plan: BigBrotherSeasonPlan | null, now: Date): Promise<DueStep | null> {
  const phase = cycle.phase as BigBrotherWeekPhase
  if (AUTOMATIC_STEPS.includes(phase)) return { action: 'tick', deadline: null, decision: false }
  if (!plan) {
    if (phase === 'VOTING_LOCKED') return { action: 'tick', deadline: null, decision: false }
    const deadline = deadlineForPhase(config, cycle, phase)
    return deadline && deadline <= now ? { action: BB_DEADLINES.find(e => e.phase === phase && e.action)?.action ?? 'tick', deadline, decision: true } : null
  }
  // The scores decide the Head of Household, so the only question is whether they are in.
  if (phase === 'HOH_OPEN') return { action: 'auto_hoh', deadline: null, decision: false }
  const timing = await loadBigBrotherRoundTimingFor(leagueId, cycle, plan)
  // A vote being counted is still a vote: a tie left to the commissioner keeps the vote's own deadline.
  const step = phase === 'VOTING_LOCKED' ? 'VOTING_OPEN' : phase
  const deadline = deadlineForPhase(config, cycle, step, timing)
  const due = deadline != null && deadline <= now
  if (phase === 'VETO_DRAW') return due ? { action: 'veto_draw', deadline: null, decision: false } : null
  if (due) return { action: BB_DEADLINES.find(e => e.phase === step && e.action)?.action ?? 'tick', deadline, decision: true }
  // Nothing is due, but at the end of the game some decisions have only one answer (runAutomation knows which).
  return phase === 'NOMINATION_OPEN' || phase === 'VETO_DECISION_OPEN' ? { action: 'tick', deadline: null, decision: false } : null
}

/** The saved plan, without starting anything. */
async function peekBigBrotherGame(leagueId: string) {
  const plan = await loadBigBrotherSeasonPlan(leagueId)
  return plan ? { state: 'playing' as const, plan, justStarted: false } : { state: 'run_by_hand' as const, plan: null, justStarted: false as const }
}

export async function runBigBrotherAutomationTick(input: BbAutomationTickInput = {}): Promise<BbAutomationTickResult> {
  const dryRun = input.dryRun === true
  const now = input.now ?? new Date()
  const errors: string[] = []
  let processed = 0, skipped = 0
  const configs = await prisma.bigBrotherLeagueConfig.findMany({
    where: { weekProgressionPaused: false, ...(input.forceLeagueId ? { leagueId: input.forceLeagueId } : {}) },
  })
  for (const config of configs) {
    try {
      // Leagues created before setup choices reached the game get them once (../bigBrotherSetupRulesApply.ts).
      if (!dryRun) await applyBigBrotherSetupRules(config.leagueId, now)
      if (config.weekProgressionPaused) { skipped++; continue }
      // Starts the game once the league has drafted; a dry run only looks.
      const game = dryRun ? await peekBigBrotherGame(config.leagueId) : await ensureBigBrotherSeasonStarted(config.leagueId, now)
      if (game.state !== 'playing' && game.state !== 'run_by_hand') { skipped++; continue }
      let moved = 0
      let decided = false
      /*
       * A season being played moves through every step that needs nobody (the draw, the results, the next round) in one
       * sweep, and stops at the first one a manager owes. At most one deadline is applied per sweep: after an outage an
       * overdue league must not lose every decision window at once. A league run by hand keeps one step per sweep.
       */
      for (let step = 0; step < (game.plan ? MAX_STEPS_PER_SWEEP : 1); step++) {
        const cycle = await getCurrentCycleForLeague(config.leagueId)
        if (!cycle) break
        const next = await dueStep(config.leagueId, config, cycle, game.plan, now)
        if (!next || (next.decision && decided)) break
        if (dryRun) { moved++; break }
        const result = await runAutomation({ leagueId: config.leagueId, action: next.action, now, game, ...(game.plan ? { deadline: next.deadline } : {}) })
        if (!result.ok) { errors.push(`${config.leagueId}: ${result.error ?? 'Automation failed'}`); break }
        if (result.actionTaken?.startsWith('skipped') || !result.actionTaken) break
        moved++
        decided ||= next.decision
      }
      if (moved) processed++
      else skipped++
    } catch (error) { errors.push(`${config.leagueId}: ${error instanceof Error ? error.message : 'Automation failed'}`) }
  }
  return { ok: errors.length === 0, processed, skipped, errors, dryRun,
    message: `${dryRun ? '[dryRun] ' : ''}BB automation: ${processed} ${dryRun ? 'would process' : 'processed'}, ${skipped} skipped, ${errors.length} errors.` }
}
