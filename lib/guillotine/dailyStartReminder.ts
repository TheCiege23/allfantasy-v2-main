import 'server-only'

/**
 * Daily-sport start reminder (2026-12-02): in a daily-lineup league (NBA / NHL / MLB / NCAAB,
 * `isDailyLineupScoringEnabled`), once a day before that day's first game, tell a manager whose lineup has
 * starters with NO game today while bench players DO play today — "3 starters are off tonight and 2 bench
 * players play — set your lineup".
 *
 * Built for Guilly, where one idle night can be the chop, and run by score-sync only for a native Guilly league,
 * and only for teams still alive. Nothing in it is Guilly-specific beyond who it is called for.
 *
 * THE SCHEDULE IS THE LINEUP SCREEN'S OWN: `buildWeekKickoffMap(...).byTeamDay` (lib/redraft/lineupLock.ts),
 * looked up under the same team keys the daily lock uses. DB only — `SportsGame` — never a provider.
 *
 * ⚠ AN UNREAD SCHEDULE IS NOT A NIGHT OFF. A starter is "off tonight" only when his team is on this week's
 * schedule and has no game today. A team the schedule does not know (an unresolved name, a feed gap) is not
 * counted, so a reminder is never sent on the strength of a missing row. A bench player counts only while his
 * game has not started: once it has, the daily lock will not let him in.
 *
 * TODAY'S SLOT is the daily lineup's (`dailySlotFor`), falling back to the roster's current slot — exactly how a
 * daily week is scored.
 *
 * ONCE PER TEAM PER DAY: a lock held for DAILY_REMINDER_RECHECK_MS and never released (two replicas, five-minute
 * ticks), the send recorded as a league event BEFORE it goes out, and the dispatcher's dedupe key per team and
 * day underneath. A manager who switched lineup reminders off, or muted the league, is not even computed for.
 */
import { prisma } from '@/lib/prisma'
import type { PrismaClient } from '@prisma/client'
import { acquireAutomationLock } from '@/lib/automation/locks'
import type { DispatchNotificationParams } from '@/lib/notifications/NotificationDispatcher'
import { resolveRecipients } from '@/lib/notifications/resolveAppUserIds'
import { buildWeekKickoffMap, easternDayKey, lockTeamLookupKeys } from '@/lib/redraft/lineupLock'
import { dailySlotFor, isDailyLineupScoringEnabled, loadDailyLineups } from '@/lib/redraft/dailyLineups'
import { isNflRedraftScoringStarterSlot } from '@/lib/scoring-runtime/canonicalNflRedraftScoringRuntime'
import { seasonSportToLeagueSport } from '@/lib/season-week/standardSeasonScope'
import { appendEvent } from './GuillotineEventLog'
import { usersAcceptingCategory, type LoadNotificationProfile } from './alertPreferences'

export const DAILY_START_REMINDER_EVENT = 'daily_start_reminder' as const
/** The reminder goes out inside this window before the day's first game. */
export const DAILY_REMINDER_LEAD_MS = 3 * 60 * 60 * 1000
export const DAILY_REMINDER_RECHECK_MS = 30 * 60 * 1000

const BENCH_SLOTS = new Set(['bn', 'bench'])
const DAY_MS = 24 * 60 * 60 * 1000

export type ReminderPlayer = { playerId: string; name: string; team: string | null; slot: string }

export type IdleLineup = { idleStarters: ReminderPlayer[]; benchPlaying: ReminderPlayer[] }

/**
 * Pure: the starters with no game today and the bench players whose game today has not started, from the week's
 * `byTeamDay` (team key → Eastern day → first start that day).
 */
export function idleLineupToday(args: {
  sport: string
  players: readonly ReminderPlayer[]
  byTeamDay: ReadonlyMap<string, ReadonlyMap<string, Date>>
  today: string
  now: Date
}): IdleLineup {
  const scheduleFor = (team: string | null) => {
    for (const key of lockTeamLookupKeys(args.sport, team)) {
      const days = args.byTeamDay.get(key)
      if (days) return days
    }
    return null
  }
  const idleStarters: ReminderPlayer[] = []
  const benchPlaying: ReminderPlayer[] = []
  for (const p of args.players) {
    const days = scheduleFor(p.team)
    // Not on this week's schedule at all: unknown, never "off tonight".
    if (!days) continue
    const start = days.get(args.today) ?? null
    const slot = p.slot.trim().toLowerCase()
    if (isNflRedraftScoringStarterSlot(slot)) {
      if (!start) idleStarters.push(p)
    } else if (BENCH_SLOTS.has(slot) && start && start.getTime() > args.now.getTime()) {
      benchPlaying.push(p)
    }
  }
  return { idleStarters, benchPlaying }
}

