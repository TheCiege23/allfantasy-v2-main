import 'server-only'

/**
 * The sender for live chop-line alerts (rules and words in ./chopLineAlertRules.ts).
 *
 * Called by score-sync beside the chop-zone warning and the survival-odds alert, for a guillotine league whose
 * next chop week is the week being played. The board is Chop Watch (./chopWatchLoad.ts) — the live danger tiers
 * every member's Chop page draws, from the same one-minute cache — so the alert and the page cannot disagree.
 *
 * AT MOST ONCE, the same way its siblings do it: a lock held for CHOP_LINE_RECHECK_MS and never released, so two
 * worker replicas and five-minute ticks look once per window between them; each send recorded as a league event
 * BEFORE it goes out; and the dispatcher's dedupe key per team, week and direction underneath. A manager who
 * switched the category off or muted the league is left out first (./alertPreferences.ts).
 */
import { prisma } from '@/lib/prisma'
import { acquireAutomationLock } from '@/lib/automation/locks'
import type { DispatchNotificationParams } from '@/lib/notifications/NotificationDispatcher'
import { appendEvent } from './GuillotineEventLog'
import { CHOP_ZONE_WARNING_LEAD_MS, chopAlertLeagueName, chopAlertUsersByRoster, lastGameStartOfWeek } from './chopAlerts'
import { readPeriodWeeks } from './eliminationPeriods'
import { loadChopWatch } from './chopWatchLoad'
import type { ChopWatch } from './chopWatch'
import type { TeamOutlook } from './survivalOutlook'
import { usersAcceptingCategory, type LoadNotificationProfile } from './alertPreferences'
import { chopLineAlertCopy, chopLineAlertsDue, chopLinePositions, type ChopLineDirection } from './chopLineAlertRules'

export const CHOP_LINE_ALERT_EVENT = 'chop_line_alert' as const
/** The board is looked at again this often: two score-sync ticks. */
export const CHOP_LINE_RECHECK_MS = 10 * 60 * 1000

export type ChopLineAlertOutcome = 'sent' | 'no_change' | 'throttled' | 'too_late' | 'no_watch' | 'week_mismatch'

type Dispatch = (params: DispatchNotificationParams) => Promise<unknown>

export type ChopLineAlertDeps = {
  now?: () => Date
  dispatch?: Dispatch
  loadWatch?: (leagueId: string, week: number) => Promise<ChopWatch | null>
  lastGameStart?: (args: { sport: string; season: number; week: number; now: Date }) => Promise<Date | null>
  loadOutlook?: (leagueId: string, week: number, now: Date) => Promise<Record<string, TeamOutlook> | null>
  loadProfile?: LoadNotificationProfile
}

async function defaultDispatch(params: DispatchNotificationParams): Promise<unknown> {
  const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
  return dispatchNotification(params)
}

async function defaultLoadOutlook(leagueId: string, week: number, now: Date): Promise<Record<string, TeamOutlook> | null> {
  const { loadSurvivalOutlook } = await import('./survivalOutlookLoad')
  return loadSurvivalOutlook(leagueId, week, now)
}

/**
 * What each team has heard this week: this alert's own record, plus `down` for a team the last-day chop-zone
 * warning (./chopAlerts.ts) already warned — so neither alert repeats the other, and that team can still be told
 * when it climbs back out.
 */
async function toldSoFar(leagueId: string, key: string): Promise<Map<string, ChopLineDirection[]>> {
  const told = new Map<string, ChopLineDirection[]>()
  const add = (rosterId: string, d: ChopLineDirection) => {
    const had = told.get(rosterId) ?? []
    if (!had.includes(d)) told.set(rosterId, [...had, d])
  }
  const [own, warned] = await Promise.all([
    prisma.guillotineEventLog.findMany({ where: { leagueId, eventType: CHOP_LINE_ALERT_EVENT, metadata: { path: ['key'], equals: key } }, select: { metadata: true } }),
    prisma.guillotineEventLog.findMany({ where: { leagueId, eventType: 'chop_zone_warning', metadata: { path: ['key'], equals: key } }, select: { metadata: true } }),
  ])
  for (const row of own) {
    const sent = ((row.metadata ?? {}) as { sent?: Record<string, unknown> }).sent
    for (const [rosterId, d] of Object.entries(sent ?? {})) if (d === 'down' || d === 'up') add(rosterId, d)
  }
  for (const row of warned) {
    const m = (row.metadata ?? {}) as { warned?: Record<string, unknown>; rosterIds?: unknown }
    for (const rosterId of Object.keys(m.warned ?? {})) add(rosterId, 'down')
    if (Array.isArray(m.rosterIds)) for (const rosterId of m.rosterIds) if (typeof rosterId === 'string') add(rosterId, 'down')
  }
  return told
}

