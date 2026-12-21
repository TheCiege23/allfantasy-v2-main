/**
 * Run elimination: determine lowest N, apply tiebreaker, mark chopped, trigger release and events.
 */

import { resumeAuditedRosterRelease } from './resumeAuditedRosterRelease'
import { resolveGuillotineEndgame } from './endgameRules'
import { transitionToFinalStage, determineFinalChampion } from './endgameEngine'
import { savePeriodScores } from './GuillotineWeekEvaluator'
import { randomUUID } from 'node:crypto'
import { acquireAutomationLock, releaseAutomationLock } from '@/lib/automation/locks'
import { prisma } from '@/lib/prisma'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { resolveTiebreak } from './GuillotineTiebreakResolver'
import { evaluateWeek, getDraftSlotByRoster, type CorrectionOverride } from './GuillotineWeekEvaluator'
import { BEFORE_CORRECTION_CUTOFF_REASON } from './correctionCutoffReason'
import { releaseChoppedRosters } from './GuillotineRosterReleaseEngine'
import { IMPORTED_CHOP_REASON, isImportedLeague } from './importedLeagueGuard'
import { appendEvent } from './GuillotineEventLog'
import { recordTeamsEliminated } from './guillotineLedger'
import { applyFaabAfterChop } from './faabAfterChop'
import { postChopToLeagueChat } from './guillotineChat'
import { postAutomaticGuillotineRecap } from './weeklyRecap'
import { resolveRedraftRosterId, resolveRedraftRosterIds } from '@/lib/league-runtime/reconcileRosterRedraftLinks'
import { recordChopAudit, findGuillotineSeasonId, isPeriodAlreadyRecorded } from './guillotineChopAudit'
import { resolveRosterDisplayNames } from './rosterDisplayNames'
import { UNKNOWN_MANAGER_NAME } from '@/lib/commissioner-managers/managerNames'
import type { GuillotineChopResult, PeriodScoreRow } from './types'
import { applyImmunity, immuneRosterIds, readAdvanced, scheduledChops } from './chopSchedule'
import { applyTopScorerBonus } from './faabBonus'
import { leagueReleaseTiming } from './releaseTiming'
import { chopClaimRoute } from './chopClaimRouteLoad'
import { draftSlotTiebreakLastWeek, previousPeriodEnd, readPeriodWeeks } from './eliminationPeriods'
import { describeFaabPayout, movesChoppedFaab, readFaabOnChop, readFaabOnChopPercent } from './faabOnChop'
import { markFaabPayoutPending, redistributeChoppedFaab, retryPendingFaabPayouts } from './faabOnChopApply'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { readCommissionerTiebreak, tiebreakKey, tiebreakState, type CommissionerTiebreakEntry } from './commissionerTiebreak'
import { AWAITING_COMMISSIONER_TIEBREAK_REASON, holdChopForCommissioner, noteCommissionerTiebreakLapsed } from './commissionerTiebreakStore'

export interface RunEliminationInput {
  leagueId: string
  weekOrPeriod: number
  season?: number | null
  periodEndedAt?: Date
  /** The correction wait the caller already applied, when it differs from the league's saved one (bye day). */
  correctionOverride?: CorrectionOverride
  /** Pre-computed period scores (optional). If not provided, evaluator reads from DB. */
  periodScores?: PeriodScoreRow[]
  /** Commissioner override: exact roster IDs to chop (audit logged). */
  commissionerChoppedRosterIds?: string[]
  /** Do not run roster release (e.g. run release in a separate job). */
  skipRosterRelease?: boolean
  /** Do not post to league chat. */
  skipChat?: boolean
  /** System user ID for league chat (required if !skipChat). */
  systemUserId?: string
}

/**
 * Run elimination for the given period: evaluate, tiebreak, mark chopped, release rosters, log and notify.
 */
/**
 * Set `RedraftRoster.isEliminated` for chopped rosters, resolving across the two roster id spaces.
 *
 * Returns what actually happened. `unresolved` is not an error state to swallow — it is the honest
 * report that a chopped team could not be matched to the roster row consumers read, so standings
 * will still show them alive. A caller that ignores it reproduces the bug this replaced.
 *
 * ⚠ PER-ROSTER, NOT ALL-OR-NOTHING, ON PURPOSE. A chop is usually one team, so refusing the whole
 * batch when one id fails to resolve would throw away a correct update to protect against a
 * "half-marked league" that a single-roster batch cannot produce anyway.
 */
