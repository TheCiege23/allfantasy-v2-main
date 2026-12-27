import { retryDraftTransaction } from './retryDraftTransaction'
import { isNonplayer } from './draftInventory'
import { settleInventory } from './settleInventory'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { DraftBlocker, nativeBoard, validateFinalBoard } from './validateFinalBoard'

export async function enqueueFinalization(tx: Prisma.TransactionClient, leagueId: string, sessionId: string) {
  // Due by the app's own clock, which is what `claimFinalization` compares it with. An auction relied on the
  // column's default instead, so a run whose clock is not the database's never started the season.
  await tx.draftFinalization.upsert({
    where: { sessionId }, create: { sessionId, leagueId, nextAttempt: new Date() }, update: {},
  })
}

export const MAX_ATTEMPTS = 6
export async function claimFinalization(leagueId: string, sessionId: string, actor?: string) {
  return prisma.$transaction(async tx => {
    const now = new Date()
    const claim = await tx.draftFinalization.updateMany({
      where: { leagueId, sessionId, readyAt: null, OR: [
        { state: { in: ['pending','retry','processing'] }, nextAttempt: { lte: now } },
        ...(actor ? [{ state: { in: ['blocked','retry'] } }] : []),
      ] },
      data: { attempt: { increment: 1 }, state: 'processing', lastAttempt: now,
        nextAttempt: new Date(now.getTime() + 300_000) },
    })
    if (!claim.count) return null
    const job = await tx.draftFinalization.findUniqueOrThrow({ where: { sessionId } })
    if (actor) await tx.draftFinalization.update({ where: { sessionId }, data: {
      audit: [...(Array.isArray(job.audit) ? job.audit : []), { actor, at: now.toISOString(), attempt: job.attempt }],
    } })
    return job
  })
}