/** The words. Pure. */
export function dailyStartReminderCopy(args: { leagueName: string; idle: IdleLineup; sport: string }): { title: string; body: string; severity: 'medium' } {
  const s = args.idle.idleStarters.length
  const b = args.idle.benchPlaying.length
  const tonight = String(args.sport).toUpperCase() === 'MLB' ? 'today' : 'tonight'
  const names = args.idle.idleStarters.slice(0, 3).map((p) => p.name).join(', ')
  const more = s > 3 ? ` and ${s - 3} more` : ''
  return {
    title: `Set your lineup — ${args.leagueName}`,
    body: `${s} ${s === 1 ? 'starter is' : 'starters are'} off ${tonight} and ${b} bench ${b === 1 ? 'player plays' : 'players play'} — set your lineup. (${names}${more})`,
    severity: 'medium',
  }
}

export type DailyReminderOutcome =
  | 'sent'
  | 'no_change'
  | 'not_daily'
  | 'no_games_today'
  | 'too_early'
  | 'too_late'
  | 'throttled'
  | 'season_not_found'

type Dispatch = (params: DispatchNotificationParams) => Promise<unknown>

export type ReminderTeam = { rosterId: string; userId: string | null; players: ReminderPlayer[] }

export type DailyReminderDeps = {
  now?: () => Date
  dispatch?: Dispatch
  loadByTeamDay?: (args: { sport: string; season: number; week: number }) => Promise<ReadonlyMap<string, ReadonlyMap<string, Date>> | null>
  /** The season's teams still alive, with today's slots. */
  loadTeams?: (args: { seasonId: string; today: Date }) => Promise<ReminderTeam[]>
  loadProfile?: LoadNotificationProfile
}

async function defaultDispatch(params: DispatchNotificationParams): Promise<unknown> {
  const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
  return dispatchNotification(params)
}

async function defaultLoadByTeamDay(args: { sport: string; season: number; week: number }) {
  const kickoffs = await buildWeekKickoffMap(prisma as unknown as PrismaClient, args)
  return kickoffs.byTeamDay ?? null
}

/** The alive teams of a season, each player in TODAY's slot (the daily lineup's, else the roster's). */
export async function loadAliveTeamsForToday(args: { seasonId: string; today: Date }): Promise<ReminderTeam[]> {
  const rosters = await prisma.redraftRoster.findMany({
    where: { seasonId: args.seasonId, isEliminated: false },
    select: { id: true, ownerId: true, managerUserId: true },
  })
  if (rosters.length === 0) return []
  const ids = rosters.map((r) => r.id)
  const [players, daily] = await Promise.all([
    prisma.redraftRosterPlayer.findMany({
      where: { rosterId: { in: ids }, droppedAt: null },
      select: { rosterId: true, playerId: true, playerName: true, team: true, slotType: true },
    }),
    // Rows before today carry forward (`dailySlotFor`); the window's end is what bounds the read.
    loadDailyLineups(prisma, { redraftRosterIds: ids, window: { start: args.today, end: new Date(args.today.getTime() + DAY_MS) } }),
  ])
  const out: ReminderTeam[] = []
  for (const r of rosters) {
    // A manager's second team names its user on `managerUserId`; `roster:` owner keys are not users.
    const raw = r.managerUserId ?? (r.ownerId.startsWith('roster:') ? null : r.ownerId)
    const userId = raw ? (await resolveRecipients([raw])).userIds[0] ?? null : null
    out.push({
      rosterId: r.id,
      userId,
      players: players
        .filter((p) => p.rosterId === r.id)
        .map((p) => ({ playerId: p.playerId, name: p.playerName, team: p.team, slot: dailySlotFor(daily, r.id, p.playerId, args.today) ?? p.slotType })),
    })
  }
  return out
}

async function remindedToday(leagueId: string, day: string): Promise<Set<string>> {
  const rows = await prisma.guillotineEventLog.findMany({
    where: { leagueId, eventType: DAILY_START_REMINDER_EVENT, metadata: { path: ['key'], equals: day } },
    select: { metadata: true },
  })
  const out = new Set<string>()
  for (const row of rows) {
    const ids = ((row.metadata ?? {}) as { rosterIds?: unknown }).rosterIds
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') out.add(id)
  }
  return out
}

