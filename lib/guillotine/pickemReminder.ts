import 'server-only'

/**
 * The pick'em reminder (2026-12-03): once a week, the day before the picks lock, a chopped manager who has not made
 * this week's picks — "Who's next?" and "Top scorer" (./nextChopPick.ts, ./pickem.ts) — is told. A chopped manager
 * has nothing else pulling them back into the league; a pick they forgot is a point they cannot get back.
 *
 * WHEN: the picks are for the open week (`openPickWeek`) and lock when that week — or its period's first week —
 * starts (`pickLockWeek`). "The day before" is read off the same calendar the picks use
 * (./lateStartSeats.ts `guillotineFantasyWeekAt`): the reminder is due once the calendar 24 hours from now is already
 * in the lock week while today's is not. No second schedule, so the reminder can never disagree with the lock.
 * DB only (`SportsGame` for week-numbered sports, the season calendar for daily ones) — never a provider.
 *
 * WHO: a chopped team with a manager that is missing either pick for the open week. The copy names which one.
 *
 * ONCE PER TEAM PER WEEK, the dailyStartReminder.ts pattern: a lock held for PICKEM_REMINDER_RECHECK_MS and never
 * released (two worker replicas, five-minute ticks), the send recorded as a league event (`pickem_reminder`, keyed
 * `<season>:w<week>`, naming the rosters) BEFORE it goes out, and the dispatcher's dedupe key per team and week
 * underneath. A manager who switched the category off, or muted the league, is not counted as told.
 *
 * It goes out under `matchup_results`, the category every other Guilly alert uses (./chopAlerts.ts): a Guilly week
 * has no matchup, and these picks are a chopped manager's week.
 *
 * CHEAP FOR EVERY OTHER LEAGUE: score-sync calls this only for a native Guilly league, and the first read here — the
 * league's chopped teams, an indexed lookup — stops a league that has chopped nobody yet. The calendar is read only
 * after that.
 */
import { prisma } from '@/lib/prisma'
import { acquireAutomationLock } from '@/lib/automation/locks'
import type { DispatchNotificationParams } from '@/lib/notifications/NotificationDispatcher'
import { appendEvent } from './GuillotineEventLog'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { guillotineFantasyWeekAt } from './lateStartSeats'
import { openPickWeek, pickLockWeek } from './nextChopPick'
import { loadPickersForWeek } from './nextChopPickStore'
import { readPeriodWeeks } from './eliminationPeriods'
import { usersAcceptingCategory, type LoadNotificationProfile } from './alertPreferences'

export const PICKEM_REMINDER_EVENT = 'pickem_reminder' as const
/** The reminder goes out inside the last day before the picks lock. */
export const PICKEM_REMINDER_LEAD_MS = 24 * 60 * 60 * 1000
export const PICKEM_REMINDER_RECHECK_MS = 30 * 60 * 1000

/** Pure: the picks for `lockWeek` lock inside the lead window — not yet started now, started by `now + lead`. */
export function pickemReminderDue(args: { calendarNow: number; calendarAtLead: number; lockWeek: number }): boolean {
  return args.calendarNow < args.lockWeek && args.calendarAtLead >= args.lockWeek
}

export type MissingPicks = { chop: boolean; top: boolean }

/** Pure: which picks each chopped team is missing for the week. A team missing neither is left out. */
export function missingPicks(rosterIds: readonly string[], pickers: { chop: ReadonlySet<string>; top: ReadonlySet<string> }): Map<string, MissingPicks> {
  const out = new Map<string, MissingPicks>()
  for (const id of rosterIds) {
    const missing = { chop: !pickers.chop.has(id), top: !pickers.top.has(id) }
    if (missing.chop || missing.top) out.set(id, missing)
  }
  return out
}

/** The words. Pure. */
export function pickemReminderCopy(args: { leagueName: string; week: number; lockWeek: number; missing: MissingPicks }): { title: string; body: string } {
  const what =
    args.missing.chop && args.missing.top
      ? 'who gets chopped next and who scores the most'
      : args.missing.chop
        ? 'who gets chopped next'
        : 'who scores the most'
  const span = args.lockWeek !== args.week ? `weeks ${args.lockWeek}–${args.week}` : `week ${args.week}`
  return {
    title: `Picks lock tomorrow — ${args.leagueName}`,
    body: `Your ${span} pick'em closes when week ${args.lockWeek} starts. Call ${what} — every right call is a point in the Ghost league.`,
  }
}

export type PickemReminderOutcome = 'sent' | 'no_change' | 'no_chopped' | 'closed' | 'too_early' | 'throttled' | 'no_calendar' | 'season_not_found'

type Dispatch = (params: DispatchNotificationParams) => Promise<unknown>

export type PickemReminderDeps = {
  now?: () => Date
  calendarWeek?: (sport: string, season: number, at: Date) => Promise<number | null>
  dispatch?: Dispatch
  /** Roster (engine id space) → its manager's user id. Defaults to ./chopAlerts.ts's lookup. */
  usersByRoster?: (leagueId: string, rosterIds: readonly string[]) => Promise<Map<string, string>>
  loadProfile?: LoadNotificationProfile
}

async function defaultDispatch(params: DispatchNotificationParams): Promise<unknown> {
  const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
  return dispatchNotification(params)
}

async function defaultUsersByRoster(leagueId: string, rosterIds: readonly string[]): Promise<Map<string, string>> {
  const { chopAlertUsersByRoster } = await import('./chopAlerts')
  return chopAlertUsersByRoster(leagueId, rosterIds)
}