export async function markRedraftRostersEliminated(
  leagueId: string,
  rosterIds: string[],
): Promise<{ marked: string[]; unresolved: string[] }> {
  const marked: string[] = []
  const unresolved: string[] = []
  if (rosterIds.length === 0) return { marked, unresolved }

  for (const rosterId of rosterIds) {
    /*
     * Resolved through `Roster.redraftRosterId`, the real column, rather than by re-deriving the
     * platform-user-id join here.
     *
     * That join was what this function shipped with, and it worked — but it re-computed a
     * correspondence the schema can now state, and every consumer that re-derives a rule owns a
     * copy of it. `resolveRedraftRosterId` also reconciles LAZILY when the column is null, so a
     * league whose link was never warmed still resolves the first time a chop needs it. Without
     * that, the one-time backfill decays: measured 2026-09-04, the newest 45 rosters in production
     * linked at 36% against 84% for the established population.
     */
    const redraftId = await resolveRedraftRosterId(leagueId, rosterId).catch(() => null)
    if (!redraftId) {
      unresolved.push(rosterId)
      continue
    }
    /*
     * No cast and no swallow. `isEliminated` is a real field on this model, so TypeScript checks
     * it — which is the property the old call gave up in order to compile. A genuine write failure
     * should surface rather than be hidden a second time.
     */
    await prisma.redraftRoster.update({ where: { id: redraftId }, data: { isEliminated: true } })
    marked.push(redraftId)
  }

  if (unresolved.length) {
    console.warn(
      '[guillotine] chopped rosters with no matching RedraftRoster — standings will still show them active',
      JSON.stringify({ leagueId, unresolved }),
    )
  }
  return { marked, unresolved }
}

export async function runElimination(input: RunEliminationInput): Promise<GuillotineChopResult | null> {
  // 🛑 Never on an imported league: the provider chops it (./importedLeagueGuard.ts).
  if (await isImportedLeague(input.leagueId)) {
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: IMPORTED_CHOP_REASON }
  }
  const key = `guillotine-elimination:${input.leagueId}:${input.weekOrPeriod}`
  const owner = randomUUID()
  const lock = await acquireAutomationLock(key, { owner, ttlMs: 300_000 })
  if (!lock.ok) {
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: lock.reason }
  }
  try {
    return await runEliminationLocked(input)
  } finally {
    await releaseAutomationLock(key, owner)
  }
}