export async function sendDailyStartReminders(
  input: { leagueId: string; seasonId: string; leagueName: string; settings: unknown; sport: string; season: number; week: number },
  deps: DailyReminderDeps = {},
): Promise<{ outcome: DailyReminderOutcome; sent?: number }> {
  if (!isDailyLineupScoringEnabled(input.settings, input.sport)) return { outcome: 'not_daily' }
  const now = deps.now?.() ?? new Date()
  const today = easternDayKey(now)
  if (!today) return { outcome: 'no_games_today' }

  const byTeamDay = await (deps.loadByTeamDay ?? defaultLoadByTeamDay)({ sport: input.sport, season: input.season, week: input.week }).catch(() => null)
  const firstStarts = [...(byTeamDay?.values() ?? [])].flatMap((days) => {
    const d = days.get(today)
    return d ? [d.getTime()] : []
  })
  if (!byTeamDay || firstStarts.length === 0) return { outcome: 'no_games_today' }
  const firstGame = Math.min(...firstStarts)
  if (now.getTime() >= firstGame) return { outcome: 'too_late' }
  if (now.getTime() < firstGame - DAILY_REMINDER_LEAD_MS) return { outcome: 'too_early' }

  const lock = await acquireAutomationLock(`guillotine-daily-start-reminder:${input.leagueId}:${today}`, {
    ttlMs: DAILY_REMINDER_RECHECK_MS,
    owner: `daily-start-reminder:${input.seasonId}:${now.getTime()}`,
  })
  if (!lock.ok) return { outcome: 'throttled' }

  const already = await remindedToday(input.leagueId, today)
  const teams = (await (deps.loadTeams ?? loadAliveTeamsForToday)({ seasonId: input.seasonId, today: new Date(`${today}T00:00:00.000Z`) }))
    .filter((t) => t.userId && !already.has(t.rosterId))
  // Preferences first: a manager who turned these off is not even computed for.
  const wanting = await usersAcceptingCategory(teams.map((t) => t.userId!), 'lineup_reminders', input.leagueId, { loadProfile: deps.loadProfile })
  const due = teams.flatMap((t) => {
    if (!wanting.has(t.userId!)) return []
    const idle = idleLineupToday({ sport: input.sport, players: t.players, byTeamDay, today, now })
    return idle.idleStarters.length > 0 && idle.benchPlaying.length > 0 ? [{ team: t, idle }] : []
  })
  if (due.length === 0) return { outcome: 'no_change' }

  // Recorded before sending: a second replica (or a crash mid-loop) must not remind these teams again today.
  await appendEvent(input.leagueId, DAILY_START_REMINDER_EVENT, { key: today, week: input.week, season: input.season, rosterIds: due.map((d) => d.team.rosterId) })

  const dispatch = deps.dispatch ?? defaultDispatch
  let sent = 0
  for (const { team, idle } of due) {
    const copy = dailyStartReminderCopy({ leagueName: input.leagueName, idle, sport: input.sport })
    try {
      await dispatch({
        userIds: [team.userId!],
        category: 'lineup_reminders',
        type: 'daily_start_reminder',
        title: copy.title,
        body: copy.body,
        severity: copy.severity,
        actionHref: `/league/${input.leagueId}?tab=team`,
        actionLabel: 'Set lineup',
        leagueId: input.leagueId,
        meta: {
          day: today,
          idleStarterIds: idle.idleStarters.map((p) => p.playerId),
          benchPlayingIds: idle.benchPlaying.map((p) => p.playerId),
          leagueId: input.leagueId,
          pushTag: `daily-start-reminder-${input.leagueId}`,
        },
        // Per team and day: one manager's two teams in one league are two reminders.
        dedupePrefix: `daily-start-reminder:${input.leagueId}:${today}:${team.rosterId}`,
      })
      sent += 1
    } catch (error) {
      console.warn('[guillotine] daily start reminder not sent', { leagueId: input.leagueId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { outcome: 'sent', sent }
}

/** score-sync's entry: the season row names the league, sport and year; the league its settings and name. */
export async function sendDailyStartRemindersForSeason(
  input: { seasonId: string; week: number },
  deps: DailyReminderDeps = {},
): Promise<{ outcome: DailyReminderOutcome; sent?: number }> {
  const season = await prisma.redraftSeason.findUnique({ where: { id: input.seasonId }, select: { leagueId: true, sport: true, season: true } })
  if (!season) return { outcome: 'season_not_found' }
  const league = await prisma.league.findUnique({ where: { id: season.leagueId }, select: { name: true, settings: true } })
  return sendDailyStartReminders(
    {
      leagueId: season.leagueId,
      seasonId: input.seasonId,
      leagueName: league?.name?.trim() || 'your league',
      settings: league?.settings,
      // NCAABB → NCAAB: the lock and the daily gate read the league's sport.
      sport: seasonSportToLeagueSport(season.sport) || season.sport,
      season: season.season,
      week: input.week,
    },
    deps,
  )
}
