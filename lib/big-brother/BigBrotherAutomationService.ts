import { prisma } from '@/lib/prisma'
import { getBigBrotherConfig } from './BigBrotherLeagueConfig'
import { getCurrentCycleForLeague, transitionPhase } from './BigBrotherPhaseStateMachine'
import { runAutoNomination, runAutoReplacementNominee } from './BigBrotherNominationEnforcement'
import { selectVetoCompetitors, setVetoWinner } from './BigBrotherVetoEngine'
import { getEligibleHOHRosterIds, assignHOH } from './BigBrotherHOHEngine'
import { resolveHOHWinner, resolveVetoWinner } from './BigBrotherChallengeEngine'
import { getBigBrotherVetoScores, getBigBrotherWeeklyScores } from './BigBrotherScores'
import { applyHaveNotChallengeScorePenalty, applyHaveNotWaiverPenalties } from './BigBrotherHaveNotPenaltyService'
import { resolveHaveNotRosterIdsForCycle } from './BigBrotherChatChannels'
import { announceCommissionerNeeded, announceHOHWinner, announceVetoDraw } from './BigBrotherChatAnnouncements'
import { closeEviction } from './BigBrotherEvictionService'
import { advanceBigBrotherFinale, isFinaleReached } from './BigBrotherFinaleService'
import { getExcludedRosterIds } from './bigBrotherGuard'
import { getEligibleReplacementRosterIds } from './BigBrotherNominationEngine'
import { loadBigBrotherRoundTimingFor } from './roundTiming'
import { resolveBigBrotherDeadlines } from './schedule'
import { fantasyWeekForRound, isDoubleEvictionRound } from './seasonPlan'
import { ensureBigBrotherSeasonStarted, openNextBigBrotherRound, type BigBrotherGameState } from './startBigBrotherSeason'
import type { BigBrotherWeekPhase } from './types'

export interface AutomationRunInput {
  leagueId: string
  action?: 'tick' | 'close_eviction' | 'auto_nominate' | 'veto_draw' | 'veto_decision_timeout' | 'auto_replacement' | 'lock_voting' | 'auto_hoh' | 'auto_veto'
  systemUserId?: string | null
  now?: Date
  /** The game's state, when the caller has just read it (./automation/tick.ts). */
  game?: BigBrotherGameState
  /**
   * The step's deadline, when it has passed. The step then ends with whatever is there: nothing waits on a person any
   * longer, except a decision the league leaves to its commissioner, who gets one more day (six hours in a double
   * eviction week). Left out by a person's own button, which never decides on anybody's behalf.
   */
  deadline?: Date | null
}
const HOUR_MS = 3_600_000
export interface AutomationRunResult { ok: boolean; cycleId?: string; phase?: string; actionTaken?: string; error?: string }

