import 'server-only'

import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { planWeekForInstant, planWeekWindow, SURVIVOR_PLAN_SPORTS } from './survivorPlanCalendar'
import { rotatingBatch } from '@/lib/redraft/scoreSyncBatch'
import { readSurvivorFullSeasonPlan, type SurvivorFullSeasonPlan } from './survivorFullSeasonPlan'
import {
  advancePhase, advanceWeek, allScoresFinalizedForWeek, finalizeWeeklyScores,
  getOrCreateSurvivorGameState, processTribalDeadline, syncWeeklyScores,
  triggerTribalOpen, tryAutomaticPhaseAdvance,
} from './gameStateMachine'
import { processReturnFromExile, scoreExileWeek } from './exileEngine'
import { getFinaleState, recordCrownedWinner, settleFinaleIfDue } from './SurvivorFinaleEngine'
import { ensureJuryVotingOpen } from './juryEngine'
import { nextTorchCeremonyDeadline } from './survivorCeremonySchedule'
import { withSurvivorSetupTransaction } from './survivorSetupTransaction'
import { closeExpiredExileRosters, finalizeExileRosterResults } from './exileRosterService'
import { ensureVerifiedSlateChallenges, settleVerifiedSlateChallenges } from './survivorVerifiedSlateChallenges'
import { ensureWeeklyCall, settleWeeklyCall } from './survivorWeeklyCall'
import { ensureRealGameChallenges, settleRealGameChallenges } from './survivorRealGameChallenges'
import { generateAndPostWeeklyRecap } from './weeklyRecapGenerator'
import { settleNbaTribeSitOutDeadline } from './SurvivorSitOutEngine'
import { notifySurvivorCommissionerOnce, SURVIVOR_JURY_OVERDUE_MS, SURVIVOR_SCORES_OVERDUE_MS } from './survivorCommissionerAlerts'
import { autoApplyPendingTribeRedraw, rebalanceTribesBeforeCouncil, redrawTribesForSitOutBalance } from './survivorTribeRedrawDecision'
import { dissolveSurpriseTribes, ensureSurpriseTribeWeek } from './survivorSurpriseTribes'
import { loadWeekCouncilProgress } from './survivorWeekCouncilProgress'
import { normalizeSurvivorFoundationSettings } from './normalizeSurvivorSettings'
import { reportSurvivorAutomationError } from './survivorAutomationReporting'
import { followSurvivorGameWeek } from './survivorSeasonWeek'

export type PlannedWeekKind = 'opening' | 'elimination' | 'rest' | 'finale' | 'outside'

export function plannedWeekKind(plan: SurvivorFullSeasonPlan, week: number): PlannedWeekKind {
  if (week < plan.startWeek || week > plan.endWeek) return 'outside'
  if (week === plan.openingWeek) return 'opening'
  if (week === plan.finaleWeek) return 'finale'
  return plan.eliminationWeeks.includes(week) ? 'elimination' : 'rest'
}