export async function prepareLeague(leagueId: string, sessionId: string, actor?: string) {
  const job = await claimFinalization(leagueId, sessionId, actor)
  const key = { leagueId, sessionId }
  if (!job) return prisma.draftFinalization.findFirst({ where: key })
  const where = { ...key, attempt: job.attempt, state: 'processing' }
  let step = job.step
  try {
    if (!actor && job.attempt > MAX_ATTEMPTS) throw new DraftBlocker('attempts')
    const session = await prisma.draftSession.findFirst({
      where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, include: { picks: { orderBy: { overall: 'asc' } } },
    })
    if (!session || session.id !== sessionId || !nativeBoard(session) || session.status !== 'completed') {
      throw new DraftBlocker('superseded')
    }
    const { isSeasonTournamentDraft } = await import('@/lib/tournament/seasonDraftMutationGate')
    if (await isSeasonTournamentDraft(leagueId)) throw new DraftBlocker('authority')
    const members = await prisma.roster.findMany({ where: { leagueId }, select: { id: true } })
    const seats = validateFinalBoard(session, members.map(r => r.id))
    const current = await prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: [{ createdAt: 'desc' }, { season: 'desc' }] })
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { season: true } })
    if (current && current.season !== league.season) throw new DraftBlocker('season_changed')
    if ((job.seasonId && current?.id !== job.seasonId) || (current && !['setup','active'].includes(current.status))) {
      throw new DraftBlocker('season_changed')
    }
    const cap = await prisma.salaryCapLeagueConfig.findUnique({ where: { leagueId }, select: { startupDraftType: true } })
    if (cap) {
      const contracts = await prisma.playerContract.findMany({ where: { leagueId, status: 'active' } })
      for (const pick of session.picks) {
        if (isNonplayer(pick) || pick.position === 'SKIP' || pick.assetType === 'c2c_college' || pick.assetType === 'devy_pick') continue
        const matches = contracts.filter(contract => contract.playerId === pick.playerId)
        if (matches.length !== 1 || matches[0].rosterId !== pick.rosterId || matches[0].yearsTotal < 1 ||
            (session.draftType === 'auction' && matches[0].salary !== pick.amount)) {
          throw new DraftBlocker('contract', pick.rosterId)
        }
      }
    }
    for (const pick of session.picks) {
      if (pick.assetType !== 'c2c_college' && pick.assetType !== 'devy_pick') continue
      const rights = await prisma.devyRights.findMany({
        where: { leagueId, devyPlayerId: pick.playerId!, state: pick.assetType === 'c2c_college' ? 'COLLEGE_ACTIVE' : 'NCAA_DEVY_ACTIVE' },
        select: { rosterId: true },
      })
      if (rights.length !== 1 || rights[0].rosterId !== pick.rosterId) throw new DraftBlocker('rights', pick.rosterId)
    }
    if (step === 'board' || step === 'rosters') {
      step = 'rosters'
      await prisma.draftFinalization.update({ where, data: { step, seasonId: current?.id } })
      const { finalizeRosterAssignments } = await import('./RosterAssignmentService')
      await finalizeRosterAssignments(leagueId, sessionId, { attempt: job.attempt, seats })
      step = 'season'
    }
    if (step === 'season') {
      const { syncCompletedDraftToRedraftSeason } = await import('@/lib/redraft/finalizeDraftToRedraftSeason')
      const summary = await syncCompletedDraftToRedraftSeason(leagueId, { sessionId, seats, seasonId: current?.id, attempt: job.attempt })
      if (summary.skipped || !summary.seasonId) throw new DraftBlocker('season')
      await prisma.draftFinalization.update({ where, data: { step: 'specialty', seasonId: summary.seasonId } })
      step = 'specialty'
    }
    const checkpoint = await prisma.draftFinalization.findFirstOrThrow({ where })
    if (!checkpoint.seasonId) throw new DraftBlocker('season')
    if (checkpoint.step !== 'verify') {
      const { initializeSpecialty } = await import('./postDraftFinalizeArtifacts')
      await initializeSpecialty(leagueId, checkpoint.seasonId)
      await prisma.draftFinalization.update({ where, data: { step: 'verify' } })
    }
    step = 'verify'
    const { lifecycle, activated } = await retryDraftTransaction(() => prisma.$transaction(async tx => {
      const latest = await tx.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
      if (latest?.id !== sessionId || latest.status !== 'completed' || latest.version !== session.version) throw new DraftBlocker('superseded')
      const season = await tx.redraftSeason.findFirst({ where: { leagueId }, orderBy: [{ createdAt: 'desc' }, { season: 'desc' }] })
      if (!season || season.season !== league.season || season.id !== checkpoint.seasonId || !['active','setup'].includes(season.status)) throw new DraftBlocker('season')
      const links = await tx.roster.findMany({ where: { leagueId, id: { in: seats } }, select: { id: true, redraftRosterId: true } })
      const teams = await tx.redraftRoster.findMany({ where: { seasonId: season.id }, select: { id: true } })
      if (links.length !== seats.length || new Set(links.map(l => l.redraftRosterId)).size !== seats.length ||
          links.some(l => !teams.some(t => t.id === l.redraftRosterId))) throw new DraftBlocker('mapping')
      const players = await tx.redraftRosterPlayer.findMany({
        where: { rosterId: { in: teams.map(t => t.id) }, droppedAt: null }, select: { playerId: true, rosterId: true },
      })
      for (const p of session.picks) {
        if (isNonplayer(p) || p.position === 'SKIP' || ['devy_pick','c2c_college'].includes(p.assetType ?? '')) continue
        const matches = players.filter(x => x.playerId === p.playerId)
        if (matches.length > (session.playerCopies ?? 1) ||
            matches.filter(x => x.rosterId === links.find(l => l.id === p.rosterId)?.redraftRosterId).length !== 1) {
          throw new DraftBlocker('assignment', p.rosterId)
        }
      }
      const { applyPostDraftLifecycleInTransaction } = await import('@/server/services/leagueLifecycleService')
      if (season.status === 'setup') {
        await tx.redraftSeason.update({ where: { id: season.id }, data: { status: 'active' } })
      }
      await settleInventory(tx, session)
      const transition = await applyPostDraftLifecycleInTransaction(tx, leagueId)
      if (!transition.applied && transition.from !== 'post_draft' && transition.from !== 'in_season') {
        throw new DraftBlocker('lifecycle')
      }
      await tx.draftFinalization.update({ where, data: {
        state: 'ready', step: 'done', readyAt: new Date(), nextAttempt: new Date(), issue: null, affectedRoster: null,
      } })
      return { lifecycle: transition, activated: season }
    }, { isolationLevel: 'Serializable', timeout: 15000 }))
    await import('@/lib/redraft/finalizeDraftToRedraftSeason')
      .then(m => m.emitSeasonActivated(leagueId, activated))
      .catch(() => console.warn('[draft] season event pending', { leagueId }))
    const { logAction } = await import('@/server/services/auditService')
    if (lifecycle?.applied && lifecycle.commissionerUserId && lifecycle.from != null && lifecycle.to != null) {
      void logAction({
        leagueId,
        userId: lifecycle.commissionerUserId,
        actionType: 'lifecycle_transition',
        entityType: 'league',
        entityId: leagueId,
        beforeState: { lifecycleState: lifecycle.from },
        afterState: { lifecycleState: lifecycle.to },
        metadata: { source: 'draft_completion' },
      }).catch(() => {})
    }
  } catch (err) {
    const blocker = err instanceof DraftBlocker ? err : null
    const retry = !blocker && job.attempt < MAX_ATTEMPTS
    await prisma.draftFinalization.updateMany({ where, data: {
      state: blocker?.code === 'superseded' ? 'superseded' : retry ? 'retry' : 'blocked',
      issue: blocker?.code ?? step, affectedRoster: blocker?.roster ?? null,
      nextAttempt: retry ? new Date(Date.now() + 30_000 * 2 ** job.attempt) : null,
    } })
    console.error('[draft preparation]', { leagueId, sessionId, step, attempt: job.attempt, issue: blocker?.code ?? 'operation_failed' })
  }
  return prisma.draftFinalization.findFirst({ where: key })
}

