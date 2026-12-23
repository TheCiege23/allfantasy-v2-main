import { completeSeasonDraft } from '@/lib/tournament/seasonDraftCompletion'
import { isSeasonTournamentDraft } from '@/lib/tournament/seasonDraftMutationGate'
﻿/**
 * Post-draft artifacts after DraftSession is marked completed: roster materialization + persisted grades.
 * Kept separate from DraftSessionService to avoid circular imports with ranking/draft-grade code.
 */

import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'

import { prepareLeague, retryGrades } from './finalizationJob'
import { nativeBoard } from './validateFinalBoard'

export async function initializeSpecialty(leagueId: string, redraftSeasonId: string) {
  const { ensureNativeTournamentEntries } = await import('@/lib/bestball/nativeTournament')
  await ensureNativeTournamentEntries(leagueId, redraftSeasonId)
  const { ensureGuillotineSeason } = await import('@/lib/guillotine/ensureGuillotineSeason')
  const guillotine = await ensureGuillotineSeason({ leagueId, redraftSeasonId })
  if (!guillotine.ok && guillotine.reason !== 'NOT_GUILLOTINE') throw new Error(guillotine.reason)
  const { ensureZombieSeasonActivated } = await import('@/lib/zombie/activateNativeZombieLeague')
  const zombie = await ensureZombieSeasonActivated({ leagueId, redraftSeasonId })
  if (!zombie.ok && zombie.reason !== 'NOT_ZOMBIE') throw new Error(zombie.reason)
  const { bootstrapSGAfterDraft } = await import('@/lib/survivor-guillotine/operations')
  const combined = await bootstrapSGAfterDraft(leagueId)
  if (combined.status === 'missing_setup' || combined.status === 'draft_incomplete') {
    throw new Error('Survivor Guillotine setup pending: ' + combined.status)
  }
  const { runSurvivorPostDraftBootstrap } = await import('@/lib/survivor/SurvivorDraftBootstrapService')
  const survivor = await runSurvivorPostDraftBootstrap(leagueId, { canonicalOnly: true })
  if (survivor.setupComplete === false) throw new Error('Survivor')
}

export async function runPostDraftFinalizationArtifacts(leagueId: string, expectedId?: string) {
  if (await isSeasonTournamentDraft(leagueId)) return
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (!session || session.status !== 'completed' || !nativeBoard(session) || (expectedId && session.id !== expectedId)) return
  if (session.draftModeLabel === 'imported_rosters' && !expectedId) {
    const { finalizeRosterAssignments } = await import('./RosterAssignmentService')
    await finalizeRosterAssignments(leagueId, session.id)
    const { syncCompletedDraftToRedraftSeason } = await import('@/lib/redraft/finalizeDraftToRedraftSeason')
    const summary = await syncCompletedDraftToRedraftSeason(leagueId)
    if (summary.seasonId) await initializeSpecialty(leagueId, summary.seasonId)
    return
  }
  // A historical board without a job is never replayed on a read.
  const result = await prepareLeague(leagueId, session.id)
  if (result?.readyAt) await retryGrades(leagueId, session.id)
}

export async function syncPostDraftArtifactsIfCompletedThrottled(leagueId: string) {
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true, finalization: { select: { nextAttempt: true } } } })
  if (session?.status === 'completed' && session.finalization?.nextAttempt && session.finalization.nextAttempt <= new Date()) {
    await runPostDraftFinalizationArtifacts(leagueId, session.id)
  }
}

/**
 * Self-heal: all picks exist but session still `in_progress` / `paused` (e.g. completion step failed mid-flight).
 * Calls `completeDraftSession` which is idempotent when already completed.
 */
export async function repairDraftCompletionIfBoardFull(leagueId: string): Promise<boolean> {
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true, rounds: true, teamCount: true, _count: { select: { picks: true } } },
  })
  if (!session) return false

  const totalPicks = session.rounds * session.teamCount
  // Live room polls should not take the completion lock while picks are still being made.
  if (session._count.picks < totalPicks) return false

  const seasonCompleted = await completeSeasonDraft(leagueId)
  if (seasonCompleted !== null) return seasonCompleted
  if (session.status === 'completed') return false
  const rows = await prisma.draftPick.findMany({
    where: { sessionId: session.id },
    select: { overall: true, playerName: true, position: true, pickMetadata: true },
  })
  const { isDraftBoardFull } = await import('@/lib/live-draft-engine/draftPickEmpty')
  if (!isDraftBoardFull(rows as any, totalPicks)) return false

  const { completeDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
  return completeDraftSession(leagueId, session.id)
}
