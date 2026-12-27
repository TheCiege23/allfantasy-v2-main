/**
 * A dynasty rookie draft nobody finished does not strand the season.
 *
 * 🛑 AN OPEN DRAFT HELD KICKOFF FOREVER (audit, 2026-12-02). The week roller opens the rookie draft itself
 * (openRookieDraftsOnCalendar.ts, kickoffRookieDraftGuard.ts) and leaves it `pre_draft`; picking starts
 * by itself only when the commissioner set `autoStartDays`, which defaults to off. Any open draft holds
 * the season (`ROOKIE_DRAFT_IN_PROGRESS`), with no time limit. A commissioner who was away left the
 * league in `setup`, never scored, and nothing reported it.
 *
 * So once the sport's week 1 has arrived, an open rookie draft is finished here:
 *
 *   - not started (`pre_draft`): started through the scheduled starter's own checks, then every pick
 *     still to make is made by the engine's auto draft (a manager's queue first, then best available),
 *     and the draft completes through `completeDraftSession` like any other;
 *   - started but nobody has picked for a day, or paused that long: resumed if paused, then filled the
 *     same way. A draft people are actively picking in is left to finish on its own clocks.
 *
 * A Devy league's rookie draft opens its yearly devy draft when it ends (lib/draft-defaults/yearlyCollegeDraft.ts), so
 * that draft is finished the same way. One opened by a rookie draft finished here gets no two days of its own.
 *
 * A draft the commissioner scheduled is respected up to kickoff and never past it. A draft created in
 * the last two days gets that long first: the kickoff guard creates one AT week 1 for traded picks, and
 * its commissioner must have a chance to run it.
 *
 * The claim is a marker on the league naming the draft. The minute draft tick reads it
 * (`fillAutoDraftBoard`), so a board bigger than one run's budget finishes in minutes, not hours.
 *
 * An AUCTION rookie draft is finished too (it used to be held for the commissioner, so a league whose
 * commissioner never ran it never started its season). It is run lot by lot through the auction engine
 * itself (lib/live-draft-engine/auction/auctionAutoComplete.ts), without waiting on its clocks: the team
 * on the clock nominates (its queue first), every team bids by the Chimmy bid rule as its manager
 * identity (a neutral value manager for a team a person runs), and each lot closes to the high bid. The
 * engine's rules all apply: minimum raise, $1 kept for every other open spot, roster limits, rookies
 * only. A run is bounded by the same budget; the next hourly run continues from where the room is, and
 * its progress (lots, spots filled of total) is the hold detail the dynasty kickoff job reports.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { c2cStartupDraftSide, yearlyCollegeDraftSeason } from '@/lib/draft-defaults/startupCollegeDraft'
import { yearlyCollegeDraftName } from '@/lib/draft-defaults/yearlyCollegeDraft'

/** `League.lifecycleMetadata` key: the rookie draft the roller is finishing. Read by autoDraftFill.ts. */
export const ROOKIE_DRAFT_KICKOFF_AUTOFINISH_METADATA_KEY = 'rookieDraftAutoFinishAtKickoff'
/** `League.lifecycleMetadata` key: the season whose commissioner was warned before kickoff. */
export const ROOKIE_DRAFT_KICKOFF_WARNING_METADATA_KEY = 'rookieDraftKickoffWarning'

/** A draft younger than this is left for its commissioner even after week 1 has arrived. */
export const KICKOFF_DRAFT_GRACE_MS = 48 * 60 * 60 * 1000
/** A started draft with no pick for this long is stuck. */
export const KICKOFF_DRAFT_IDLE_MS = 24 * 60 * 60 * 1000
/** Wall clock the roller spends filling one board per run; the minute draft tick continues it. */
const FILL_BUDGET_MS = 12_000
/** An auction runs only on the roller (the draft tick does not continue it), so it gets a longer run. */
const AUCTION_BUDGET_MS = 20_000

export type KickoffDraftSession = {
  id: string
  status: string
  draftType: string
  createdAt: Date
  startedAt: Date | null
  updatedAt: Date
  lastPickAt: Date | null
  mirrored: boolean
  /** What members call it. Absent: the rookie draft. */
  name?: string
}