async function remindedFor(leagueId: string, key: string): Promise<Set<string>> {
  const rows = await prisma.guillotineEventLog.findMany({
    where: { leagueId, eventType: PICKEM_REMINDER_EVENT, metadata: { path: ['key'], equals: key } },
    select: { metadata: true },
  })
  const out = new Set<string>()
  for (const row of rows) {
    const ids = ((row.metadata ?? {}) as { rosterIds?: unknown }).rosterIds
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') out.add(id)
  }
  return out
}

export async function sendPickemReminders(input: { leagueId: string; seasonId: string }, deps: PickemReminderDeps = {}): Promise<{ outcome: PickemReminderOutcome; sent?: number; week?: number }> {
  // The cheap gate first: a league that has chopped nobody has nobody to remind.
  const chopped = await prisma.guillotineRosterState.findMany({ where: { leagueId: input.leagueId, choppedAt: { not: null } }, select: { rosterId: true } })
  if (chopped.length === 0) return { outcome: 'no_chopped' }

  const [league, config] = await Promise.all([
    prisma.league.findUnique({ where: { id: input.leagueId }, select: { name: true, sport: true, season: true, settings: true } }),
    getGuillotineConfig(input.leagueId),
  ])
  if (!league || !config || typeof league.season !== 'number') return { outcome: 'no_calendar' }
  const now = deps.now?.() ?? new Date()
  const calendar = deps.calendarWeek ?? guillotineFantasyWeekAt
  const sport = String(league.sport)
  const calendarNow = await calendar(sport, league.season, now)
  if (calendarNow == null) return { outcome: 'no_calendar' }
  const periodWeeks = readPeriodWeeks(league.settings)
  const week = openPickWeek({ calendarWeek: calendarNow, eliminationStartWeek: config.eliminationStartWeek, eliminationEndWeek: config.eliminationEndWeek ?? null, periodWeeks })
  if (week == null) return { outcome: 'closed' }
  const lockWeek = pickLockWeek(week, periodWeeks)
  const calendarAtLead = await calendar(sport, league.season, new Date(now.getTime() + PICKEM_REMINDER_LEAD_MS))
  if (calendarAtLead == null) return { outcome: 'no_calendar' }
  if (!pickemReminderDue({ calendarNow, calendarAtLead, lockWeek })) return { outcome: 'too_early', week }

  const key = `${league.season}:w${week}`
  const lock = await acquireAutomationLock(`guillotine-pickem-reminder:${input.leagueId}:${key}`, {
    ttlMs: PICKEM_REMINDER_RECHECK_MS,
    owner: `pickem-reminder:${input.seasonId}:${now.getTime()}`,
  })
  if (!lock.ok) return { outcome: 'throttled', week }

  const [already, pickers] = await Promise.all([remindedFor(input.leagueId, key), loadPickersForWeek(input.leagueId, league.season, week)])
  const missing = missingPicks(chopped.map((c) => c.rosterId).filter((id) => !already.has(id)), pickers)
  if (missing.size === 0) return { outcome: 'no_change', week }

  const owners = await (deps.usersByRoster ?? defaultUsersByRoster)(input.leagueId, [...missing.keys()])
  const wanting = await usersAcceptingCategory([...owners.values()], 'matchup_results', input.leagueId, { loadProfile: deps.loadProfile })
  const due = [...missing].flatMap(([rosterId, m]) => {
    const userId = owners.get(rosterId)
    return userId && wanting.has(userId) ? [{ rosterId, userId, missing: m }] : []
  })
  if (due.length === 0) return { outcome: 'no_change', week }

  // Recorded before sending: a second replica (or a crash mid-loop) must not remind these teams again this week.
  await appendEvent(input.leagueId, PICKEM_REMINDER_EVENT, { key, week, season: league.season, lockWeek, rosterIds: due.map((d) => d.rosterId) })

  const leagueName = league.name?.trim() || 'your Guilly league'
  const dispatch = deps.dispatch ?? defaultDispatch
  let sent = 0
  for (const d of due) {
    const copy = pickemReminderCopy({ leagueName, week, lockWeek, missing: d.missing })
    try {
      await dispatch({
        userIds: [d.userId],
        category: 'matchup_results',
        type: 'guillotine_pickem_reminder',
        title: copy.title,
        body: copy.body,
        severity: 'low',
        actionHref: `/league/${input.leagueId}?tab=guillotine`,
        actionLabel: 'Make your picks',
        leagueId: input.leagueId,
        meta: { guillotineWeek: week, lockWeek, missingChop: d.missing.chop, missingTop: d.missing.top },
        // Per team and week: one manager's two chopped teams in one league are two reminders.
        dedupePrefix: `guillotine-pickem-reminder:${input.leagueId}:${league.season}:w${week}:${d.rosterId}`,
      })
      sent += 1
    } catch (error) {
      console.warn('[guillotine] pick’em reminder not sent', { leagueId: input.leagueId, week, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { outcome: 'sent', sent, week }
}

/** score-sync's entry: the season row names the league. */
export async function sendPickemRemindersForSeason(input: { seasonId: string }, deps: PickemReminderDeps = {}): Promise<{ outcome: PickemReminderOutcome; sent?: number; week?: number }> {
  const season = await prisma.redraftSeason.findUnique({ where: { id: input.seasonId }, select: { leagueId: true } })
  if (!season) return { outcome: 'season_not_found' }
  return sendPickemReminders({ leagueId: season.leagueId, seasonId: input.seasonId }, deps)
}
