import 'server-only'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { acquireAutomationLock, releaseAutomationLock } from '@/lib/automation/locks'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { completeSeasonDraft } from './seasonDraftCompletion'
import { refreshSeasonDraftPool } from './seasonDraftRefresh'
import { handoffCompletedSeasonDraft, seasonScoringId } from './seasonDraftHandoff'
import { hasSeasonDraftRelease } from './seasonDraftReleaseGate'
import { startSeasonDraft } from './seasonDraftStart'
import { activateSeasonStage, advanceSeasonStage, lockSeasonShell, provisionSeasonStage } from './seasonRounds'
import { scoreSeasonLeaguePeriod } from './seasonScoring'
import { resolveSeasonDraftWindow } from './seasonRules'
import { deliverPendingSeasonReports } from './seasonReportChat'
import { deliverPendingSeasonSheetReport } from './seasonReportSheets'
import { deliverManagedSeasonSheets } from './seasonManagedSheets'
import { remindSeasonDraft } from './seasonDraftReminder'
import { loadSeasonAdvancement } from './seasonAdvancement'
import { reconcileSeasonScoringBlockers } from './seasonScoringBlockerHistory'
import { sendSeasonCommissionerAlert, sendSeasonScoringClearedAlert } from './seasonCommissionerAlerts'
import { claimNextSeasonTournament, rotateSeasonRooms } from './seasonTournamentRotation'
import { lockAndCheckSeasonRecovery, SCORE_DELAYED, seasonRecoveryHeld } from './seasonRecoveryState'

async function progressDraft(leagueId: string, kind: string, now: Date) {
  if (kind === 'auto') {
    const { fillAutoDraftBoard } = await import('@/lib/live-draft-engine/autoDraftFill')
    const result = await fillAutoDraftBoard(leagueId, { maxPicks: 24, deadlineAt: Date.now() + 12_000 })
    if (!result.completed && result.stopped !== 'budget') throw new Error('Tournament auto-draft could not fill the next pick (' + result.stopped + ').')
  } else if (kind === 'auction') {
    const { runAuctionAutomationTick } = await import('@/lib/live-draft-engine/auction')
    await runAuctionAutomationTick(leagueId)
  } else {
    const { processExpiredDraftPickForLeague } = await import('@/lib/live-draft-engine/expired-picks/processExpiredDraftPicks')
    const result = await processExpiredDraftPickForLeague(leagueId, now)
    if (result.outcome === 'error') throw new Error(result.message)
  }
}

type SeasonTournamentDeps = Parameters<typeof scoreSeasonLeaguePeriod>[3] & {
  refreshDraft?: typeof refreshSeasonDraftPool
  progressDraft?: typeof progressDraft
  dispatchDraftReminder?: Parameters<typeof remindSeasonDraft>[1]
}

/** A sweep lease prevents concurrent jobs from consuming the same room and database capacity.
 * Stage, draft and result writes also have their own database fences.
 */
export async function runSeasonTournament(tournamentId: string, now = new Date(), deps: SeasonTournamentDeps = {}) {
  const key = 'season-tournament:' + tournamentId, owner = randomUUID()
  const lock = await acquireAutomationLock(key, { owner, ttlMs: 90_000 })
  if (!lock.ok) return { processed: 0, advanced: false, errors: lock.reason.startsWith('Lock held') ? [] : ['Could not claim tournament sweep.'] }
  try {
    return await sweepSeasonTournament(tournamentId, now, deps)
  } finally {
    await releaseAutomationLock(key, owner).catch(() => {})
  }
}