export type KickoffDraftDecision = { action: 'finish' } | { action: 'wait'; detail: string }

/** Pure: should the roller finish this open draft now that week 1 has arrived? */
export function decideKickoffDraftFinish(session: KickoffDraftSession, now: Date, claimed: boolean): KickoffDraftDecision {
  if (session.mirrored) return { action: 'wait', detail: 'ROOKIE_DRAFT_MIRRORED' }
  if (session.status === 'pre_draft') {
    if (claimed) return { action: 'finish' }
    const graceEnds = session.createdAt.getTime() + KICKOFF_DRAFT_GRACE_MS
    return now.getTime() >= graceEnds
      ? { action: 'finish' }
      : { action: 'wait', detail: `ROOKIE_DRAFT_GRACE_UNTIL:${new Date(graceEnds).toISOString()}` }
  }
  if (session.status === 'in_progress' || session.status === 'paused') {
    if (claimed) return { action: 'finish' }
    const lastActivity = Math.max(
      session.lastPickAt?.getTime() ?? 0,
      session.startedAt?.getTime() ?? 0,
      session.status === 'paused' ? session.updatedAt.getTime() : 0,
      session.createdAt.getTime(),
    )
    return now.getTime() - lastActivity >= KICKOFF_DRAFT_IDLE_MS
      ? { action: 'finish' }
      : { action: 'wait', detail: session.status === 'paused' ? 'ROOKIE_DRAFT_PAUSED' : 'ROOKIE_DRAFT_IN_PROGRESS' }
  }
  return { action: 'wait', detail: `ROOKIE_DRAFT_STATUS:${session.status}` }
}

export type FinishRookieDraftDeps = {
  startDraft: (leagueId: string, now: Date) => Promise<{ started: boolean; reason: string | null }>
  resumeDraft: (leagueId: string) => Promise<boolean>
  fillBoard: (leagueId: string, opts: { force: true; deadlineAt: number }) => Promise<{ picks: number; completed: boolean; stopped: string }>
  /** An auction: run it to the end through the engine, within the deadline. */
  runAuction: (leagueId: string, opts: { deadlineAt: number }) => Promise<{ completed: boolean; lots: number; filled: number; total: number; stopped: string }>
  notify: (input: Record<string, unknown>) => Promise<unknown>
  announce: (input: Record<string, unknown>) => Promise<unknown>
}