/** One bounded, retryable step. Every irreversible action has its own persisted gate. */
export async function runPlannedSurvivorLeague(leagueId: string, now = new Date()): Promise<string> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, sport: true, season: true, settings: true, survivorMode: true } })
  const plan = readSurvivorFullSeasonPlan(league?.settings)
  if (!league?.survivorMode || !isNativePlatform(league.platform) || !plan || league.sport !== plan.sport || league.season !== plan.season) return 'not_planned'
  const game = await getOrCreateSurvivorGameState(leagueId)
  if (game.pausedSnapshot != null) return 'paused'
  if (['pre_draft', 'drafting', 'complete', 'paused'].includes(game.phase)) return game.phase
  // The commissioner's pause writes pausedSnapshot and leaves phase alone.
  if (game.pausedSnapshot != null) return 'paused'
  const calendarWeek = planWeekForInstant(plan.sport, plan.season, now)
  if (!calendarWeek || calendarWeek < plan.startWeek) return 'awaiting_opening'

  if (game.currentWeek < plan.startWeek) {
    await advanceWeek(leagueId)
    return 'opening_started'
  }
  const week = game.currentWeek
  // A sealed swap (scheduled or the commissioner's) is revealed at the lineup lock it names, so the
  // week's scores land on the new tribes. No-op when nothing is sealed or it is not yet due.
  {
    const { revealDueTribeSwap } = await import('./tribeSwapService')
    // More than a week behind, the lock that would have opened the swap is long past and several votes
    // could run before the next one. Between councils, a swap drawn in an earlier week opens now.
    const behind = calendarWeek > week + 1 && !game.activeCouncilId && !game.weekScoringFinalAt
    await revealDueTribeSwap(leagueId, { now, ...(behind ? { drawnBeforeWeek: week } : {}) }).catch(error => {
      console.warn('[survivor] tribe swap reveal failed', error instanceof Error ? error.message : error)
    })
  }
  if (week > plan.endWeek || week > calendarWeek) return 'awaiting_calendar'
  // Catches up a season left on an older week: until 2026-12-25 `advanceWeek` moved only the game's week,
  // so every league past its first week needs this once. After that it changes nothing. Below the pause and
  // calendar checks on purpose, and above every step that can wait.
  await followSurvivorGameWeek(prisma, { leagueId, season: plan.season, week })
  const kind = plannedWeekKind(plan, week)
  if (kind === 'outside') return 'outside_plan'
  // Surprise two-tribe weeks after the merge: sealed on the first post-merge call, drawn at the top
  // of a sealed week so the week's scores land on the two temporary tribes, dissolved at the flip.
  if (kind === 'elimination' && normalizeSurvivorFoundationSettings(league.settings as Record<string, unknown> | null).postMergeSurpriseTribeWeeks > 0) {
    await ensureSurpriseTribeWeek(leagueId, week, plan)
  }
  let participation = await settleNbaTribeSitOutDeadline(leagueId, week, now)
  // No fair NBA sit-out rotation exists for these tribes: redraw them (once a week) and settle again
  // rather than wait for the commissioner.
  if (participation === 'blocked' && (await redrawTribesForSitOutBalance(leagueId, week)).redrawn) {
    participation = await settleNbaTribeSitOutDeadline(leagueId, week, now)
  }
  if (participation === 'blocked') return 'awaiting_tribe_rebalance'
  if (participation === 'awaiting_schedule' || participation === 'before_deadline') return 'awaiting_tribe_sit_out_lock'
  await ensureVerifiedSlateChallenges(leagueId, week, plan.sport, ['pre_merge', 'post_swap'].includes(game.phase))
  // The weekly mini-game is bragging rights only: a failure here never holds up the season.
  await ensureWeeklyCall(leagueId, week, { sport: plan.sport, season: plan.season, merged: !['pre_merge', 'post_swap'].includes(game.phase), now }).catch(() => {})
  // Rewards: deferred prizes whose week has come, and Chimmy's reward choices for the seats it runs
  // (points on a tribemate, steal targets). Idempotent and best-effort: never holds up the island.
  {
    const { runSurvivorRewardOpenStep } = await import('./survivorWeeklyPrizeRunner')
    await runSurvivorRewardOpenStep(leagueId, week).catch(error => {
      console.warn('[survivor] reward step failed', error instanceof Error ? error.message : error)
    })
  }
  // Real-game challenges: pick the winner of a featured real game, settled from its stored final with a
  // small real prize (FAAB). Opened once a week, settled every tick as games go final. Best-effort: a
  // failure never holds up the island.
  await ensureRealGameChallenges(leagueId, week, { sport: plan.sport, season: plan.season, merged: !['pre_merge', 'post_swap'].includes(game.phase), now }).catch(error => {
    console.warn('[survivor] real-game challenge setup failed', error instanceof Error ? error.message : error)
  })
  await settleRealGameChallenges(leagueId, now).catch(error => {
    console.warn('[survivor] real-game challenge settlement failed', error instanceof Error ? error.message : error)
  })
  // Commissioner challenges (the challenge builder): open and lock on the clock with a host line,
  // Chimmy answers for its seats near the lock, and the kinds our stored data can settle settle
  // themselves. Idempotent, audited, best-effort: a failure never holds up the island.
  {
    const { runChallengeBuilderStep } = await import('./survivorChallengeBuilder')
    await runChallengeBuilderStep(leagueId, now).catch(error => {
      console.warn('[survivor] challenge builder step failed', error instanceof Error ? error.message : error)
    })
  }
  // Exile Island and the side games (survivorSideGameRunner.ts): Exile team bids, Token Pool and
  // Survivor Pool settlement from stored finals, Auction Week, shop deliveries, the return's FAAB, and
  // Chimmy's picks and bids for the seats it runs. Idempotent and best-effort: never holds up the island.
  {
    const { runSurvivorSideGameStep } = await import('./survivorSideGameRunner')
    await runSurvivorSideGameStep(leagueId, week, now).catch(error => {
      console.warn('[survivor] side-game step failed', error instanceof Error ? error.message : error)
    })
  }
  // Exiled castaways Chimmy runs reserve a team and set their Exile lineup, once a period. Best-effort,
  // like its council turn: a failure never holds up the island.
  {
    const { runChimmyExileTurn } = await import('./chimmyExile')
    await runChimmyExileTurn(leagueId, now).catch(error => {
      console.warn('[survivor] Chimmy Exile turn failed', error instanceof Error ? error.message : error)
    })
  }

  // Finalized player rows only exist after the common NBA/NHL slate, window,
  // grace and coverage checks. A missing or late feed simply keeps this pending.
  if (!game.weekScoringFinalAt) {
    if (!await allScoresFinalizedForWeek(leagueId, week)) {
      // The week has rolled over on the calendar and the feed is still not final: a person has to
      // look at the provider. Once per week, after a six-hour grace.
      const window = planWeekWindow(plan.sport, plan.season, week)
      if (window && calendarWeek > week && now.getTime() - window.end.getTime() > SURVIVOR_SCORES_OVERDUE_MS) {
        await notifySurvivorCommissionerOnce(leagueId, 'scores_overdue', {
          dedupeKey: String(week), week,
          title: `Week ${week} scores are overdue`,
          body: `Week ${week} ended but its verified scores are still not final, so the island is waiting. Check the stat feed; the season continues on its own once the scores arrive.`,
          deepLinkPath: `/survivor/${leagueId}`,
        }).catch(() => {})
      }
      return 'awaiting_verified_scores'
    }
    await syncWeeklyScores(leagueId, week)
    await finalizeWeeklyScores(leagueId, week)
    return 'scores_finalized'
  }
  await settleVerifiedSlateChallenges(leagueId, week)
  await settleWeeklyCall(leagueId, week).catch(() => {})
  // The commissioner's weekly tribe prizes, from the final scores. Once per week (idempotent keys).
  {
    const { applyWeeklyTribePrizes } = await import('./survivorWeeklyPrizeRunner')
    await applyWeeklyTribePrizes(leagueId, week).catch(error => {
      console.warn('[survivor] weekly tribe prizes failed', error instanceof Error ? error.message : error)
    })
  }

  if (kind === 'elimination') {
    if (game.activeCouncilId) {
      if (!game.tribalDeadline || game.tribalDeadline > now) {
        // Castaways Chimmy runs vote (and play an idol when at risk) while the window is open.
        // Idempotent, best-effort: a failure never holds up the council.
        const { runChimmyCouncilTurn } = await import('./chimmyCastaway')
        await runChimmyCouncilTurn(leagueId, game.activeCouncilId).catch(error => {
          console.warn('[survivor] Chimmy council turn failed', error instanceof Error ? error.message : error)
        })
        return 'voting_open'
      }
      await processTribalDeadline(leagueId)
      return 'ceremony_processed'
    }
    // A double-elimination week runs its councils back to back: the second opens only after the
    // first has been revealed and its manager sent home.
    const progress = await loadWeekCouncilProgress(leagueId, week, plan.eliminationWeeks)
    if (!progress.done) {
      if (progress.opened > 0) {
        // An elimination can be logged before a manual reveal. Opening the next
        // ballot would disclose who left, even if the weekly recap is still held.
        const latest = await prisma.survivorTribalCouncil.findFirst({ where: { leagueId, week }, orderBy: { councilNumber: 'desc' }, select: { isRevealed: true } })
        if (!latest?.isRevealed) return 'awaiting_reveal'
      }
      if (!progress.canOpenNext) return 'awaiting_elimination'
      // The plan reserves one extra elimination for an Exile return. When
      // nobody qualifies, the finalists can arrive a period early. Never vote
      // out a finalist just to satisfy the static schedule.
      const active = await prisma.survivorPlayer.count({ where: { leagueId, playerState: 'active' } })
      if (active === plan.finalistCount) {
        await withSurvivorSetupTransaction(leagueId, async tx => {
          const existing = await tx.survivorAuditEntry.findFirst({ where: { leagueId, week, action: 'planned_elimination_skipped_final_three' }, select: { id: true } })
          if (existing || await tx.survivorPlayer.count({ where: { leagueId, playerState: 'active' } }) !== plan.finalistCount) return
          await tx.survivorAuditEntry.create({ data: { leagueId, week, category: 'automation', action: 'planned_elimination_skipped_final_three', data: { reason: plan.finalistCount === 3 ? 'final_three_reached' : 'final_two_reached', finalistCount: plan.finalistCount }, isVisibleToPublic: true, isVisibleToCommissioner: true } })
          await tx.survivorGameState.update({ where: { leagueId }, data: { needsTribalLock: false } })
        })
        return plan.finalistCount === 3 ? 'final_three_preserved' : 'final_two_preserved'
      }
      if (active < plan.finalistCount) return plan.finalistCount === 3 ? 'cast_below_final_three' : 'cast_below_final_two'
      // The final jury step (survivorFinalJuryStep.ts): once the merged cast is down to the finalists
      // plus the castaways the step sends to the jury, the last immunity cuts it, not a Tribal. Closes
      // the planned elimination the same way the final-three skip does. Best-effort: on a failed read
      // the council opens as before.
      {
        const { finalJuryStepHoldsCouncil } = await import('./survivorFinalJuryStepService')
        if (await finalJuryStepHoldsCouncil(leagueId).catch(() => false)) {
          await withSurvivorSetupTransaction(leagueId, async tx => {
            const existing = await tx.survivorAuditEntry.findFirst({ where: { leagueId, week, action: 'planned_elimination_skipped_final_three' }, select: { id: true } })
            if (existing) return
            await tx.survivorAuditEntry.create({ data: { leagueId, week, category: 'automation', action: 'planned_elimination_skipped_final_three', data: { reason: 'final_jury_step' }, isVisibleToPublic: true, isVisibleToCommissioner: true } })
            await tx.survivorGameState.update({ where: { leagueId }, data: { needsTribalLock: false } })
          })
          return 'final_jury_step_holds_council'
        }
      }
      // A tribe-imbalance recommendation nobody answered gets its default, a random redraw, now:
      // the commissioner has had until this council to choose otherwise.
      await autoApplyPendingTribeRedraw(leagueId, week)
      // A tribe of two or fewer cannot hold a real vote (two can only tie): redraw or merge now.
      await rebalanceTribesBeforeCouncil(leagueId, week)
      await tryAutomaticPhaseAdvance(leagueId)
      await triggerTribalOpen(leagueId)
      return progress.nextOrdinal > 1 ? 'second_council_opened' : 'council_opened'
    }
  }

  // A manual reveal must finish before any recap or next-week transition can
  // publish the outcome. This also keeps a playing commissioner blind.
  const councilForRead = await prisma.survivorTribalCouncil.findFirst({
    where: { leagueId, week },
    orderBy: { councilNumber: 'desc' },
    select: { isRevealed: true },
  })
  if (councilForRead && !councilForRead.isRevealed) return 'awaiting_reveal'

  const exileEntry = await prisma.exileWeeklyEntry.findFirst({ where: { leagueId, week }, select: { id: true } })
  if (exileEntry) {
    await closeExpiredExileRosters(leagueId, now)
    if (!await finalizeExileRosterResults(leagueId, week)) return 'awaiting_exile_results'
    if (!await scoreExileWeek(leagueId, week)) return 'awaiting_exile_results'
  }

  // The one return spot is awarded from the sealed deadline snapshot, after
  // this week's council has completed and never from the live token balance.
  if (plan.exileReturnWeek === week) {
    const settled = await prisma.survivorAuditEntry.findFirst({ where: { leagueId, action: 'scheduled_exile_return_resolved' }, select: { id: true } })
    if (!settled) {
      await processReturnFromExile(leagueId, { week })
      const after = await prisma.survivorAuditEntry.findFirst({ where: { leagueId, action: 'scheduled_exile_return_resolved' }, select: { id: true } })
      return after ? 'exile_return_settled' : 'awaiting_exile_results'
    }
  }

  await tryAutomaticPhaseAdvance(leagueId)
  if (kind === 'finale') {
    // The final jury step: after the last immunity is settled, the castaway(s) who did worst join the
    // jury, so the finale opens with the finalists. Idempotent (audited once), best-effort.
    {
      const { applyFinalJuryStepIfDue } = await import('./survivorFinalJuryStepService')
      const step = await applyFinalJuryStepIfDue(leagueId, week).catch(error => {
        console.warn('[survivor] final jury step failed', error instanceof Error ? error.message : error)
        return 'failed' as const
      })
      if (step === 'awaiting_immunity') return 'awaiting_final_immunity'
    }
    let finale = await getFinaleState(leagueId, week)
    if (finale.open && !finale.closed) {
      // Nobody has to click "open voting": the jury votes until the ceremony, and the engine
      // crowns the winner itself once every juror has voted or that deadline passes.
      if (!finale.votingDeadline) await ensureJuryVotingOpen(leagueId, nextTorchCeremonyDeadline(now, league.settings))
      // Jurors and finalists Chimmy runs ask, answer, give a closing speech and vote. Idempotent,
      // best-effort: a failure never holds up the finale.
      {
        const { runChimmyFinaleTurn } = await import('./chimmyJuryTurn')
        await runChimmyFinaleTurn(leagueId, now).catch(error => {
          console.warn('[survivor] Chimmy finale turn failed', error instanceof Error ? error.message : error)
        })
      }
      // The commissioner's report gets a jury/finale line (questions, speeches, votes in), once a day
      // while the finale is open. Counts only; never holds up the finale.
      {
        const { sendChimmyWeeklyReport } = await import('./chimmyWeeklyReport')
        await sendChimmyWeeklyReport(leagueId, week, { finale: true, dedupeKey: `${week}:finale:${now.toISOString().slice(0, 10)}` }).catch(error => {
          console.warn('[survivor] Chimmy finale report failed', error instanceof Error ? error.message : error)
        })
      }
      finale = await settleFinaleIfDue(leagueId, week)
    }
    if (finale.closed && finale.winnerRosterId) {
      // The audit can outlive an interrupted write. Reconcile before the terminal phase
      // prevents another tick, including when the jury closed in a previous request.
      const { winnerUserId } = await recordCrownedWinner(leagueId, finale, plan.season)
      if (!winnerUserId) return 'awaiting_winner_record'
      await generateAndPostWeeklyRecap(leagueId, week)
      await advancePhase(leagueId, 'automatic', undefined, { toPhase: 'complete', notes: 'jury_winner_revealed' })
      return 'season_complete'
    }
    if (finale.votingDeadline && now.getTime() - new Date(finale.votingDeadline).getTime() > SURVIVOR_JURY_OVERDUE_MS) {
      await notifySurvivorCommissionerOnce(leagueId, 'jury_overdue', {
        dedupeKey: new Date(finale.votingDeadline).toISOString(), week,
        title: 'The jury vote did not produce a champion',
        body: 'The jury deadline passed a day ago and no winner could be crowned. Open the finale controls to review the jury.',
        deepLinkPath: `/survivor/${leagueId}/jury`, urgency: 'critical',
      }).catch(() => {})
    }
    return 'awaiting_jury'
  }
  if (calendarWeek <= week) return 'awaiting_next_week'
  await generateAndPostWeeklyRecap(leagueId, week)
  // The commissioner's weekly line per Chimmy team. Once per week; never holds the island up.
  {
    const { sendChimmyWeeklyReport } = await import('./chimmyWeeklyReport')
    await sendChimmyWeeklyReport(leagueId, week).catch(error => {
      console.warn('[survivor] Chimmy weekly report failed', error instanceof Error ? error.message : error)
    })
    // Chimmy's castaways that made it through the week say so in their huddle (never throws).
    const { postChimmyWeekLines } = await import('./chimmyCastawayChat')
    await postChimmyWeekLines(leagueId, week)
  }
  await dissolveSurpriseTribes(leagueId, week)
  // The commissioner's scheduled swaps beyond the setup screen's one (more tribes, back to the
  // originals, a custom pattern): sealed as this week closes, revealed at the next lineup lock.
  // Best-effort and idempotent; a swap that cannot be drawn is recorded and the week still advances.
  {
    const { ensureScheduledTribeSwap } = await import('./survivorScheduledSwaps')
    await ensureScheduledTribeSwap(leagueId, week, now).catch(error => {
      console.warn('[survivor] scheduled tribe swap failed', error instanceof Error ? error.message : error)
    })
  }
  await advanceWeek(leagueId)
  return 'week_advanced'
}

