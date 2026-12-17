/**
 * 🛑 A STUCK CHOP TOLD NOBODY. The weekly driver (./nativeGuillotineWeek.ts) returns `refused` or `waiting` with a
 * reason, score-sync counts it, and the next tick tries again — forever, if the cause does not go away on its own
 * (`roster_mapping_incomplete`, a box score the feed never sends, a re-seal that keeps coming back short). Waivers
 * stop waiting for it after a week (./chopBeforeWaivers.ts) and the league simply plays on with nobody chopped.
 *
 * So: the first time a finished week's chop is seen stuck, the time is recorded; once it has been stuck for
 * CHOP_STUCK_ESCALATE_MS the league's commissioners get ONE alert for that week (`commissioner_alerts`, the same
 * channel as the tiebreak ask in ./commissionerTiebreakStore.ts) and a loud log line goes to ops. The record is a
 * league event per season and week, so a retry, a restart or a second worker replica never alerts twice.
 *
 * What is NOT stuck: the week still being played, the stat-correction window (the chop is waiting on purpose), the
 * commissioner's own tiebreak decision (they were already asked), and a lock held by another run (5-minute TTL).
 * Seeing any of those waits that follow the week's last game clears an un-escalated record, so a stat-feed hiccup at
 * the end of the week does not start a clock that the deliberate wait then runs out.
 *
 * Two that looked normal or said nothing: the season's LAST week, where a game the feed never closes leaves the
 * driver answering "still being played" for good (`lastWeekOverdue`), and a run that throws (`trackThrownChop`).
 *
 * Never throws: an alert that cannot be recorded must not stop the score sync.
 */
import { prisma } from '@/lib/prisma'
import type { DispatchNotificationParams } from '@/lib/notifications/NotificationDispatcher'
import { DATE_WINDOWED_SPORTS } from '@/lib/redraft/weekGames'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { seasonSportToLeagueSport } from '@/lib/season-week/standardSeasonScope'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'

/** A chop stuck this long past the first time it was seen stuck is escalated. */
export const CHOP_STUCK_ESCALATE_MS = 12 * 60 * 60 * 1000

export const CHOP_STUCK_EVENT = 'chop_stuck' as const

/**
 * `waiting` reasons that are the driver doing its job, not a stuck chop.
 *
 * 🛑 `week_window_open` AND `within_grace_period` WERE COUNTED AS STUCK. Both are the week finalizer saying the week
 * is not over yet (its last calendar day is still running; its last game started under 12 hours ago). Both end by
 * the clock, on their own. Counting them started the 12-hour timer while the week was still being played, so a
 * commissioner was told the chop was "stuck" on a week that was simply finishing. `games_not_final` is left out
 * on purpose: a game the feed never closes does not end on its own.
 */
const NORMAL_WAITS: ReadonlySet<string> = new Set([
  'week_in_progress',
  'week_window_open',
  'within_grace_period',
  'stat_correction_window',
  'commissioner_tiebreak',
])

type DriverResult = { seasonId: string; outcome: string; week?: number; reason?: string; seasonLastWeek?: boolean }

/** Pure. Whether this driver result is a finished week's chop that is not happening. */
export function isStuckChopResult(result: DriverResult): boolean {
  if (result.week == null) return false
  if (result.outcome === 'refused') return true
  if (result.outcome === 'waiting') return !NORMAL_WAITS.has(String(result.reason ?? ''))
  return false
}

/**
 * The waits that say a chop is not overdue yet, so a clock started before them was started early. `week_in_progress`
 * is left out: it is every ordinary tick of the season, and reading the record on each would cost two queries apiece.
 */
const CLEARS_CLOCK: ReadonlySet<string> = new Set(['week_window_open', 'within_grace_period', 'stat_correction_window', 'commissioner_tiebreak'])

