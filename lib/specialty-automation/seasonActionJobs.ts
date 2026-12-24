import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { resolveSpecialtyConceptKey } from './types'
import { actionKey, CROWN_RELEASE_RETIRED, requireEvidence, ReviewRequired, seasonAction, type SeasonAction } from './seasonActions'

export const SEASON_JOB = 'commissioner_season_action'
const jobSelect = { id: true, status: true, scheduledFor: true, finishedAt: true, metadata: true, lastError: true }

export function listSeasonActions(leagueId: string, userId?: string) {
  return prisma.automationJob.findMany({
    where: { leagueId, userId, jobType: SEASON_JOB }, orderBy: { scheduledFor: 'desc' }, take: 50, select: jobSelect,
  })
}

async function checkScope(db: Prisma.TransactionClient, leagueId: string, userId: string, action: SeasonAction) {
  const league = await db.league.findUnique({ where: { id: leagueId }, select: {
    userId: true, season: true, status: true, sport: true, platform: true, leagueType: true,
    leagueVariant: true, emergencyPaused: true, survivorMode: true, guillotineMode: true, settings: true,
  } })
  requireEvidence(league && league.userId === userId && league.platform && isNativePlatform(league.platform) &&
    league.season === action.season && !league.guillotineMode && !league.survivorMode &&
    !['archived', 'deleted'].includes(league.status?.toLowerCase() ?? ''), 'League, season or owner changed')
  requireEvidence(!league.emergencyPaused, 'League automation paused')
  // Retired: a dethroned King's players are released by the crown itself (lib/king-of-the-hill/service.ts).
  // A second, hand-scheduled release on top of that would drop three more players.
  requireEvidence(action.kind !== 'crown_release', CROWN_RELEASE_RETIRED)
  const concept = resolveSpecialtyConceptKey(league)
  const tags = [league.leagueType, league.leagueVariant].map(v => v?.toLowerCase())
  const matches = action.kind === 'devy_sync' ? concept === 'devy' && ['NFL', 'NBA'].includes(league.sport)
    : action.kind === 'royal_standings' ? concept === 'royal'
    : action.kind === 'vampire_swap' ? concept === 'pirate_vampire' && tags.includes('vampire') && league.sport === 'NFL'
    : concept === 'standard' && tags.some(v => v === 'salary_cap' || v === 'salarycap')
  requireEvidence(matches, 'Action does not match this league format')
  return league
}

export async function scheduleSeasonAction(leagueId: string, userId: string, action: SeasonAction, scheduledFor: Date) {
  await checkScope(prisma, leagueId, userId, action)
  const idempotencyKey = actionKey(leagueId, action, scheduledFor)
  const data = { leagueId, userId, jobType: SEASON_JOB, scheduledFor, idempotencyKey,
    status: 'scheduled', metadata: action, attemptCount: 0, lastError: null, startedAt: null, finishedAt: null }
  const existing = await prisma.automationJob.findUnique({ where: { idempotencyKey }, select: jobSelect })
  if (!existing) return prisma.automationJob.create({ data, select: jobSelect })
  if (existing.status === 'scheduled' && existing.scheduledFor?.getTime() === scheduledFor.getTime() &&
    JSON.stringify(seasonAction.parse(existing.metadata)) === JSON.stringify(action)) return existing
  requireEvidence(['cancelled', 'review'].includes(existing.status), 'Action already scheduled or settled')
  return prisma.automationJob.update({ where: { id: existing.id, status: existing.status }, data, select: jobSelect })
}

export async function cancelSeasonAction(leagueId: string, userId: string, id: string) {
  return prisma.automationJob.updateMany({
    where: { id, leagueId, userId, jobType: SEASON_JOB, status: 'scheduled' },
    data: { status: 'cancelled', finishedAt: new Date() },
  })
}

type Job = { id: string; userId: string | null; leagueId: string | null; metadata: Prisma.JsonValue; attemptCount: number }