async function runEliminationLocked(input: RunEliminationInput): Promise<GuillotineChopResult | null> {
  const config = await getGuillotineConfig(input.leagueId)
  if (!config) return null

  const { eliminationStartWeek, eliminationEndWeek, teamsPerChop } = config
  if (input.weekOrPeriod < eliminationStartWeek) {
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'before elimination start' }
  }
  if (eliminationEndWeek != null && input.weekOrPeriod > eliminationEndWeek) {
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'past elimination end' }
  }

  // Check BEFORE filtering active teams or writing eliminations: an audited retry must not
  // turn the next-lowest survivor into a second chop for the same scoring period.
  const seasonId = await findGuillotineSeasonId(input.leagueId, input.season)
  if (seasonId && await isPeriodAlreadyRecorded(seasonId, input.weekOrPeriod)) {
    if (!input.skipRosterRelease) await resumeAuditedRosterRelease(input.leagueId, seasonId, input.weekOrPeriod)
    // A chop whose FAAB step failed is finished here; the step is idempotent, so a done week no-ops.
    await settleFaabAfterChop(input.leagueId, seasonId, input.season, input.weekOrPeriod)
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'period already processed' }
  }
  // A failure after state writes but before the audit must fail closed on retry too.
  // Bound states to this season's creation time so a previous year's chop is not reused.
  const seasonRow = seasonId ? await prisma.guillotineSeason.findUnique({ where: { id: seasonId }, select: { createdAt: true } }) : null
  const endgameLeague = await prisma.league.findUnique({ where: { id: input.leagueId }, select: { settings: true, guillotineEndgame: true, sport: true } })
  const endgame = resolveGuillotineEndgame(endgameLeague ?? {})
  // AF Commissioner chop schedule (lib/guillotine/chopSchedule.ts): steps, double-chop and no-chop weeks.
  const advanced = readAdvanced(endgameLeague?.settings)
  // How many this week calls for, given the teams alive going into it (a "when N teams remain" rule needs it).
  const chopsFor = (aliveBefore: number) => scheduledChops(advanced, input.weekOrPeriod, teamsPerChop, aliveBefore)
  const started = await prisma.guillotineRosterState.findMany({
    where: {
      leagueId: input.leagueId, choppedInPeriod: input.weekOrPeriod,
      choppedAt: { not: null, ...(seasonRow ? { gte: seasonRow.createdAt } : {}) },
    },
    select: { rosterId: true, choppedAt: true, choppedReason: true },
  })
  let recoveryScores: PeriodScoreRow[] | null = null
  if (started.length > 0) {
    const saved = await prisma.guillotinePeriodScore.findMany({ where: { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, ...(input.season != null ? { season: input.season } : {}) }, select: { rosterId: true, periodPoints: true, seasonPointsCumul: true } })
    // A saved score is a team that was alive going into the week.
    const expected = Math.min(chopsFor(saved.length), saved.length - endgame.threshold)
    if (seasonId && expected > 0 && started.length === expected && started.every(row => saved.some(score => score.rosterId === row.rosterId))) recoveryScores = saved
    else return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'period already started; audit recovery required' }
  }

  const evaluated = await evaluateWeek({
    leagueId: input.leagueId,
    weekOrPeriod: input.weekOrPeriod,
    season: input.season,
    periodScores: input.periodScores,
    periodEndedAt: input.periodEndedAt,
    correctionOverride: input.correctionOverride,
    periodWeeks: readPeriodWeeks(endgameLeague?.settings),
  })
  const evalResult = evaluated && recoveryScores ? { ...evaluated, scores: recoveryScores, activeRosterIds: recoveryScores.map(row => row.rosterId) } : evaluated
  if (!evalResult) return null
  if (!evalResult.pastCutoff) {
    return {
      leagueId: input.leagueId,
      weekOrPeriod: input.weekOrPeriod,
      choppedRosterIds: [],
      tiebreakStepUsed: null,
      reason: BEFORE_CORRECTION_CUTOFF_REASON,
    }
  }
  if (evalResult.scores.length === 0) {
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'no active scores' }
  }

  if (new Set(evalResult.scores.map(row => row.rosterId)).size !== evalResult.activeRosterIds.length || evalResult.activeRosterIds.some(id => !evalResult.scores.some(row => row.rosterId === id))) {
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'period scoring is incomplete' }
  }

  if (evalResult.activeRosterIds.length <= 1 && endgame.format === 'last_team_standing') {
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'last team standing' }
  }

  if (endgame.format !== 'last_team_standing' && evalResult.activeRosterIds.length <= endgame.threshold) {
    if (!seasonId) throw new Error('Final stage requires a Guilly season')
    if (evalResult.scores.length !== evalResult.activeRosterIds.length) throw new Error('Final-stage scoring is incomplete')
    const finalSeason = await prisma.guillotineSeason.findUniqueOrThrow({ where: { id: seasonId } })
    if (finalSeason.status === 'complete') return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'season complete' }
    if (!finalSeason.isInFinalStage) await transitionToFinalStage(seasonId, input.weekOrPeriod)
    await savePeriodScores({ leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, season: input.season ?? finalSeason.season, scores: evalResult.scores })
    await prisma.guillotineSeason.update({ where: { id: seasonId }, data: { currentScoringPeriod: Math.max(input.weekOrPeriod, finalSeason.currentScoringPeriod) } })
    const champion = await determineFinalChampion(seasonId)
    if (champion) {
      await prisma.guillotineSeason.update({ where: { id: seasonId }, data: { status: 'complete' } })
      if (finalSeason.redraftSeasonId) await prisma.redraftSeason.update({ where: { id: finalSeason.redraftSeasonId }, data: { status: 'complete' } })
    }
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: champion ? 'final stage complete' : 'final stage scored' }
  }

  /*
   * A NO-CHOP WEEK STILL ENDS. The week's scores are kept (the tiebreak's previous_period and season
   * points read them) and the season's scoring period moves past it — the native driver picks its next
   * week from max(last chop, current period) + 1, so without this it would offer the same week forever.
   */
  const weekChops = chopsFor(evalResult.activeRosterIds.length)
  if (weekChops === 0 && !recoveryScores) {
    await savePeriodScores({ leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, season: input.season ?? null, scores: evalResult.scores })
    if (seasonId) {
      const current = await prisma.guillotineSeason.findUnique({ where: { id: seasonId }, select: { currentScoringPeriod: true } })
      await prisma.guillotineSeason.update({ where: { id: seasonId }, data: { currentScoringPeriod: Math.max(input.weekOrPeriod, current?.currentScoringPeriod ?? 0) } })
    }
    return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: 'no chop scheduled' }
  }

  const minPoints = Math.min(...evalResult.scores.map((s) => s.periodPoints))
  const chopCount = Math.min(weekChops, evalResult.activeRosterIds.length - endgame.threshold)
  // Immunity: last week's top scorer cannot be chopped this week — never at the cost of the chop itself.
  const previousWeek = advanced.immunity === 'off' || recoveryScores || input.commissionerChoppedRosterIds?.length
    ? []
    : await prisma.guillotinePeriodScore.findMany({
        // The previous PERIOD: a week ago, or two for an MLB two-week league (./eliminationPeriods.ts).
        where: { leagueId: input.leagueId, weekOrPeriod: previousPeriodEnd(input.weekOrPeriod, readPeriodWeeks(endgameLeague?.settings)), ...(input.season != null ? { season: input.season } : {}) },
        select: { rosterId: true, periodPoints: true },
      })
  const immunity = applyImmunity(evalResult.scores, immuneRosterIds(advanced, previousWeek, evalResult.activeRosterIds), chopCount)
  const draftSlotByRoster = await getDraftSlotByRoster(input.leagueId)

  const tiebreakArgs = {
    candidates: immunity.candidates,
    tiebreakerOrder: config.tiebreakerOrder,
    teamsPerChop: chopCount,
    weekOrPeriod: input.weekOrPeriod,
    draftSlotByRoster,
    draftSlotLastWeek: draftSlotTiebreakLastWeek(config.eliminationStartWeek, readPeriodWeeks(endgameLeague?.settings)),
    commissionerChoppedRosterIds: input.commissionerChoppedRosterIds?.length
      ? input.commissionerChoppedRosterIds
      : undefined,
    tiebreakSeed: `${input.leagueId}:${input.season ?? ''}`,
  }
  let resolved = recoveryScores ? null : resolveTiebreak(tiebreakArgs)
  /*
   * "Commissioner decides" (./commissionerTiebreak.ts). A tie that reached the step with no pick holds the chop —
   * NOTHING about the week is written below this point — and asks the commissioner; the pick, once made, is applied
   * here on the next run. Only for the SAME tie it was asked about: a pick made for other teams is never applied.
   * After the window, or for a tie that changed under a decision, the next step's answer stands, as it always did.
   */
  let commissionerDecided = false
  let lapsedTiebreak: { key: string; entry: CommissionerTiebreakEntry } | null = null
  if (resolved?.awaitingCommissioner && !input.commissionerChoppedRosterIds?.length) {
    const asked = resolved.awaitingCommissioner
    const key = tiebreakKey(input.season, input.weekOrPeriod)
    const entry = readCommissionerTiebreak(endgameLeague?.settings, key)
    const askedAt = new Date()
    const state = tiebreakState(entry, askedAt)
    const sameTie = entry != null && entry.needed === asked.needed
      && entry.tiedRosterIds.length === asked.tiedRosterIds.length
      && asked.tiedRosterIds.every(id => entry.tiedRosterIds.includes(id))
    if (state === 'decided' && sameTie && entry.decidedRosterIds!.every(id => asked.tiedRosterIds.includes(id))) {
      resolved = resolveTiebreak({ ...tiebreakArgs, commissionerChoppedRosterIds: entry.decidedRosterIds })
      commissionerDecided = true
    } else if (state === 'none' || state === 'waiting') {
      await holdChopForCommissioner({ leagueId: input.leagueId, key, week: input.weekOrPeriod, existing: entry, tiedRosterIds: asked.tiedRosterIds, needed: asked.needed, now: askedAt })
      return { leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, choppedRosterIds: [], tiebreakStepUsed: null, reason: AWAITING_COMMISSIONER_TIEBREAK_REASON }
    } else if (state === 'expired' && entry) {
      lapsedTiebreak = { key, entry }
    }
  }
  const { choppedRosterIds, stepUsed, reason } = resolved
    ?? { choppedRosterIds: started.map(row => row.rosterId), stepUsed: null, reason: 'Recovered previously selected chop; no new elimination' }

  if (choppedRosterIds.length === 0) {
    return {
      leagueId: input.leagueId,
      weekOrPeriod: input.weekOrPeriod,
      choppedRosterIds: [],
      tiebreakStepUsed: stepUsed,
      reason,
    }
  }

  // Save the original field before any elimination so audit recovery never reselects survivors.
  if (!recoveryScores) await savePeriodScores({ leagueId: input.leagueId, weekOrPeriod: input.weekOrPeriod, season: input.season ?? null, scores: evalResult.scores })
  const now = new Date()
  /*
   * 🛑 A RECOVERED CHOP KEEPS ITS ORIGINAL TIME AND REASON. This wrote `now` (and the recovery's placeholder reason)
   * over the chop a previous run had already recorded, so every recovery moved the chop: the blind-waiver hold
   * (./blindWaiverCutoff.ts) and the chop-pick window are measured from `choppedAt`, and the undo finds the chop's
   * FAAB payout by a window around it (./chopUndoService.ts) — after a late recovery it found nothing to give back.
   */
  const recordedChop = new Map(started.map((row) => [row.rosterId, row]))
  /*
   * 🛑 ALL OF THE WEEK'S CHOPS ARE WRITTEN TOGETHER OR NOT AT ALL. This was one write per team in a loop. A double-chop
   * week interrupted between two of them (a deploy swapping the container, a dropped connection) left ONE team marked,
   * and every later run then found a week that had "started" with fewer chops than it calls for: the recovery above
   * only accepts a complete set, so it answered "audit recovery required" on every tick and the league stopped
   * chopping for good. One transaction means a run either records the whole set or leaves the week untouched.
   */
  await prisma.$transaction(
    choppedRosterIds.map((rosterId) => {
      const prior = recordedChop.get(rosterId)
      const choppedAt = prior?.choppedAt ?? now
      const choppedReason = prior?.choppedReason ?? reason
      return prisma.guillotineRosterState.upsert({
        where: { rosterId },
        create: {
          leagueId: input.leagueId,
          rosterId,
          choppedAt,
          choppedInPeriod: input.weekOrPeriod,
          choppedReason,
        },
        update: {
          choppedAt,
          choppedInPeriod: input.weekOrPeriod,
          choppedReason,
        },
      })
    }),
  )

  /*
   * ── 🛑 MARKING THE TEAM ELIMINATED, WHICH THIS ENGINE HAS NEVER ACTUALLY DONE ───────────────
   *
   * The line that used to sit here was:
   *
   *     await (prisma.roster.update as (args: {...}) => Promise<unknown>)({
   *       where: { id: rosterId }, data: { isEliminated: true },
   *     }).catch(() => {})
   *
   * `Roster` HAS NO `isEliminated` FIELD — verified against the generated client, not inferred.
   * The `as` cast is what let it compile: it replaced Prisma's typed argument with
   * `Record<string, unknown>`, so TypeScript could no longer object. At runtime Prisma rejects the
   * unknown argument, and `.catch(() => {})` swallowed that. The comment above it said the write
   * existed "so standings, scheduling, and endgame engine filters pick it up". It never once did.
   *
   * The field lives on `RedraftRoster`, which is also what consumers read — `leagueStandingsGrounding`
   * selects `isEliminated` from there and renders "ELIMINATED" into Chimmy's context.
   *
   * ⚠ AND THE TWO MODELS DO NOT SHARE AN ID SPACE, WHICH IS WHY THIS IS A RESOLUTION AND NOT A
   * RENAME. This engine works in `Roster` (uuid ids, `platformUserId`); the flag lives on
   * `RedraftRoster` (cuid ids, `ownerId`). Measured across the 12 production guillotine leagues on
   * 2026-09-04, the only semantic link is the platform user id, and it is not total:
   *
   *     rosters.platformUserId   202 sleeper-numeric · 23 app uuid · 6 neither   (231 rows)
   *     resolves to a redraft roster                 ~83-87%
   *
   * So a chop can be unresolvable, and that case is REPORTED rather than swallowed. A silent skip
   * here is what produced a standings table that quietly disagreed with the chop log.
   */
  const flagged = await markRedraftRostersEliminated(input.leagueId, choppedRosterIds)

  /*
   * ── THE MERGE: the audit half that only the manual engine ever had ─────────────────────────
   *
   * `lib/guillotine/eliminationEngine.ts` carried an idempotency guard, a transaction, the
   * `GuillotineElimination` record, the survival log and the season counters — and was reachable
   * only from a manual POST route. This engine had the week evaluator, the cutoff, the tiebreak
   * resolver, roster release, chat and the event log, and is what specialty automation calls.
   * Neither was a superset, which is why both survived. `recordChopAudit` is the second engine's
   * half, lifted so this one can call it.
   *
   * ⚠ THE AUDIT TABLES ARE IN REDRAFT SPACE — `GuillotineSurvivalLog.rosterId` is a foreign key to
   * `RedraftRoster` — while everything above this line is in `Roster` space. That mismatch is what
   * made the two engines unmergeable until `Roster.redraftRosterId` existed. Every id handed to the
   * audit is translated first, and a roster with no counterpart is dropped from the audit rather
   * than passed through, because an untranslated id would violate that foreign key.
   */
  const scoredRosterIds = evalResult.scores.map((s) => s.rosterId)
  const redraftById = await resolveRedraftRosterIds(input.leagueId, scoredRosterIds).catch(
    () => new Map<string, string>(),
  )

  const ordered = [...evalResult.scores].sort((a, b) => b.periodPoints - a.periodPoints)
  const chopSet = new Set(choppedRosterIds)
  const chopLineScore =
    [...evalResult.scores]
      .sort((a, b) => a.periodPoints - b.periodPoints)
      .find((s) => !chopSet.has(s.rosterId))?.periodPoints ?? minPoints

  /*
   * ⚠ THE EMPTY CASE IS SKIPPED, NOT QUERIED. When no roster resolves to a RedraftRoster the id
   * list is empty, and `id: { in: [] }` is a round-trip that cannot return a row -- paid on every
   * chop in a league whose links have not been reconciled, which is the common case before the
   * backfill runs.
   *
   * 🛑 AND THE `.catch` BELOW COULD NOT COVER IT. `prisma.redraftRoster.findMany` reads a property
   * off `prisma.redraftRoster` BEFORE any promise exists, so an absent delegate throws
   * synchronously and `.catch` never sees it. That is not hypothetical: it is what
   * `guillotine-full-regression` hit -- the audit lift landed a read this engine had previously
   * reached only behind an `owners.length` guard, and the suite went red on main. A rejected
   * promise is the only failure a `.catch` converts; a missing delegate is a TypeError.
   */
  const redraftIds = [...redraftById.values()]
  const redraftRows = redraftIds.length
    ? await prisma.redraftRoster
        .findMany({
          where: { id: { in: redraftIds } },
          select: { id: true, teamName: true, ownerName: true, ownerId: true },
        })
        .catch(
          () =>
            [] as Array<{ id: string; teamName: string | null; ownerName: string; ownerId: string }>,
        )
    : []
  const metaById = new Map(redraftRows.map((r) => [r.id, r]))

  const auditChopped = choppedRosterIds.flatMap((rosterId) => {
    const redraftRosterId = redraftById.get(rosterId)
    if (!redraftRosterId) return []
    const meta = metaById.get(redraftRosterId)
    const score = evalResult.scores.find((s) => s.rosterId === rosterId)?.periodPoints ?? 0
    return [
      {
        redraftRosterId,
        teamName: meta?.teamName ?? meta?.ownerName ?? 'Team',
        ownerId: meta?.ownerId ?? '',
        score,
        rankAmongActive: ordered.findIndex((s) => s.rosterId === rosterId) + 1,
        marginBelowSafe: chopLineScore - score,
      },
    ]
  })

  const auditStandings = ordered.flatMap((s, i) => {
    const redraftRosterId = redraftById.get(s.rosterId)
    if (!redraftRosterId) return []
    return [
      {
        redraftRosterId,
        score: s.periodPoints,
        rankAmongActive: i + 1,
        eliminated: chopSet.has(s.rosterId),
        marginAboveChopLine: s.periodPoints - chopLineScore,
        /* Bottom quarter of the field and not chopped — the definition `GuillotineDangerEngine` uses. */
        wasInDangerZone: !chopSet.has(s.rosterId) && i >= Math.floor(ordered.length * 0.75),
      },
    ]
  })

  const audit = await recordChopAudit({
    leagueId: input.leagueId,
    season: input.season,
    scoringPeriod: input.weekOrPeriod,
    chopped: auditChopped,
    standings: auditStandings,
    teamsActiveThisPeriod: evalResult.scores.length,
    /*
     * Real, where the manual engine hardcoded false — this engine knows whether a tie was broken.
     *
     * ⚠ `stepUsed != null` IS THE WHOLE TEST, and the first version of this line got it wrong in a
     * way only the compiler caught. It read `stepUsed != null && stepUsed !== 'lowest_score'`, and
     * `TiebreakStep` has no such member — so the second clause was always true, and TS2367 said so.
     * The typecheck pair on the picked tip is what surfaced it; every test stayed green, because the
     * expression still produced a boolean and the audit tests supply `wasTiebreaker` directly.
     *
     * `resolveTiebreak` returns a step ONLY when it had to break a tie: null for "no candidates",
     * null for "no tied candidates", and a named step otherwise. So non-null already means exactly
     * "a tie was broken", and the extra clause was inventing a distinction that does not exist.
     */
    wasTiebreaker: stepUsed != null,
  }).catch((e) => {
    console.warn(
      '[guillotine] chop audit failed; the chop itself stands',
      JSON.stringify({ leagueId: input.leagueId, week: input.weekOrPeriod, error: e instanceof Error ? e.message : String(e) }),
    )
    return { recorded: false, reason: 'no_guillotine_season' } as const
  })

  for (const rosterId of choppedRosterIds) {
    /*
     * Mark the team ELIMINATED; do NOT unclaim it.
     *
     * 🛑 A chopped manager loses their team, not their league. This used to clear `claimedByUserId`
     * / `platformUserId` and set `isOrphan`, and `assertLeagueMember` admits a non-owner only through
     * a claimed team — so in native leagues (where `externalId` IS the roster id and the filter
     * matches) every chopped manager was 403'd out of standings, season and history pages. Orphaning
     * also offered the dead seat for adoption. Elimination is the `eliminatedAt` axis
     * (`lib/decision-os/value-v2/teamLifecycle.ts`); the roster itself is emptied by the release below.
     *
     * In imported leagues `externalId` is the platform's slot number, not a roster id, so this
     * matches nothing there — logged rather than guessed, as before.
     */
    const marked = await prisma.leagueTeam
      .updateMany({
        where: { leagueId: input.leagueId, externalId: rosterId, eliminatedAt: null },
        data: { eliminatedAt: new Date(), lifecycleState: 'CURRENT' },
      })
      .catch(() => ({ count: 0 }))
    if (marked.count === 0) {
      console.warn(
        '[guillotine] leagueTeam eliminated mark matched no row',
        JSON.stringify({ leagueId: input.leagueId, rosterId, reason: 'no team with externalId = rosterId (imported league slot number, or already marked)' }),
      )
    }
  }

  await appendEvent(input.leagueId, 'chop', {
    weekOrPeriod: input.weekOrPeriod,
    choppedRosterIds,
    tiebreakStepUsed: stepUsed,
    reason,
    commissionerOverride: Boolean(input.commissionerChoppedRosterIds?.length) || commissionerDecided,
  })
  await recordTeamsEliminated({
    leagueId: input.leagueId,
    week: input.weekOrPeriod,
    rosterIds: choppedRosterIds.map((id) => redraftById.get(id) ?? id),
    byCommissioner: Boolean(input.commissionerChoppedRosterIds?.length) || commissionerDecided,
  })

  /*
   * The chopped team's unspent FAAB, when the commissioner chose to pass it on (lib/guillotine/faabOnChop.ts): split
   * evenly, to the week's highest or lowest surviving scorer, or to the next team in waiver order, all of it or a
   * share. Made once per chop — the payout writes its own `faab_split` marker in the transaction that moves the
   * balances (./faabOnChopApply.ts) — and best-effort: the chop is recorded, so a failure here is logged, never
   * turned into a failed chop.
   */
  const faabPolicy = readFaabOnChop(endgameLeague?.settings)
  if (movesChoppedFaab(faabPolicy)) {
    const payout = {
      choppedRosterIds,
      survivorRosterIds: evalResult.activeRosterIds.filter((id) => !chopSet.has(id)),
      policy: faabPolicy,
      percent: readFaabOnChopPercent(endgameLeague?.settings),
      // The scores the chop itself ranked on, so "highest scorer" is the chop's own top score.
      weekPoints: new Map(evalResult.scores.map((row) => [row.rosterId, row.periodPoints])),
      key: `${seasonId ?? `season:${input.season ?? 'unknown'}`}:${input.weekOrPeriod}`,
    }
    try {
      const split = await redistributeChoppedFaab({
        choppedRosterIds: payout.choppedRosterIds,
        survivorRosterIds: payout.survivorRosterIds,
        policy: payout.policy,
        percent: payout.percent,
        weekPoints: payout.weekPoints,
        record: { leagueId: input.leagueId, key: payout.key, weekOrPeriod: input.weekOrPeriod },
      })
      if (split) {
        const applied = split.applied ?? 'split'
        // The payout records itself when it can; this is the older path (no marker written).
        if (!split.recorded) {
          await appendEvent(input.leagueId, 'faab_split', {
            weekOrPeriod: input.weekOrPeriod,
            choppedRosterIds,
            pool: split.pool,
            shares: Object.fromEntries(split.shares),
            taken: Object.fromEntries(split.taken),
            policy: faabPolicy,
            applied,
          })
        }
        if (!input.skipChat && input.systemUserId) {
          const paid = [...split.shares].filter(([, amount]) => amount > 0).map(([rosterId]) => rosterId)
          // An even split names nobody; the other rules name who was paid.
          const names = applied === 'split' ? {} : await getDisplayNamesForRosters(input.leagueId, paid).catch(() => ({}) as Record<string, string>)
          await createLeagueChatMessage(
            input.leagueId,
            input.systemUserId,
            `💰 ${describeFaabPayout({ applied, pool: split.pool, recipients: paid.map((id) => names[id] ?? 'a surviving team'), survivors: split.survivors, choppedCount: choppedRosterIds.length })}`,
            {
              idempotencyKey: `guillotine-faab-split:${input.leagueId}:${input.season ?? 'na'}:w${input.weekOrPeriod}`,
              type: 'host_announcement',
              metadata: { senderIsHost: true, guillotineFaabSplit: true },
            },
          )
        }
      }
    } catch (e) {
      console.warn(
        '[guillotine] FAAB payout after chop failed; the chop itself stands, and the payout is queued for the next run',
        JSON.stringify({ leagueId: input.leagueId, week: input.weekOrPeriod, error: e instanceof Error ? e.message : String(e) }),
      )
      // Retried by `retryPendingFaabPayouts` (settleFaabAfterChop below, and every native weekly run). Once per key.
      await markFaabPayoutPending(input.leagueId, { ...payout, weekPoints: Object.fromEntries(payout.weekPoints), weekOrPeriod: input.weekOrPeriod })
    }
  }

  // The timing the chop actually has ("free agents from week N", and a first-come league, make it immediate).
  const releaseTiming = await leagueReleaseTiming({
    leagueId: input.leagueId,
    timing: config.rosterReleaseTiming,
    settings: endgameLeague?.settings,
    week: input.weekOrPeriod,
  })
  if (!input.skipRosterRelease) {
    await releaseChoppedRosters({
      leagueId: input.leagueId,
      rosterIds: choppedRosterIds,
      releaseTiming,
    })
  }

  await settleFaabAfterChop(input.leagueId, seasonId, input.season, input.weekOrPeriod)

  /*
   * Chop night (2026-12-02): how close it was — the chopped team nearest the line against the lowest team that
   * survived, the same pair the audit's `marginBelowSafe` measures — for the chat post and every member's alert.
   */
  const lineRosterId = [...evalResult.scores].sort((a, b) => a.periodPoints - b.periodPoints).find((s) => !chopSet.has(s.rosterId))?.rosterId ?? null
  const closestChopped = Math.max(...evalResult.scores.filter((s) => chopSet.has(s.rosterId)).map((s) => s.periodPoints))
  const revealNames = await Promise.resolve()
    .then(() => getDisplayNamesForRosters(input.leagueId, lineRosterId ? [...choppedRosterIds, lineRosterId] : choppedRosterIds))
    .catch(() => ({}) as Record<string, string>)
  // A survivor with no name on file is not announced as "Unknown manager" to the whole league.
  const lineName = lineRosterId ? revealNames?.[lineRosterId] : undefined
  const chopLine =
    lineRosterId && Number.isFinite(closestChopped)
      ? {
          margin: Math.round((chopLineScore - closestChopped) * 10) / 10,
          survivorName: lineName && lineName !== UNKNOWN_MANAGER_NAME ? lineName : 'the lowest team left',
        }
      : null

  // One answer for the chat post and the alerts (./chopClaimRoute.ts).
  const claim = await chopClaimRoute({
    leagueId: input.leagueId,
    sport: endgameLeague?.sport,
    season: input.season,
    settings: endgameLeague?.settings,
    week: input.weekOrPeriod,
    timing: releaseTiming,
  }).catch(() => null)

  if (!input.skipChat && input.systemUserId) {
    // Best-effort. The chop is already recorded; an announcement that fails must not turn a completed
    // elimination into a failed one — the caller would retry a week that has already been chopped.
    try {
      await postChopToLeagueChat({
        leagueId: input.leagueId,
        weekOrPeriod: input.weekOrPeriod,
        choppedRosterIds,
        displayNames: await getDisplayNamesForRosters(input.leagueId, choppedRosterIds),
        userId: input.systemUserId,
        season: input.season,
        line: chopLine,
        claim,
      })
    } catch {
      /* the league goes unannounced this week; the chop stands */
    }
    // The weekly recap follows the announcement: deterministic, from this week's own scores, posted
    // once per week (lib/guillotine/weeklyRecap.ts). Best-effort for the same reason as above.
    try {
      await postAutomaticGuillotineRecap({
        leagueId: input.leagueId,
        week: input.weekOrPeriod,
        season: input.season,
        scores: evalResult.scores,
        choppedRosterIds,
        authorUserId: input.systemUserId,
      })
    } catch (e) {
      console.warn('[guillotine] weekly recap not posted', e instanceof Error ? e.message : 'unknown error')
    }
  }

  /*
   * Chop alerts (./chopAlerts.ts): the chopped team is told it is out, this week's survivors who went and
   * when those players can be claimed — push, email and the bell, by each manager's own settings.
   * Not tied to `skipChat`: a league with no owner to author a chat post still has managers to tell.
   * A retry of the same week is deduped per person. Best-effort for the same reason as the chat post.
   */
  try {
    const { sendChopResultAlerts } = await import('./chopAlerts')
    await sendChopResultAlerts({
      leagueId: input.leagueId,
      season: input.season,
      week: input.weekOrPeriod,
      choppedRosterIds,
      aliveRosterIds: evalResult.scores.map((s) => s.rosterId),
      displayNames: await getDisplayNamesForRosters(input.leagueId, choppedRosterIds),
      rosterReleaseTiming: releaseTiming,
      claim,
      periodWeeks: readPeriodWeeks(endgameLeague?.settings),
      line: chopLine,
    })
  } catch (e) {
    console.warn('[guillotine] chop alerts not sent; the chop stands', e instanceof Error ? e.message : 'unknown error')
  }

  // Their window closed unanswered: the commissioner is told which rule decided instead (never throws).
  if (lapsedTiebreak) {
    await noteCommissionerTiebreakLapsed({
      leagueId: input.leagueId,
      ...lapsedTiebreak,
      week: input.weekOrPeriod,
      stepUsed,
      periodWeeks: readPeriodWeeks(endgameLeague?.settings),
      choppedNames: choppedRosterIds.map((id) => revealNames?.[id]).filter((n): n is string => Boolean(n) && n !== UNKNOWN_MANAGER_NAME),
      now: new Date(),
    })
  }

  await appendEvent(input.leagueId, 'chop_animation_trigger', {
    weekOrPeriod: input.weekOrPeriod,
    choppedRosterIds,
  })

  return {
    leagueId: input.leagueId,
    weekOrPeriod: input.weekOrPeriod,
    choppedRosterIds,
    tiebreakStepUsed: stepUsed,
    reason,
    eliminationFlagged: flagged,
    audit,
  }
}