/** Pure. A waiting result that says the week is not overdue (yet). */
function clearsStuckClock(result: DriverResult): boolean {
  return result.week != null && result.outcome === 'waiting' && CLEARS_CLOCK.has(String(result.reason ?? ''))
}

/** Pure. "Still being played", in a week that no later week may ever overtake. */
function isOpenLastWeek(result: DriverResult): boolean {
  return result.week != null && result.outcome === 'waiting' && result.reason === 'week_in_progress' && result.seasonLastWeek === true
}

/**
 * The season's last week, with its last game long since started (the finalizer's own grace) and, in a daily sport,
 * its last calendar day over. Any other week stops being "in progress" when the next one starts; after this one nothing
 * may start, so only the schedule can say it is over. A game moved to a later date moves this with it.
 */
async function lastWeekOverdue(season: { sport: string; season: number }, week: number, now: Date): Promise<boolean> {
  const sport = seasonSportToLeagueSport(season.sport) || 'NFL'
  let dateWindow: { start: Date; end: Date } | null = null
  if (DATE_WINDOWED_SPORTS.includes(sport)) {
    dateWindow = resolveDailySportWeekWindow(sport, season.season, week)
    const today = easternCalendarDay(now)
    if (!dateWindow || !today || today < dateWindow.end) return false
  }
  const { readWeekSlate, WEEK_FINALIZE_GRACE_MS } = await import('@/lib/redraft/weekFinalizer')
  const slate = await readWeekSlate(prisma as never, { sport, season: season.season, week, seasonType: 'regular', now, dateWindow })
  const lastStart = slate.lastStartTime ? Date.parse(slate.lastStartTime) : Number.NaN
  return Number.isFinite(lastStart) && now.getTime() >= lastStart + WEEK_FINALIZE_GRACE_MS
}

type StuckRecord = { key: string; seasonId: string; week: number; firstSeenAt: string; reason: string | null; escalatedAt?: string }

function readRecord(metadata: unknown): StuckRecord | null {
  const m = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : null
  if (!m || typeof m.key !== 'string' || typeof m.firstSeenAt !== 'string') return null
  return m as unknown as StuckRecord
}

type Dispatch = (params: DispatchNotificationParams) => Promise<unknown>

async function defaultDispatch(params: DispatchNotificationParams): Promise<unknown> {
  const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
  return dispatchNotification(params)
}

export type StuckChopOutcome = 'not_stuck' | 'cleared' | 'tracking' | 'escalated' | 'already_escalated' | 'error'

type TrackDeps = { now?: Date; dispatch?: Dispatch; commissioners?: (leagueId: string, ownerId: string | null) => Promise<string[]> }

/**
 * 🛑 A RUN THAT THREW WAS COUNTED AND NEVER TRACKED: it has no result, so a driver failing on every tick alerted
 * nobody. The week it owes is the one waivers are held for (./chopBeforeWaivers.ts, the driver's own week rule). A
 * throw with no finished week owed a chop (the next week is being played, not a Guilly league, season over) starts no
 * clock. Never throws.
 */
export async function trackThrownChop(seasonId: string, deps: TrackDeps = {}): Promise<StuckChopOutcome> {
  try {
    const season = await prisma.redraftSeason.findUnique({ where: { id: seasonId }, select: { leagueId: true } })
    if (!season) return 'not_stuck'
    const { guillotineChopPendingForWaivers } = await import('./chopBeforeWaivers')
    const owed = await guillotineChopPendingForWaivers(season.leagueId)
    if (!owed.hold) return 'not_stuck'
    return await trackStuckChop({ seasonId, outcome: 'refused', week: owed.week, reason: 'driver_error' }, deps)
  } catch (error) {
    console.warn('[guillotine] a failed chop run could not be tracked; the next run tries again', JSON.stringify({ seasonId, error: error instanceof Error ? error.message : String(error) }))
    return 'error'
  }
}