/** Runs inside the existing score-sync cron slot; never allocates a new slot. */
export async function runPlannedSurvivorSeasonBatch(now = new Date()) {
  // Creation and scoring can ship safely while the persisted season replay,
  // tie resolution and sport-specific challenge settlement finish validation.
  if (process.env.SURVIVOR_PLANNED_SEASON_AUTOMATION_ENABLED !== 'true') {
    return { considered: 0, failed: 0, outcomes: { disabled: 1 } }
  }
  const leagues = await prisma.league.findMany({ where: { survivorMode: true, sport: { in: [...SURVIVOR_PLAN_SPORTS] } }, select: { id: true, settings: true }, orderBy: { id: 'asc' } })
  const planned = leagues.filter(league => readSurvivorFullSeasonPlan(league.settings))
  const outcomes: Record<string, number> = {}
  let failed = 0
  for (const league of rotatingBatch(planned, 4, now.getTime())) {
    try {
      const outcome = await runPlannedSurvivorLeague(league.id, now)
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1
    } catch (error) {
      failed++
      const message = error instanceof Error ? error.message : String(error)
      reportSurvivorAutomationError(error, { job: 'season_runner', leagueId: league.id })
      await prisma.survivorGameState.updateMany({ where: { leagueId: league.id }, data: { lastError: message } }).catch(() => {})
      // The dashboard shows lastError, but nobody opens the dashboard to find out. Once a day.
      await notifySurvivorCommissionerOnce(league.id, 'automation_error', {
        dedupeKey: now.toISOString().slice(0, 10),
        title: 'Survivor automation hit an error',
        body: `The season runner stopped on: ${message.slice(0, 200)}. It retries every few minutes; if this keeps failing, open the Commissioner Hub.`,
        deepLinkPath: `/league/${league.id}?guide=settings`, urgency: 'critical',
      }).catch(() => {})
    }
  }
  return { considered: Math.min(planned.length, 4), failed, outcomes }
}