/**
 * The commissioner's "FAAB after a chop" rule (./faabAfterChop). Best-effort, like the announcement:
 * the chop is already recorded, and a retry of this week reaches the recovery branch, which runs it
 * again — once, because the step keeps its own marker.
 */
async function settleFaabAfterChop(leagueId: string, seasonId: string | null, season: number | null | undefined, weekOrPeriod: number): Promise<void> {
  const seasonKey = seasonId ?? `season:${season ?? 'unknown'}`
  try {
    await applyFaabAfterChop({ leagueId, seasonKey, weekOrPeriod })
  } catch (e) {
    console.warn('[guillotine] FAAB after chop not applied yet', JSON.stringify({ leagueId, weekOrPeriod, error: e instanceof Error ? e.message : String(e) }))
  }
  // After the reset, so a "resets to $X" rule cannot wipe the bonus out (./faabBonus.ts). Idempotent like it, and
  // finished by the "period already processed" branch when this pass fails.
  try {
    await applyTopScorerBonus({ leagueId, seasonKey, season, weekOrPeriod })
  } catch (e) {
    console.warn('[guillotine] top scorer FAAB bonus not applied yet', JSON.stringify({ leagueId, weekOrPeriod, error: e instanceof Error ? e.message : String(e) }))
  }
  // A chop's FAAB payout that failed (this one, or an earlier week's) is made now: once per chop, and never for a
  // chop that has since been undone (./faabOnChopApply.ts).
  try {
    await retryPendingFaabPayouts(leagueId)
  } catch (e) {
    console.warn('[guillotine] pending FAAB payouts not retried yet', JSON.stringify({ leagueId, weekOrPeriod, error: e instanceof Error ? e.message : String(e) }))
  }
  // Trades (./guillotineTrades.ts): the chopped teams' offers are cancelled, and trades close once few enough
  // teams are left. Idempotent, and finished by the same "period already processed" branch.
  try {
    const { settleTradesAfterChop } = await import('./guillotineTrades')
    await settleTradesAfterChop(leagueId, weekOrPeriod)
  } catch (e) {
    console.warn('[guillotine] trades after chop not settled yet', JSON.stringify({ leagueId, weekOrPeriod, error: e instanceof Error ? e.message : String(e) }))
  }
}

/**
 * Names for the league-chat chop announcement, which every member of the league reads.
 *
 * 🛑 THIS USED TO FALL BACK TO `AppUser.email` AND THEN TO THE RAW PLATFORM ID, so a chopped
 * manager without a display name had their email address posted into league chat. Names now come
 * from `resolveRosterDisplayNames` (league team name, display name, @username — never email), and
 * an unnamed roster reads as "Unknown manager" rather than an id.
 */
async function getDisplayNamesForRosters(leagueId: string, rosterIds: string[]): Promise<Record<string, string>> {
  const names = await resolveRosterDisplayNames(leagueId, rosterIds)
  const result: Record<string, string> = {}
  for (const id of rosterIds) {
    result[id] = names.get(id) ?? UNKNOWN_MANAGER_NAME
  }
  return result
}