async function sweepSeasonTournament(tournamentId: string, now: Date, deps: SeasonTournamentDeps) {
  const shell = await prisma.tournamentShell.findUnique({ where: { id: tournamentId } })
  if (!shell || shell.status !== 'rules_published' || !['NFL', 'NBA', 'MLB', 'NHL', 'NCAAB', 'NCAAF', 'SOCCER'].includes(shell.sport)) return { processed: 0, advanced: false, errors: [] }
  if (await seasonRecoveryHeld(prisma, tournamentId)) return { processed: 0, advanced: false, errors: [] }
  const stage = Math.max(1, shell.currentRoundNumber)
  const field = await provisionSeasonStage(tournamentId, stage, now)
  if (!field) return { processed: 0, advanced: false, errors: [] }
  const round = await prisma.tournamentRound.findUnique({
    where: { tournamentId_roundNumber: { tournamentId, roundNumber: stage } },
  })
  const { manifest, id: freezeId } = field
  const rules = manifest.config.rules!
  const strictDeadline = !!rules.calendar.draftOverrides
  if (round ? !['drafting', 'active'].includes(round.status) : !strictDeadline) return { processed: 0, advanced: false, errors: [] }
  const startsAt = round ? new Date(rules.calendar.periods.find(period => period.number === round.weekStart)!.startsAt) : null
  const ids = manifest.leagues.map(pool => seasonResourceId(freezeId, pool.key))
  const escalationAt = stage < 3
    ? (rules.calendar.draftOverrides ?? []).filter(row => row.stage === stage + 1).map(row => row.startsAt)
      .concat(rules.calendar.drafts.filter(row => row.stage === stage + 1).map(row => row.startsAt))
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0]!
    : undefined
  const errors: string[] = []
  // Retry delivery against the prepared stage, including after the advancement sweep has ended.
  if (stage > 1 && round) {
    await sendSeasonScoringClearedAlert({ tournamentId, userId: shell.commissionerId, stage, fieldId: freezeId, leagues: manifest.leagues })
      .catch(() => errors.push('Scoring recovery alert will retry.'))
  }

  let processed = 0
  const work = async (leagueId: string) => {
    if (round?.status === 'active') {
      const season = await prisma.redraftSeason.findUnique({ where: { id: seasonScoringId(leagueId) } })
      if (season?.status === 'active' && season.currentWeek <= round.weekEnd) {
        const period = rules.calendar.periods.find(row => row.number === season.currentWeek)!
        let finalized = false
        try {
          finalized = await scoreSeasonLeaguePeriod(leagueId, period.number, now, deps)
        } finally {
          if (!finalized && now.getTime() >= Date.parse(period.finalizesAt)) {
            await trackSeasonScoringDelay(tournamentId, leagueId, stage, period.number, now, escalationAt, shell.commissionerId)
          }
        }
      }
      return
    }
    const pool = manifest.leagues[ids.indexOf(leagueId)]!
    const window = resolveSeasonDraftWindow(rules.calendar, stage, pool)!
    const sessionId = seasonResourceId(freezeId, pool.key + ':draft')
    const alertDraft = (milestone: 'start' | 'completion', deadline: string) => sendSeasonCommissionerAlert({
      tournamentId, userId: shell.commissionerId, leagueId, roomKey: pool.key, roomName: pool.name, stage,
      incident: { kind: 'draft', milestone, deadline, sessionId },
    })
    const session = await prisma.draftSession.findUnique({
      where: { id: sessionId }, include: { _count: { select: { picks: true } } },
    })
    if (session?.status === 'completed' && await prisma.redraftSeason.count({ where: { id: seasonScoringId(leagueId) } })) return
    const draftDeadline = new Date(window.completeBy)
    if (session && session.status !== 'tournament_setup_blocked' && session._count.picks === session.rounds * session.teamCount) {
      if (await completeSeasonDraft(leagueId, now) && await handoffCompletedSeasonDraft(leagueId, now)) return
    }
    if (strictDeadline && now >= draftDeadline) {
      if (session?.startedAt) {
        const onTime = await prisma.draftPick.count({ where: {
          sessionId, playerId: { not: null }, playerName: { not: '' }, position: { not: '' },
          OR: [{ pickedAt: { lte: draftDeadline } }, { pickedAt: null, createdAt: { lte: draftDeadline } }],
        } })
        if (onTime === session.rounds * session.teamCount) return // The draft finished on time and the roster handoff can retry.
      }
      // The buffer lets an in-flight pick settle before the worker records the missed deadline.
      if (!startsAt || now >= startsAt) {
        const id = seasonResourceId(sessionId, 'deadline-missed')
        await prisma.tournamentAuditLog.upsert({
          where: { id }, update: {},
          create: { id, tournamentId, actorType: 'system', action: 'season_draft_deadline_missed', targetType: 'league', targetId: leagueId,
            createdAt: now, data: { stage, key: pool.key, completeBy: window.completeBy, manifestHash: manifest.manifestHash } },
        })
      }
      await alertDraft('completion', window.completeBy)
      return
    }
    if ((stage === 1 && session?.status === 'pre_draft') || (stage > 1 && session?.status === 'tournament_setup_blocked')) {
      const league = stage === 1 ? await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }) : null
      const released = stage > 1 || (league && await hasSeasonDraftRelease(leagueId, league.settings))
      if (released) {
        try {
          await remindSeasonDraft({ tournamentId, leagueId, sessionId, pool, startsAt: window.startsAt, now }, deps.dispatchDraftReminder)
        } catch {
          errors.push(leagueId + ': Draft reminder will retry before the scheduled start.')
        }
        if (await startSeasonDraft(leagueId, now, deps.refreshDraft)) return
      }
    } else if (session?.status === 'in_progress' && startsAt && now < startsAt &&
      (manifest.config.draftType === 'auto' || (session.timerEndAt && session.timerEndAt <= now))) {
      await (deps.progressDraft ?? progressDraft)(leagueId, manifest.config.draftType, now)
    }
    if (!session?.startedAt && session?.status !== 'completed' && now.getTime() >= Date.parse(window.startsAt)) {
      const current = await prisma.draftSession.findUnique({ where: { id: sessionId }, select: { startedAt: true, status: true } })
      if (!current?.startedAt && current?.status !== 'completed') await alertDraft('start', window.startsAt)
    }
  }
  // Rotate the starting room if a provider outage consumes the per-tick budget.
  const rotated = await rotateSeasonRooms(tournamentId, ids)
  const deadline = Date.now() + 38_000
  const batchSize = 2
  for (let i = 0; i < rotated.length && Date.now() < deadline; i += batchSize) {
    const batch = rotated.slice(i, i + batchSize)
    const results = await Promise.allSettled(batch.map(work))
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') processed++
      else errors.push(batch[index] + ': ' + (result.reason instanceof Error ? result.reason.message : 'Tournament operation failed.'))
    })
  }
  const advanced = !startsAt ? false
    : round?.status === 'drafting' ? await activateSeasonStage(tournamentId, stage, startsAt, now)
    : await advanceSeasonStage(tournamentId, stage, now)
  if (!advanced && round?.status === 'active' && stage < 3 &&
    now.getTime() >= Date.parse(rules.calendar.periods.find(period => period.number === round.weekEnd)!.finalizesAt)) {
    try {
      const advancement = await loadSeasonAdvancement(tournamentId, now)
      if (advancement?.stage === stage && !advancement.held && !advancement.waitingOnWindow) {
        await prisma.$transaction(async tx => {
          const current = await lockSeasonShell(tx, tournamentId)
          if (current?.currentRoundNumber !== stage || current.status !== 'rules_published' || await seasonRecoveryHeld(tx, tournamentId)) return
          await reconcileSeasonScoringBlockers(tx, tournamentId, stage, now, advancement.blockers)
        })
        for (const blocker of advancement.blockers) {
          const leagueId = seasonResourceId(freezeId, blocker.key)
          await sendSeasonCommissionerAlert({ tournamentId, userId: shell.commissionerId, leagueId, stage,
            roomKey: blocker.key, roomName: blocker.name,
            incident: { kind: 'scoring', cut: advancement.period, sport: advancement.sport,
              periods: blocker.periods, needsReview: blocker.needsReview },
          }).catch(() => errors.push(leagueId + ': Scoring blocker alert will retry.'))
        }
      }
    } catch {
      errors.push('Scoring blocker activity could not be recorded and will retry.')
    }
  }
  return { processed, advanced, errors }
}