export async function retryGrades(leagueId: string, sessionId: string) {
  const current = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
  if (current?.id !== sessionId || !nativeBoard(current) || current.status !== 'completed') return
  const where = { leagueId, sessionId, state: 'ready', gradedAt: null }
  const claimed = await prisma.draftFinalization.updateMany({
    where: { ...where, nextAttempt: { lte: new Date() }, gradeAttempts: { lt: MAX_ATTEMPTS } },
    data: { gradeAttempts: { increment: 1 }, nextAttempt: new Date(Date.now() + 300_000) },
  })
  if (!claimed.count) return
  try {
    const { computeAndPersistDraftRankings } = await import('@/lib/post-draft-manager-ranking')
    if (!await computeAndPersistDraftRankings(leagueId)) throw new Error('grades')
    await prisma.draftFinalization.updateMany({ where, data: { gradedAt: new Date(), nextAttempt: null } })
  } catch {
    console.warn('[draft grades pending]', { leagueId, sessionId })
  }
}

export async function recoverDrafts() {
  const due = await prisma.draftFinalization.findMany({
    where: { nextAttempt: { lte: new Date() }, gradeAttempts: { lt: MAX_ATTEMPTS } },
    orderBy: { nextAttempt: 'asc' }, take: 5,
  })
  let errors = 0
  for (const job of due) {
    const { leagueId, sessionId } = job
    try {
      const latest = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
      if (latest?.id !== sessionId || !nativeBoard(latest)) {
        await prisma.draftFinalization.updateMany({ where: { sessionId }, data: { nextAttempt: null, ...(!job.readyAt && { state: 'superseded' }) } })
      } else if (job.readyAt) await retryGrades(leagueId, sessionId)
      else if (latest.status === 'completed') await prepareLeague(leagueId, sessionId)
      else {
        const { completeDraftSession } = await import('./DraftSessionService')
        // Bound a failure between the pick commit and the board transition as well.
        const attempt = job.attempt + 1
        const reserved = await prisma.draftFinalization.updateMany({
          where: { sessionId, attempt: job.attempt, state: job.state, readyAt: null, nextAttempt: { lte: new Date() } },
          data: { lastAttempt: new Date(), nextAttempt: new Date(Date.now() + 60_000), attempt },
        })
        if (!reserved.count) continue
        try {
          if (!await completeDraftSession(leagueId, sessionId)) throw new Error('board')
        } catch {
          await prisma.draftFinalization.updateMany({
            where: { sessionId, attempt, readyAt: null },
            data: { issue: 'board', state: attempt >= MAX_ATTEMPTS ? 'blocked' : 'retry',
              nextAttempt: attempt >= MAX_ATTEMPTS ? null : new Date(Date.now() + 30_000 * 2 ** attempt) },
          })
        }
      }
    } catch {
      errors++
      console.error('[draft recovery failed]', { sessionId })
    }
  }
  return { scanned: due.length, errors }
}