export async function sendChopLineAlerts(
  input: { leagueId: string; seasonId: string; sport: string; season: number; week: number; periodWeeks?: number },
  deps: ChopLineAlertDeps = {},
): Promise<{ outcome: ChopLineAlertOutcome; sent?: number }> {
  const now = deps.now?.() ?? new Date()
  // The same key the chop-zone warning uses, so the two records line up.
  const key = `${input.season}:w${input.week}`

  const lock = await acquireAutomationLock(`guillotine-chop-line-check:${input.leagueId}:${key}`, {
    ttlMs: CHOP_LINE_RECHECK_MS,
    owner: `chop-line-alert:${input.seasonId}:${now.getTime()}`,
  })
  if (!lock.ok) return { outcome: 'throttled' }

  const lastStart = await (deps.lastGameStart ?? lastGameStartOfWeek)({ sport: input.sport, season: input.season, week: input.week, now }).catch(() => null)
  // Once the last game has started the board cannot move by a lineup change; the chop alert follows.
  if (lastStart && now.getTime() >= lastStart.getTime()) return { outcome: 'too_late' }

  // Null: no chop this week, nobody has scored yet, or the board is about another week (./chopWatch.ts).
  const watch = await (deps.loadWatch ?? loadChopWatch)(input.leagueId, input.week).catch(() => null)
  if (!watch) return { outcome: 'no_watch' }
  if (watch.week !== input.week) return { outcome: 'week_mismatch' }

  // The last day's "you're in the chop zone" belongs to the warning; an unknown schedule leaves it to us.
  const allowDown = !lastStart || now.getTime() < lastStart.getTime() - CHOP_ZONE_WARNING_LEAD_MS
  // Read under the lock: a replica that looked a moment ago may have just sent.
  const due = chopLineAlertsDue(chopLinePositions(watch), await toldSoFar(input.leagueId, key), { allowDown })
  if (due.length === 0) return { outcome: 'no_change' }

  const owners = await chopAlertUsersByRoster(input.leagueId, due.map((d) => d.position.rosterId))
  const wanting = await usersAcceptingCategory([...owners.values()], 'matchup_results', input.leagueId, { loadProfile: deps.loadProfile })
  const sendable = due.filter((d) => {
    const userId = owners.get(d.position.rosterId)
    return userId != null && wanting.has(userId)
  })
  if (sendable.length === 0) return { outcome: 'no_change' }

  const outlook = sendable.some((d) => d.direction === 'down')
    ? await (deps.loadOutlook ?? defaultLoadOutlook)(input.leagueId, input.week, now).catch(() => null)
    : null
  const name = await chopAlertLeagueName(input.leagueId)
  // Recorded before sending: a second replica (or a crash mid-loop) must not send these again.
  await appendEvent(input.leagueId, CHOP_LINE_ALERT_EVENT, {
    key,
    week: input.week,
    season: input.season,
    sent: Object.fromEntries(sendable.map((d) => [d.position.rosterId, d.direction])),
  })

  const dispatch = deps.dispatch ?? defaultDispatch
  let sent = 0
  for (const { position, direction } of sendable) {
    const userId = owners.get(position.rosterId)!
    const alert = chopLineAlertCopy({
      leagueName: name,
      week: input.week,
      direction,
      position,
      playersLeft: outlook?.[position.rosterId]?.playersLeft ?? null,
      periodWeeks: input.periodWeeks,
    })
    try {
      await dispatch({
        userIds: [userId],
        category: 'matchup_results',
        type: direction === 'down' ? (position.inChopZone ? 'guillotine_chop_line_down' : 'guillotine_bottom_two') : 'guillotine_chop_line_up',
        title: alert.title,
        body: alert.body,
        severity: alert.severity,
        actionHref: `/league/${input.leagueId}?tab=guillotine`,
        actionLabel: direction === 'down' ? 'See the chop line' : 'Open league',
        leagueId: input.leagueId,
        meta: { guillotineWeek: input.week, points: position.points, pointsAboveLine: position.pointsAboveLine, leagueId: input.leagueId, pushTag: `guillotine-chop-line-${input.leagueId}` },
        // Per direction: down and back up are two alerts, not one deduped away.
        dedupePrefix: `guillotine-chop-line:${input.leagueId}:${input.season}:w${input.week}:${direction}`,
      })
      sent += 1
    } catch (error) {
      console.warn('[guillotine] chop-line alert not sent', { leagueId: input.leagueId, week: input.week, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { outcome: 'sent', sent }
}

/** score-sync's entry: the season row names the league, sport and year; the league its period length. */
export async function sendChopLineAlertsForSeason(
  input: { seasonId: string; week: number },
  deps: ChopLineAlertDeps = {},
): Promise<{ outcome: ChopLineAlertOutcome | 'season_not_found'; sent?: number }> {
  const season = await prisma.redraftSeason.findUnique({ where: { id: input.seasonId }, select: { leagueId: true, sport: true, season: true } })
  if (!season) return { outcome: 'season_not_found' }
  const league = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { settings: true } }).catch(() => null)
  return sendChopLineAlerts(
    { leagueId: season.leagueId, seasonId: input.seasonId, sport: season.sport, season: season.season, week: input.week, periodWeeks: readPeriodWeeks(league?.settings) },
    deps,
  )
}