async function defaultDeps(): Promise<FinishRookieDraftDeps> {
  return {
    startDraft: async (leagueId, now) => (await import('@/lib/draft/startScheduledRedraftDrafts')).startWaitingDraftNow(leagueId, now),
    resumeDraft: async (leagueId) => (await import('@/lib/live-draft-engine/DraftSessionService')).resumeDraftSession(leagueId),
    fillBoard: async (leagueId, opts) => (await import('@/lib/live-draft-engine/autoDraftFill')).fillAutoDraftBoard(leagueId, opts),
    runAuction: async (leagueId, opts) => (await import('@/lib/live-draft-engine/auction/AuctionAutomationService')).completeAuctionDraftNow(leagueId, opts),
    notify: async (input) => (await import('@/lib/notifications/NotificationDispatcher')).dispatchNotification(input as never),
    announce: async (input) => (await import('@/lib/league-events/publisher')).publishLeagueFanoutEvent(input as never),
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** True once week 1 has arrived and this season's open draft is being finished by Auto-pick. */
export function finishingSeasonAtKickoff(lifecycleMetadata: unknown, seasonId: string): boolean {
  return record(record(lifecycleMetadata)[ROOKIE_DRAFT_KICKOFF_AUTOFINISH_METADATA_KEY]).seasonId === seasonId
}

async function writeMarker(leagueId: string, key: string, value: Record<string, unknown>): Promise<void> {
  const fresh = await prisma.league.findUnique({ where: { id: leagueId }, select: { lifecycleMetadata: true } })
  await prisma.league.update({
    where: { id: leagueId },
    data: { lifecycleMetadata: { ...record(fresh?.lifecycleMetadata), [key]: value } as Prisma.InputJsonValue },
  })
}

async function loadOpenSession(leagueId: string): Promise<KickoffDraftSession | null> {
  const s = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { id: true, status: true, draftType: true, createdAt: true, startedAt: true, updatedAt: true, sleeperDraftId: true, sessionKind: true, draftModeLabel: true, devyConfig: true, c2cConfig: true },
  })
  if (!s) return null
  const lastPick = await prisma.draftPick.findFirst({ where: { sessionId: s.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
  return {
    id: s.id,
    status: s.status,
    draftType: s.draftType,
    createdAt: s.createdAt,
    startedAt: s.startedAt ?? null,
    updatedAt: s.updatedAt,
    lastPickAt: lastPick?.createdAt ?? null,
    mirrored: Boolean(s.sleeperDraftId) || s.sessionKind === 'mock',
    ...(yearlyCollegeDraftSeason(s) !== null ? { name: yearlyCollegeDraftName(c2cStartupDraftSide(s) ? 'c2c' : 'devy') } : {}),
  }
}

export type FinishRookieDraftResult = {
  /** The draft is complete: the caller activates the season through the draft path. */
  completed: boolean
  /** Why the season is still held, for the cron's telemetry. */
  detail: string
}

/**
 * Week 1 has arrived and this season's rookie draft is still open. Finish it if the rule above says
 * so. Never throws for a refusal: every outcome that leaves the draft open is a `detail` the roller
 * reports, and the next run tries again.
 */
export async function finishOpenRookieDraftAtKickoff(
  input: { leagueId: string; season: { id: string; season: number }; now: Date },
  injected?: FinishRookieDraftDeps,
): Promise<FinishRookieDraftResult> {
  const { leagueId, season, now } = input
  const session = await loadOpenSession(leagueId)
  if (!session) return { completed: false, detail: 'ROOKIE_DRAFT_IN_PROGRESS' }
  if (session.status === 'completed') return { completed: true, detail: 'rookie_draft' }

  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { lifecycleMetadata: true, userId: true, name: true } })
  const claim = record(record(league?.lifecycleMetadata)[ROOKIE_DRAFT_KICKOFF_AUTOFINISH_METADATA_KEY])
  const claimed = claim.sessionId === session.id
  const decision = decideKickoffDraftFinish(session, now, claimed || finishingSeasonAtKickoff(league?.lifecycleMetadata, season.id))
  if (decision.action === 'wait') return { completed: false, detail: decision.detail }

  const deps = injected ?? (await defaultDeps())
  const draftName = session.name ?? 'rookie draft'
  // Finished. When it was the rookie draft of a league with a yearly devy draft, that one has just opened: finish it too.
  const finished = async (detail: string): Promise<FinishRookieDraftResult> => {
    const next = await loadOpenSession(leagueId)
    return next && next.id !== session.id && next.status !== 'completed'
      ? finishOpenRookieDraftAtKickoff(input, injected)
      : { completed: true, detail }
  }
  if (!claimed) {
    await writeMarker(leagueId, ROOKIE_DRAFT_KICKOFF_AUTOFINISH_METADATA_KEY, {
      seasonId: season.id,
      season: season.season,
      sessionId: session.id,
      fromStatus: session.status,
      claimedAt: now.toISOString(),
    })
    const name = league?.name?.trim() || 'your league'
    const auction = session.draftType === 'auction'
    const how = auction
      ? 'Each team nominates from its queue first, and every team bids up to what the player is worth to its roster and budget.'
      : 'Each team gets the players in its queue first, then the best available.'
    await deps
      .announce({
        leagueId,
        eventType: 'rookie_draft_autopicked_at_kickoff',
        title: `The ${season.season} ${draftName} is being finished by Auto-pick`,
        message:
          `Week 1 has started and the ${season.season} ${draftName} was not finished, so AllFantasy is completing it now. ` +
          `${how} The season starts as soon as the draft is done.`,
        category: 'league_announcements',
        visibility: 'all_members',
        meta: { seasonId: season.id, draftSessionId: session.id },
        dedupeKey: `rookie-draft-autopicked:${season.id}:${session.id}`,
        actionHref: `/league/${leagueId}/draft`,
        actionLabel: 'Open draft room',
      })
      .catch(() => {})
    if (league?.userId) {
      await deps
        .notify({
          userIds: [league.userId],
          category: 'commissioner_alerts',
          type: 'rookie_draft_autopicked_at_kickoff',
          title: `${name}: the ${season.season} ${draftName} is being finished by Auto-pick`,
          body: `Week 1 has started and the ${draftName} was still open, so AllFantasy is completing it and will start the season when it is done.`,
          actionHref: `/league/${leagueId}/draft`,
          actionLabel: 'Open draft room',
          leagueId,
          meta: { seasonId: season.id, season: season.season, sessionId: session.id },
          severity: 'high',
          dedupePrefix: `rookie_draft_autopicked_at_kickoff:${season.id}:${session.id}`,
        })
        .catch(() => {})
    }
  }

  if (session.status === 'pre_draft') {
    const start = await deps.startDraft(leagueId, now)
    if (!start.started) {
      // An empty reason is "nothing to start": another writer started it. Fall through and fill.
      if (start.reason) return { completed: false, detail: `ROOKIE_DRAFT_AUTOSTART_REFUSED:${start.reason}` }
    }
  } else if (session.status === 'paused') {
    if (!(await deps.resumeDraft(leagueId))) return { completed: false, detail: 'ROOKIE_DRAFT_RESUME_REFUSED' }
  }

  if (session.draftType === 'auction') {
    const run = await deps.runAuction(leagueId, { deadlineAt: Date.now() + AUCTION_BUDGET_MS })
    if (run.completed) return finished('rookie_draft_auction_autocompleted')
    return { completed: false, detail: `ROOKIE_DRAFT_AUCTION:${run.stopped}:${run.lots}:${run.filled}/${run.total}` }
  }

  const fill = await deps.fillBoard(leagueId, { force: true, deadlineAt: Date.now() + FILL_BUDGET_MS })
  if (fill.completed) return finished('rookie_draft_autopicked')
  return { completed: false, detail: `ROOKIE_DRAFT_AUTOPICK:${fill.stopped}:${fill.picks}` }
}

/**
 * Before week 1: tell the commissioner once per season that an open rookie draft will be finished by
 * Auto-pick at kickoff. A league whose draft the calendar opened was already told in that
 * announcement. Best-effort.
 */
export async function warnOpenRookieDraftBeforeKickoff(
  input: { leagueId: string; season: { id: string; season: number }; now: Date },
  injected?: Pick<FinishRookieDraftDeps, 'notify'>,
): Promise<boolean> {
  const league = await prisma.league.findUnique({ where: { id: input.leagueId }, select: { lifecycleMetadata: true, userId: true, name: true } })
  if (!league?.userId) return false
  const meta = record(league.lifecycleMetadata)
  if (record(meta[ROOKIE_DRAFT_KICKOFF_WARNING_METADATA_KEY]).seasonId === input.season.id) return false
  if (record(meta.rookieDraftAutoOpened).seasonId === input.season.id) return false
  const notify = injected?.notify ?? (await defaultDeps()).notify
  const name = league.name?.trim() || 'your league'
  const draftName = (await loadOpenSession(input.leagueId))?.name ?? 'rookie draft'
  await writeMarker(input.leagueId, ROOKIE_DRAFT_KICKOFF_WARNING_METADATA_KEY, { seasonId: input.season.id, sentAt: input.now.toISOString() })
  await notify({
    userIds: [league.userId],
    category: 'commissioner_alerts',
    type: 'rookie_draft_kickoff_warning',
    title: `${name}: finish the ${input.season.season} ${draftName} before week 1`,
    body:
      `The season cannot start while the ${draftName} is open. If it is not finished when week 1 starts, ` +
      'AllFantasy completes it with Auto-pick (each queue first, then best available) so the season starts on time.',
    actionHref: `/league/${input.leagueId}/draft`,
    actionLabel: 'Open draft room',
    leagueId: input.leagueId,
    meta: { seasonId: input.season.id, season: input.season.season },
    severity: 'medium',
    dedupePrefix: `rookie_draft_kickoff_warning:${input.season.id}`,
  })
  return true
}
