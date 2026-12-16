/**
 * The Guilly BYE DAY (owner, 2026-12-02): in a sport with games every day, the first day of the week after a
 * chop counts for no one. The chop lands that morning, managers bid on the chopped team's players all day, and
 * the claims are settled the next morning, before the next counting game. Without it a daily-sport league chopped
 * a day into the new week and awarded the players three days later, and a player who had already played that week
 * counted for nobody (the week roster is the one held at each player's first game).
 *
 * A commissioner toggle on the League rules page, ON by default for the sports with several games a week
 * (DEFAULT_BYE_DAY_SPORTS) when a league is created, and fixed for the season once a chop has happened.
 *
 * ⚠ NEVER RETROACTIVE. The setting carries `fromWeek`, the first week it can apply to: a toggle takes effect from
 * the next week that has not started, so no week already being played changes its score. A league without the key
 * (every league created before this) has no bye day until its commissioner turns it on.
 *
 * Stored as `League.settings.guillotine_bye_day = { enabled, fromWeek }`. Pure.
 */
import { readAdvanced } from './chopSchedule'
import { isPeriodEndWeek } from './eliminationPeriods'

export const BYE_DAY_KEY = 'guillotine_bye_day'

/** Sports with games most days of the week: the bye day is on by default for a new Guilly league in these. */
export const DEFAULT_BYE_DAY_SPORTS: ReadonlySet<string> = new Set(['NBA', 'NHL', 'MLB', 'NCAAB'])

/** Sports a bye day can apply to at all: the seven-day daily sports (soccer plays one game a gameweek). */
export function supportsByeDay(sport: string | null | undefined): boolean {
  return DEFAULT_BYE_DAY_SPORTS.has(String(sport ?? '').trim().toUpperCase())
}

export type ByeDaySetting = { enabled: boolean; fromWeek: number }

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** The stored setting, or null when the league never set one (no bye day). */
export function readByeDaySetting(settings: unknown): ByeDaySetting | null {
  const raw = asRecord(asRecord(settings)[BYE_DAY_KEY])
  if (typeof raw.enabled !== 'boolean') return null
  const fromWeek = typeof raw.fromWeek === 'number' && Number.isInteger(raw.fromWeek) && raw.fromWeek >= 1 ? raw.fromWeek : 1
  return { enabled: raw.enabled, fromWeek }
}

/** Whether the league has a bye day on (for this sport). */
export function byeDayEnabled(settings: unknown, sport: string | null | undefined): boolean {
  return supportsByeDay(sport) && readByeDaySetting(settings)?.enabled === true
}

/**
 * Whether week `week` opens with a bye day: the setting is on and applies to the week, and the week before it ended
 * a chop period (so there was a chop to bid on). Week 1, and a week after a period's first week, never do.
 *
 * 2026-12-16: nor does the week after one the commissioner set to "no chop" (./chopSchedule.ts, an override of 0).
 * Nobody left, so there was nothing to bid on, and the league lost a day of scoring for it. A week already decided
 * cannot be switched to or from "no chop" (./guillotineAdvancedSettings.ts), so no week being played changes.
 */
export function weekHasByeDay(args: {
  settings: unknown
  sport: string | null | undefined
  week: number
  startWeek: number
  periodWeeks: number
  endWeek?: number | null
}): boolean {
  if (!byeDayEnabled(args.settings, args.sport)) return false
  const setting = readByeDaySetting(args.settings)!
  if (!Number.isInteger(args.week) || args.week < Math.max(2, setting.fromWeek)) return false
  const prev = args.week - 1
  if (prev < args.startWeek) return false
  if (args.endWeek != null && prev > args.endWeek) return false
  if (readAdvanced(args.settings).overrides[prev] === 0) return false
  return isPeriodEndWeek(prev, args.startWeek, args.periodWeeks)
}

/** The bye day's date key ('YYYY-MM-DD', the week window's first Eastern day), from the week's window. */
export function byeDayKeyOf(window: { start: Date } | null | undefined): string | null {
  return window ? window.start.toISOString().slice(0, 10) : null
}

/**
 * When the chopped team's players are awarded: 12:00 UTC on the day after the bye day — 7 AM Eastern in winter,
 * 8 AM in summer, before any game that day. Every bid made since the chop is held until then.
 *
 * 2026-12-16: the hold used to lift at the end of the bye day in UTC, twelve hours earlier. A league whose daily run
 * had nothing pending that morning was still "due", so its bids settled on the first tick of the evening while the
 * Chop page said they were open until the next morning.
 */
export function byeDayAwardAt(byeDayKey: string): Date {
  const d = new Date(`${byeDayKey}T12:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d
}

/**
 * The award time to show a manager. The bids are held until `byeDayAwardAt`, and the league's next run settles them:
 * that instant, or later the same day when the commissioner's own run time is later (`nextRunAt`).
 */
export function byeDayAwardShownAt(byeDayKey: string, nextRunAt: Date | null | undefined): Date {
  const award = byeDayAwardAt(byeDayKey)
  return nextRunAt && nextRunAt.getTime() > award.getTime() ? nextRunAt : award
}

/** The chop lands on the bye day: the stat-correction wait is capped so it does (the week seals ~12h after its last start). */
export const BYE_DAY_MAX_CORRECTION_HOURS = 12

/**
 * One player's week with the bye day taken out: his weekly line minus that day's line, key by key (the weekly line
 * is the sum of his daily lines, and every stat here is a count). Never below zero.
 */
export function subtractDayLine(week: Record<string, number>, day: Record<string, number> | null | undefined): Record<string, number> {
  if (!day) return week
  const out: Record<string, number> = { ...week }
  for (const [k, v] of Object.entries(day)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    const base = typeof out[k] === 'number' && Number.isFinite(out[k]) ? out[k]! : 0
    out[k] = Math.max(0, Math.round((base - v) * 1e6) / 1e6)
  }
  return out
}

/**
 * The week's kickoffs without the bye day's games: a player's first game lock of the week is his first COUNTING
 * game, so a player claimed after the bye day counts for the team that claimed him. Needs the per-day map (daily
 * sports always carry it); without it the kickoffs are returned as they are.
 */
export function kickoffsWithoutDay<T extends { byTeam: Map<string, Date>; firstKickoff: Date | null; byTeamDay?: Map<string, Map<string, Date>> }>(
  kickoffs: T,
  dayKey: string,
): T {
  if (!kickoffs.byTeamDay) return kickoffs
  const byTeam = new Map<string, Date>()
  const byTeamDay = new Map<string, Map<string, Date>>()
  let first: Date | null = null
  for (const [team, days] of kickoffs.byTeamDay) {
    const kept = new Map([...days].filter(([day]) => day !== dayKey))
    byTeamDay.set(team, kept)
    let earliest: Date | null = null
    for (const at of kept.values()) if (!earliest || at < earliest) earliest = at
    if (earliest) {
      byTeam.set(team, earliest)
      if (!first || earliest < first) first = earliest
    }
  }
  return { ...kickoffs, byTeam, byTeamDay, firstKickoff: first }
}

/**
 * The setting a toggle writes: `fromWeek` is the first week not yet started (`nextUnstartedWeek`), so turning it on
 * or off never changes a week already being played.
 */
export function byeDaySettingFor(enabled: boolean, nextUnstartedWeek: number): ByeDaySetting {
  return { enabled, fromWeek: Math.max(1, Math.trunc(nextUnstartedWeek)) }
}