export async function trackStuckChop(result: DriverResult, deps: TrackDeps = {}): Promise<StuckChopOutcome> {
  const openLastWeek = isOpenLastWeek(result)
  if (!openLastWeek && !isStuckChopResult(result) && !clearsStuckClock(result)) return 'not_stuck'
  const now = deps.now ?? new Date()
  const key = `${result.seasonId}:w${result.week}`
  try {
    const season = await prisma.redraftSeason.findUnique({ where: { id: result.seasonId }, select: { leagueId: true, sport: true, season: true } })
    if (!season) return 'not_stuck'
    const leagueId = season.leagueId
    const overdue = openLastWeek && (await lastWeekOverdue(season, result.week!, now))
    const stuck = overdue || isStuckChopResult(result)
    const reason = overdue ? 'last_week_never_closed' : result.reason ?? result.outcome
    const row = await prisma.guillotineEventLog.findFirst({
      where: { leagueId, eventType: CHOP_STUCK_EVENT, metadata: { path: ['key'], equals: key } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, metadata: true },
    })
    const record = row ? readRecord(row.metadata) : null

    if (!stuck) {
      if (row && !record?.escalatedAt) {
        await prisma.guillotineEventLog.deleteMany({ where: { leagueId, eventType: CHOP_STUCK_EVENT, metadata: { path: ['key'], equals: key } } })
        return 'cleared'
      }
      return 'not_stuck'
    }

    if (!row || !record) {
      const fresh: StuckRecord = { key, seasonId: result.seasonId, week: result.week!, firstSeenAt: now.toISOString(), reason }
      await prisma.guillotineEventLog.create({ data: { leagueId, eventType: CHOP_STUCK_EVENT, metadata: fresh as unknown as object } })
      return 'tracking'
    }
    if (record.escalatedAt) return 'already_escalated'
    const stuckFor = now.getTime() - Date.parse(record.firstSeenAt)
    if (!(stuckFor >= CHOP_STUCK_ESCALATE_MS)) return 'tracking'

    // Claimed BEFORE anything is sent, so a second replica on the same tick finds it escalated.
    await prisma.guillotineEventLog.update({
      where: { id: row.id },
      data: { metadata: { ...record, escalatedAt: now.toISOString(), lastReason: reason } as unknown as object },
    })
    const hours = Math.floor(stuckFor / 3_600_000)
    console.error('[guillotine] chop stuck — commissioner alerted', JSON.stringify({ leagueId, seasonId: result.seasonId, week: result.week, reason, stuckForHours: hours }))

    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, userId: true } })
    const commissioners = deps.commissioners ?? (async (id: string, ownerId: string | null) => {
      const { commissionerUserIds } = await import('./commissionerTiebreakStore')
      return commissionerUserIds(id, ownerId)
    })
    const userIds = await commissioners(leagueId, league?.userId ?? null)
    if (userIds.length) {
      const leagueName = league?.name?.trim() || 'your Guilly league'
      await (deps.dispatch ?? defaultDispatch)({
        userIds,
        category: 'commissioner_alerts',
        type: 'guillotine_chop_stuck',
        title: `Week ${result.week}'s chop is stuck in ${leagueName}`,
        body: `The week is over, but its chop has not run for ${hours} hours (${reason}). Nobody has been chopped yet. Our team has been alerted; you can also run or review the chop from the league's Guilly tools.`,
        actionHref: `/league/${leagueId}`,
        actionLabel: 'Open league',
        leagueId,
        meta: { week: result.week, seasonId: result.seasonId, reason, stuckForHours: hours },
        severity: 'high',
        dedupePrefix: `guillotine-chop-stuck:${key}`,
      })
    }
    return 'escalated'
  } catch (error) {
    console.warn('[guillotine] stuck-chop tracking failed; the next run tries again', JSON.stringify({ seasonId: result.seasonId, week: result.week ?? null, error: error instanceof Error ? error.message : String(error) }))
    return 'error'
  }
}
