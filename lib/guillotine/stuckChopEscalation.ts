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
 * Seeing the correction window again clears an un-escalated record, so a stat-feed hiccup at the end of the week
 * does not start a clock that the deliberate correction wait then runs out.
 *
 * Never throws: an alert that cannot be recorded must not stop the score sync.
 */
import { prisma } from '@/lib/prisma'
import type { DispatchNotificationParams } from '@/lib/notifications/NotificationDispatcher'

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

type DriverResult = { seasonId: string; outcome: string; week?: number; reason?: string }

/** Pure. Whether this driver result is a finished week's chop that is not happening. */
export function isStuckChopResult(result: DriverResult): boolean {
  if (result.week == null) return false
  if (result.outcome === 'refused') return true
  if (result.outcome === 'waiting') return !NORMAL_WAITS.has(String(result.reason ?? ''))
  return false
}

/** Pure. A waiting result that says the week is not overdue (yet): the deliberate correction wait, or a tiebreak. */
function clearsStuckClock(result: DriverResult): boolean {
  return result.week != null && result.outcome === 'waiting' && (result.reason === 'stat_correction_window' || result.reason === 'commissioner_tiebreak')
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

export async function trackStuckChop(
  result: DriverResult,
  deps: { now?: Date; dispatch?: Dispatch; commissioners?: (leagueId: string, ownerId: string | null) => Promise<string[]> } = {},
): Promise<StuckChopOutcome> {
  const stuck = isStuckChopResult(result)
  if (!stuck && !clearsStuckClock(result)) return 'not_stuck'
  const now = deps.now ?? new Date()
  const key = `${result.seasonId}:w${result.week}`
  try {
    const season = await prisma.redraftSeason.findUnique({ where: { id: result.seasonId }, select: { leagueId: true } })
    if (!season) return 'not_stuck'
    const leagueId = season.leagueId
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
      const fresh: StuckRecord = { key, seasonId: result.seasonId, week: result.week!, firstSeenAt: now.toISOString(), reason: result.reason ?? result.outcome }
      await prisma.guillotineEventLog.create({ data: { leagueId, eventType: CHOP_STUCK_EVENT, metadata: fresh as unknown as object } })
      return 'tracking'
    }
    if (record.escalatedAt) return 'already_escalated'
    const stuckFor = now.getTime() - Date.parse(record.firstSeenAt)
    if (!(stuckFor >= CHOP_STUCK_ESCALATE_MS)) return 'tracking'

    // Claimed BEFORE anything is sent, so a second replica on the same tick finds it escalated.
    await prisma.guillotineEventLog.update({
      where: { id: row.id },
      data: { metadata: { ...record, escalatedAt: now.toISOString(), lastReason: result.reason ?? result.outcome } as unknown as object },
    })
    const hours = Math.floor(stuckFor / 3_600_000)
    const reason = result.reason ?? result.outcome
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