async function trackSeasonScoringDelay(tournamentId: string, leagueId: string, stage: number, period: number, now: Date, escalationAt: string | undefined, ownerId: string) {
  const id = seasonResourceId(leagueId, 'score-delay:' + period)
  const seasonId = seasonScoringId(leagueId)
  await prisma.$transaction(async tx => {
    if (await lockAndCheckSeasonRecovery(tx, tournamentId)) return
    await tx.$queryRaw`SELECT id FROM redraft_seasons WHERE id = ${seasonId} FOR UPDATE`
    const current = await tx.redraftSeason.findUnique({ where: { id: seasonId }, select: { currentWeek: true, status: true } })
    if (current?.status !== 'active' || current.currentWeek !== period) return
    await tx.tournamentAuditLog.upsert({
      where: { id }, update: {},
      create: { id, tournamentId, roundNumber: stage, actorType: 'system', action: SCORE_DELAYED, targetType: 'league', targetId: leagueId, createdAt: now,
        data: { period, stage, ownerId, escalationAt: escalationAt ?? now.toISOString() } },
    })
  })
}

export async function runDueSeasonTournaments(now = new Date()) {
  const next = await claimNextSeasonTournament()
  const due = next ? [next] : []
  const [runs, chat, sheets, managed] = await Promise.all([
    Promise.allSettled(due.map(shell => runSeasonTournament(shell.id, now))),
    deliverPendingSeasonReports(now).catch(() => ({ posted: 0, errors: ['Standings chat delivery will retry.'] })),
    deliverPendingSeasonSheetReport(now),
    deliverManagedSeasonSheets(now),
  ])
  return runs.reduce((summary, run, index) => {
    if (run.status === 'fulfilled') {
      summary.processed += run.value.processed
      summary.advanced += Number(run.value.advanced)
      summary.errors.push(...run.value.errors)
    } else summary.errors.push(due[index]!.id + ': ' + (run.reason instanceof Error ? run.reason.message : 'Tournament run failed.'))
    return summary
  }, { scanned: due.length, processed: 0, advanced: 0, chatPosts: chat.posted, sheetPosts: sheets.posted + managed.posted, errors: [...chat.errors, ...sheets.errors, ...managed.errors] })
}