/** One safe operation per call. The sweep decides when configured deadlines are due. */
export async function runAutomation(input: AutomationRunInput): Promise<AutomationRunResult> {
  const { leagueId, systemUserId } = input
  const now = input.now ?? new Date()
  const config = await getBigBrotherConfig(leagueId)
  if (!config) return { ok: false, error: 'Not a Big Brother league' }
  if (config.weekProgressionPaused) return { ok: true, actionTaken: 'skipped_paused' }
  const game = input.game ?? await ensureBigBrotherSeasonStarted(leagueId, now)
  if (game.state !== 'playing' && game.state !== 'run_by_hand') return { ok: true, actionTaken: `skipped_${game.state}` }
  const plan = game.plan
  const current = await getCurrentCycleForLeague(leagueId)
  if (!current) return { ok: false, error: 'No current cycle' }
  /** At three teams the Head of Household nominates the only two there are, and is the only one left to vote. */
  const finalThree = plan ? (await prisma.roster.count({ where: { leagueId } })) - new Set(await getExcludedRosterIds(leagueId)).size === 3 : false
  const double = isDoubleEvictionRound(plan, current.week)
  const graceEnds = input.deadline ? new Date(input.deadline.getTime() + (double ? 6 : 24) * HOUR_MS) : null
  const late = graceEnds ? (now >= graceEnds ? 'final' as const : 'commissioner_grace' as const) : null
  const phase = current.phase as BigBrotherWeekPhase
  let action = input.action ?? 'tick'
  const changed = async (to: BigBrotherWeekPhase) => {
    const result = await transitionPhase(current.id, to, { automation: true })
    if (!result.ok) throw new Error(result.error)
    return { ok: true, cycleId: current.id, phase: to, actionTaken: `advance_${to.toLowerCase()}` }
  }
  const skipped = (reason: string): AutomationRunResult => ({ ok: true, cycleId: current.id, phase, actionTaken: `skipped_${reason}` })
  if (action === 'tick') {
    if (phase === 'HOH_LOCKED') return changed('NOMINATION_OPEN')
    // With three teams left a Veto could save nobody, so the round goes straight to the Head of Household's vote.
    if (phase === 'NOMINATION_LOCKED') return changed(finalThree ? 'VOTING_OPEN' : 'VETO_DRAW')
    if (phase === 'NOMINATION_OPEN' && finalThree) action = 'auto_nominate'
    else if (phase === 'VETO_DECISION_OPEN' && plan && (await getEligibleReplacementRosterIds(current.id)).length === 0) return changed('VOTING_OPEN')
    else if (phase === 'VETO_CHALLENGE_OPEN') action = 'auto_veto'
    else if (phase === 'VOTING_LOCKED') action = 'close_eviction'
    else if (['EVICTION_RESOLVED', 'JURY_UPDATE', 'RESET_NEXT_WEEK'].includes(phase)) {
      if (await isFinaleReached(leagueId)) {
        if (!plan) return skipped('finale_ready')
        const stage = await advanceBigBrotherFinale(leagueId, plan, now, { systemUserId })
        return stage === 'opened' || stage === 'crowned' ? { ok: true, cycleId: current.id, phase, actionTaken: `finale_${stage}` } : skipped(`finale_${stage}`)
      }
      if (plan) {
        const opened = await openNextBigBrotherRound({ leagueId, configId: config.configId, plan, lastRound: current.week, now, systemUserId })
        return opened ? { ok: true, cycleId: opened.cycleId, phase: 'HOH_OPEN', actionTaken: 'next_round' } : skipped('finale_ready')
      }
      if (phase === 'EVICTION_RESOLVED') return changed('JURY_UPDATE')
      if (phase === 'JURY_UPDATE') return changed('RESET_NEXT_WEEK')
      // Preserve the weekly anchor when catching up after a delayed sweep.
      const start = new Date(current.createdAt)
      start.setUTCDate(start.getUTCDate() + 7)
      if (start > now) return skipped('next_week_not_started')
      const next = await prisma.bigBrotherCycle.upsert({
        where: { configId_week: { configId: config.configId, week: current.week + 1 } },
        create: { leagueId, configId: config.configId, week: current.week + 1, phase: 'HOH_OPEN', createdAt: start }, update: {},
      })
      return { ok: true, cycleId: next.id, phase: next.phase, actionTaken: 'next_week' }
    } else return skipped('waiting_for_deadline')
  }
  if (action === 'auto_hoh' || action === 'auto_veto') {
    const isHoh = action === 'auto_hoh'
    if (phase !== (isHoh ? 'HOH_OPEN' : 'VETO_CHALLENGE_OPEN')) return { ok: false, error: 'Challenge is not open' }
    const cycle = await prisma.bigBrotherCycle.findUnique({ where: { id: current.id }, select: { vetoParticipantRosterIds: true } })
    const participants = isHoh
      ? await getEligibleHOHRosterIds(leagueId, config.configId, current.week, config.consecutiveHohAllowed)
      : Array.isArray(cycle?.vetoParticipantRosterIds) ? cycle.vetoParticipantRosterIds.filter((id): id is string => typeof id === 'string') : []
    if (!participants.length) return { ok: false, error: 'No eligible challenge competitors' }
    const totals = await getBigBrotherWeeklyScores(leagueId, current.week)
    // The Veto goes to the best single starter; a week scored without that detail falls back to team totals.
    const singles = plan && !isHoh ? await getBigBrotherVetoScores(leagueId, current.week) : null
    const scores = singles && participants.every(id => Number.isFinite(singles[id])) ? singles : totals
    const complete = participants.every(id => Number.isFinite(scores[id]))
    // A season being played waits for its week in every challenge style: a lucky draw is drawn after the games too.
    if (plan && !complete) return skipped('awaiting_final_scores')
    const hasSome = participants.some(id => Number.isFinite(scores[id]))
    if (config.challengeMode !== 'ai_theme' && !complete && (config.challengeMode === 'deterministic_score' || hasSome)) return skipped('awaiting_final_scores')
    const adjustedScores = complete ? applyHaveNotChallengeScorePenalty(scores, await resolveHaveNotRosterIdsForCycle(leagueId, current.id)) : undefined
    const winner = await (isHoh ? resolveHOHWinner : resolveVetoWinner)({ leagueId, configId: config.configId, week: current.week, participantRosterIds: participants, challengeType: isHoh ? 'hoh' : 'veto' }, { scores: adjustedScores })
    if (!winner) return skipped('awaiting_final_scores')
    const result = isHoh ? await assignHOH(leagueId, config.configId, current.id, winner) : await setVetoWinner(current.id, winner)
    if (!result.ok) return { ok: false, error: result.error }
    if (isHoh) {
      await changed('HOH_LOCKED')
      const timing = plan ? await loadBigBrotherRoundTimingFor(leagueId, current, plan) : null
      const dueAt = timing ? resolveBigBrotherDeadlines(config, current, { ...timing, opened: { ...timing.opened, NOMINATION_OPEN: now } }).nomination : null
      await announceHOHWinner({ leagueId, week: current.week, hohRosterId: winner, systemUserId,
        ...(plan ? { points: config.challengeMode === 'ai_theme' ? null : totals[winner] ?? null, fantasyWeek: fantasyWeekForRound(plan, current.week), dueAt, doubleEviction: double, finalThree } : {}) })
      await applyHaveNotWaiverPenalties(leagueId, current.id)
      return { ok: true, cycleId: current.id, phase: 'HOH_LOCKED', actionTaken: action }
    }
    return changed('VETO_DECISION_OPEN')
  }
  if (action === 'auto_nominate') {
    if (phase !== 'NOMINATION_OPEN') return { ok: false, error: 'Nominations are not open' }
    const cycle = await prisma.bigBrotherCycle.findUnique({ where: { id: current.id }, select: { nominee1RosterId: true, nominee2RosterId: true } })
    // A submitted pair survives the timeout; auto-nomination only fills an empty pair.
    if (!cycle?.nominee1RosterId || !cycle.nominee2RosterId) {
      if (config.autoNominationFallback === 'commissioner' && late === 'commissioner_grace' && !finalThree) {
        await announceCommissionerNeeded({ leagueId, week: current.week, what: 'nominations', until: graceEnds!, systemUserId }).catch(() => undefined)
        return skipped('commissioner_needed')
      }
      const result = await runAutoNomination(current.id, { systemUserId, force: late === 'final' })
      if (!result.ok) return { ok: false, error: result.error }
    }
    return changed('NOMINATION_LOCKED')
  }
  if (action === 'veto_draw') {
    if (phase !== 'VETO_DRAW') return { ok: false, error: 'Veto draw is not open' }
    const result = await selectVetoCompetitors(current.id)
    if (!result.ok) return { ok: false, error: result.error }
    const next = await changed('VETO_CHALLENGE_OPEN')
    await announceVetoDraw({ leagueId, week: current.week, participantRosterIds: result.rosterIds ?? [], systemUserId })
    return next
  }
  if (action === 'veto_decision_timeout') {
    if (phase !== 'VETO_DECISION_OPEN') return { ok: false, error: 'Veto decision is not open' }
    const cycle = await prisma.bigBrotherCycle.findUnique({ where: { id: current.id }, select: { vetoUsed: true, replacementNomineeRosterId: true } })
    return changed(cycle?.vetoUsed && !cycle.replacementNomineeRosterId ? 'REPLACEMENT_NOMINATION_OPEN' : 'VOTING_OPEN')
  }
  if (action === 'auto_replacement') {
    if (phase !== 'REPLACEMENT_NOMINATION_OPEN') return { ok: false, error: 'Replacement nomination is not open' }
    if ((await getEligibleReplacementRosterIds(current.id)).length === 0) {
      // Saved with nobody left to go up instead: the save cannot stand, or the round would never have a second nominee.
      await prisma.bigBrotherCycle.update({ where: { id: current.id }, data: { vetoUsed: false, vetoSavedRosterId: null } })
      return changed('VOTING_OPEN')
    }
    if (config.autoNominationFallback === 'commissioner' && late === 'commissioner_grace') {
      await announceCommissionerNeeded({ leagueId, week: current.week, what: 'replacement', until: graceEnds!, systemUserId }).catch(() => undefined)
      return skipped('commissioner_needed')
    }
    const result = await runAutoReplacementNominee(current.id, { systemUserId, force: late === 'final' })
    if (!result.ok) return { ok: false, error: result.error }
    return changed('VOTING_OPEN')
  }
  if (action === 'lock_voting' || action === 'close_eviction') {
    if (phase !== 'VOTING_OPEN' && phase !== 'VOTING_LOCKED') return { ok: false, error: 'Voting is not open' }
    const result = await closeEviction(current.id, { systemUserId, postToChat: true, overdue: late })
    if (!result.ok && late === 'commissioner_grace' && config.evictionTieBreakMode === 'commissioner') {
      await announceCommissionerNeeded({ leagueId, week: current.week, what: 'tie', until: graceEnds!, systemUserId }).catch(() => undefined)
      return skipped('commissioner_needed')
    }
    if (!result.ok) return { ok: false, error: result.error }
    return { ok: true, cycleId: current.id, phase: 'EVICTION_RESOLVED', actionTaken: 'close_eviction' }
  }
  return skipped('no_action')
}