async function execute(job: Job, startedAt: Date) {
  const { userId, leagueId } = job
  const parsed = seasonAction.safeParse(job.metadata)
  requireEvidence(leagueId && userId && parsed.success, 'Invalid scheduled action')
  const action = parsed.data
  const claim = { id: job.id, status: 'running', startedAt }
  const complete = async (tx: Prisma.TransactionClient, result: object) => {
    await tx.automationJob.update({ where: claim, data: { status: 'completed', finishedAt: new Date(),
      lastError: null, metadata: { action, result } as Prisma.InputJsonObject } })
    await tx.leagueEvent.create({ data: {
      leagueId, eventType: action.kind, title: 'Scheduled season action completed',
      visibility: 'commissioner', payload: { jobId: job.id, kind: action.kind, season: action.season },
    } })
  }
  if ('rule' in action) {
    const { settleSeasonAction } = await import('./settleSeasonAction')
    return prisma.$transaction(async tx => {
      await checkScope(tx, leagueId, userId, action)
      await complete(tx, await settleSeasonAction(tx, leagueId, userId, action))
    }, { isolationLevel: 'Serializable', timeout: 15000 })
  }

  // These services own their transactions. Their per-year receipts and guarded rights transitions
  // make a retry safe if the process stops before the outer job receipt is committed.
  const league = await checkScope(prisma, leagueId, userId, action)
  let result: object
  if (action.kind === 'devy_sync') {
    const { runLifecycleAutomationSync } = await import('@/lib/devy/lifecycle/DevyLifecycleAutomation')
    const sync = await runLifecycleAutomationSync({ leagueId, seasonYear: action.season,
      sport: league.sport === 'NBA' ? 'NBA' : 'NFL', enableExpiration: action.expireRights, enableAutoPromotion: false })
    if (sync.errors.length) throw new Error('Rights sync incomplete')
    result = sync
  } else {
    const season = await prisma.redraftSeason.findUnique({ where: { leagueId_season: { leagueId, season: action.season } },
      select: { status: true } })
    requireEvidence(season?.status === 'complete', 'Season has not been finalized')
    const config = await prisma.salaryCapLeagueConfig.findUnique({ where: { leagueId }, select: { rolloverEnabled: true } })
    requireEvidence(config && (action.kind !== 'cap_rollover' || config.rolloverEnabled), 'Cap settings do not allow this action')
    const cap = await import('@/lib/salary-cap/SalaryCapOffseasonCalendar')
    if (action.kind === 'cap_expiration') result = await cap.runExpirationPhase(leagueId, action.season)
    else if (action.kind === 'cap_rollover') {
      await cap.runRolloverPhase(leagueId, action.season)
      result = { fromYear: action.season }
    } else result = await cap.advanceToNewSeason(leagueId, action.season + 1)
  }
  await prisma.$transaction(tx => complete(tx, result))
}

export async function processSeasonActions(now = new Date(), limit = 10) {
  const due = { jobType: SEASON_JOB, OR: [
    { status: 'scheduled', scheduledFor: { lte: now } },
    { status: 'running', startedAt: { lt: new Date(now.getTime() - 30 * 60_000) } },
  ] }
  const jobs = await prisma.automationJob.findMany({ where: due, orderBy: [{ scheduledFor: 'asc' }, { id: 'asc' }],
    take: Math.max(1, Math.min(10, Math.trunc(limit))),
    select: { id: true, leagueId: true, userId: true, metadata: true, attemptCount: true, updatedAt: true } })
  const summary = { completed: 0, review: 0, failed: 0 }
  for (const job of jobs) {
    const claimed = await prisma.automationJob.updateMany({
      where: { ...due, id: job.id, updatedAt: job.updatedAt },
      data: { status: 'running', startedAt: now, attemptCount: { increment: 1 } },
    })
    if (!claimed.count) continue
    try {
      await execute(job, now)
      summary.completed++
    } catch (e) {
      const review = e instanceof ReviewRequired || job.attemptCount >= 2
      await prisma.automationJob.updateMany({ where: { id: job.id, status: 'running', startedAt: now },
        data: { status: review ? 'review' : 'scheduled', lastError: e instanceof ReviewRequired ? e.message : 'Execution failed',
          finishedAt: review ? new Date() : null } })
      if (review) summary.review++
      else summary.failed++
    }
  }
  return summary
}
