/**
 * When a dynasty league's rookie draft opens.
 *
 * The sport's calendar lives in ONE place, `dynastySportConfig.ts` (`offseason.rookieDraftMonth`,
 * `rookieDraftWindowEndMonth`, `rookieDraftYearOffset`), and both of its readers go through it:
 * pick valuation's pre-draft bump (`lib/fantasycalc.ts`) and the scheduled auto-open
 * (`openRookieDraftsOnCalendar.ts`). Before this, the month was read by valuation only and nothing
 * opened a rookie draft at all — a commissioner had to click "Create next draft".
 *
 * Defaults, from the real-world drafts (`proDraftMonth`) each rookie class comes out of:
 *
 *   NFL  draft late April        → rookie draft window May
 *   NBA  draft late June         → July
 *   NHL  Entry Draft late June   → July
 *   MLB  draft mid-July (mid-season) → the offseason after the World Series, November–January,
 *        in the calendar year BEFORE the season it seeds (Nov 2026 seeds 2027)
 *
 * Seasons are keyed by the year they BEGIN (`leagueCreationSeason.ts`), so for every sport but MLB
 * the window falls in the seeded season's own year.
 *
 * A commissioner may turn auto-open on or off and set a custom open date; both live in
 * `League.settings[ROOKIE_DRAFT_CALENDAR_SETTINGS_KEY]` — no schema change. Unset, auto-open is ON for every
 * league (owner's decision, 2026-12-02; until then free leagues were off), except an offseason that was already
 * under way when its default shipped ({@link resolveRookieDraftAutoOpen}).
 */
import { DYNASTY_SPORT_CONFIGS, type DynastySportConfig } from './dynastySportConfig'

export const ROOKIE_DRAFT_CALENDAR_SETTINGS_KEY = 'dynasty_rookie_draft_calendar'

/**
 * The value for an offseason that predates its league's default (below). Every league whose offseason began
 * later opens its rookie draft automatically unless the commissioner switched it off.
 */
export const ROOKIE_DRAFT_AUTO_OPEN_DEFAULT = false

/**
 * 🛑 FREE LEAGUES OPEN THEIR ROOKIE DRAFT AUTOMATICALLY TOO (owner's decision, 2026-12-02). They were off, so a free
 * league whose commissioner never pressed "Create next draft" reached kickoff with no rookie draft: the season
 * started without one, and every future pick traded for that year was lost — no draft ever consumed it (dynasty
 * walkthrough, 2026-12-01). Only for an offseason that began on or after this instant, for the reason the plan
 * default below gives: an offseason already under way is not moved to `pre_draft` under its commissioner.
 */
export const ROOKIE_DRAFT_FREE_DEFAULT_FROM = new Date('2026-12-03T00:00:00Z')

/**
 * Leagues whose commissioner holds AF Commissioner open their rookie draft automatically unless the
 * commissioner switched it off (spec §1.1, owner decision 2026-10-27).
 *
 * ⚠ ONLY FOR AN OFFSEASON THAT BEGAN ON OR AFTER THIS INSTANT. An offseason already under way when
 * this shipped (an MLB league crowned this October, say) would otherwise get a rookie draft created
 * under it, and its league moved to `pre_draft`, on the first roller tick. Those leagues keep auto-open
 * off and their commissioner is told once, with the switch to turn it on.
 */
export const ROOKIE_DRAFT_PLAN_DEFAULT_FROM = new Date('2026-10-28T00:00:00Z')

export type RookieDraftAutoOpenDecision = {
  autoOpen: boolean
  source:
    /** The commissioner set the switch; their choice stands. */
    | 'commissioner'
    /** AF Commissioner, offseason began after the plan default shipped. */
    | 'plan_default'
    /** AF Commissioner, but this offseason was already under way: off, and the commissioner is told. */
    | 'plan_default_predates'
    /** No AF Commissioner: on, unless this offseason began before free leagues defaulted on. */
    | 'free_default'
}

/**
 * Whether THIS offseason's rookie draft opens automatically. Pure: the caller supplies whether the
 * commissioner holds AF Commissioner and when the offseason began (next season's shell was created).
 */
export function resolveRookieDraftAutoOpen(input: {
  settings: unknown
  commissionerPlan: boolean
  offseasonStartedAt: Date
}): RookieDraftAutoOpenDecision {
  const explicit = readExplicitAutoOpen(input.settings)
  if (explicit !== null) return { autoOpen: explicit, source: 'commissioner' }
  if (!input.commissionerPlan) {
    const predates = input.offseasonStartedAt.getTime() < ROOKIE_DRAFT_FREE_DEFAULT_FROM.getTime()
    return { autoOpen: predates ? ROOKIE_DRAFT_AUTO_OPEN_DEFAULT : true, source: 'free_default' }
  }
  if (input.offseasonStartedAt.getTime() < ROOKIE_DRAFT_PLAN_DEFAULT_FROM.getTime()) {
    return { autoOpen: false, source: 'plan_default_predates' }
  }
  return { autoOpen: true, source: 'plan_default' }
}

/** The hour (UTC) a window opens on its day: 12:00 UTC is the morning in every US time zone. */
const OPEN_HOUR_UTC = 12

export type RookieDraftCalendarSettings = {
  autoOpen: boolean
  /** `YYYY-MM-DD`, or null for the sport default. */
  customOpenDate: string | null
  /** Days after an automatic open that the draft starts by itself, or null: the commissioner presses Start. */
  autoStartDays: RookieDraftAutoStartDays | null
}

/** "Start it N days after it opens" (phase 6, 2026-10-29): the choices a commissioner is offered. */
export const ROOKIE_DRAFT_AUTO_START_DAYS = [3, 7, 14] as const
export type RookieDraftAutoStartDays = (typeof ROOKIE_DRAFT_AUTO_START_DAYS)[number]

export function normalizeAutoStartDays(value: unknown): RookieDraftAutoStartDays | null {
  return (ROOKIE_DRAFT_AUTO_START_DAYS as readonly unknown[]).includes(value) ? (value as RookieDraftAutoStartDays) : null
}

/**
 * When an automatically opened rookie draft starts by itself: `days` after the day it opened, at
 * 00:00 UTC of the following day — 8 pm Eastern / 5 pm Pacific in summer, an evening across the US.
 */
export function rookieDraftAutoStartAt(openedAt: Date, days: RookieDraftAutoStartDays): Date {
  return new Date(Date.UTC(openedAt.getUTCFullYear(), openedAt.getUTCMonth(), openedAt.getUTCDate() + days + 1, 0))
}

/** "Tuesday, May 12 at 8:00 PM ET" — the start time as members read it in the announcement. */
export function describeRookieDraftStart(at: Date): string {
  const text = at.toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
  return `${text.replace(/, (\d{1,2}:\d{2})/, ' at $1')} ET`
}

export type RookieDraftWindow = {
  sport: string
  /** The season the rookie draft seeds. */
  season: number
  opensAt: Date
  /** End of the sport's default window. Null for a custom date, which names only an opening. */
  closesAt: Date | null
  source: 'sport_default' | 'custom'
}

/** The sport's own calendar, or null for a sport with none — `getDynastySportConfig` would quietly use NFL's. */
export function sportRookieDraftCalendar(sport: string | null | undefined): DynastySportConfig['offseason'] | null {
  const key = String(sport ?? '').toLowerCase().replace(/[^a-z]/g, '')
  // RedraftSeason stores SportConfig keys, while the calendar uses LeagueSport.
  const leagueSport = key === 'ncaafb' ? 'ncaaf' : key === 'ncaabb' ? 'ncaab' : key
  return DYNASTY_SPORT_CONFIGS[leagueSport]?.offseason ?? null
}

/** Calendar year a rookie draft for `season` is held in (MLB: the winter before it). */
export function rookieDraftCalendarYear(offseason: Pick<DynastySportConfig['offseason'], 'rookieDraftYearOffset'>, season: number): number {
  return season + (offseason.rookieDraftYearOffset ?? 0)
}

/** The sport's default window for the rookie draft that seeds `season`. */
export function defaultRookieDraftWindow(sport: string, season: number): RookieDraftWindow | null {
  const cal = sportRookieDraftCalendar(sport)
  if (!cal || !Number.isInteger(season)) return null
  const year = rookieDraftCalendarYear(cal, season)
  const openMonth = cal.rookieDraftMonth
  const endMonth = cal.rookieDraftWindowEndMonth ?? openMonth
  const endYear = endMonth < openMonth ? year + 1 : year
  return {
    sport: sport.toUpperCase(),
    season,
    opensAt: new Date(Date.UTC(year, openMonth - 1, 1, OPEN_HOUR_UTC)),
    // The first moment of the month after the window's last one.
    closesAt: new Date(Date.UTC(endYear, endMonth, 1, OPEN_HOUR_UTC)),
    source: 'sport_default',
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** The sport's default window in words — "May", "November–January" — or null for a sport with none. */
export function describeRookieDraftWindow(sport: string | null | undefined): string | null {
  const cal = sportRookieDraftCalendar(sport)
  if (!cal) return null
  const open = MONTHS[cal.rookieDraftMonth - 1]
  const end = cal.rookieDraftWindowEndMonth
  return end && end !== cal.rookieDraftMonth ? `${open}–${MONTHS[end - 1]}` : open
}

/** A real calendar date in `YYYY-MM-DD` form, or null. */
export function normalizeCustomOpenDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null
  return v
}

function calendarObject(settings: unknown): Record<string, unknown> {
  const all = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  const raw = all[ROOKIE_DRAFT_CALENDAR_SETTINGS_KEY]
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

/** The commissioner's own auto-open choice, or null when they never set it. */
export function readExplicitAutoOpen(settings: unknown): boolean | null {
  const v = calendarObject(settings).autoOpen
  return typeof v === 'boolean' ? v : null
}

/**
 * The stored settings. `autoOpen` here is the commissioner's choice or the free default; it does not
 * know the league's plan — use {@link resolveRookieDraftAutoOpen} for what will actually happen.
 */
export function readRookieDraftCalendarSettings(settings: unknown): RookieDraftCalendarSettings {
  const o = calendarObject(settings)
  return {
    autoOpen: readExplicitAutoOpen(settings) ?? ROOKIE_DRAFT_AUTO_OPEN_DEFAULT,
    customOpenDate: normalizeCustomOpenDate(o.customOpenDate),
    autoStartDays: normalizeAutoStartDays(o.autoStartDays),
  }
}

/**
 * When THIS offseason's rookie draft opens.
 *
 * A custom date is a full date, so it names one offseason: it applies only when it falls on or after
 * `offseasonStartedAt` (when next season's shell was created, i.e. when the champion was crowned).
 * Last year's date is therefore ignored rather than opening this year's draft at once, and the sport
 * default applies until the commissioner sets a new one.
 */
export function resolveRookieDraftWindow(input: {
  sport: string
  season: number
  settings: unknown
  offseasonStartedAt: Date
}): RookieDraftWindow | null {
  const fallback = defaultRookieDraftWindow(input.sport, input.season)
  const { customOpenDate } = readRookieDraftCalendarSettings(input.settings)
  if (customOpenDate) {
    const [y, mo, d] = customOpenDate.split('-').map(Number)
    const opensAt = new Date(Date.UTC(y, mo - 1, d, OPEN_HOUR_UTC))
    const startedDay = Date.UTC(
      input.offseasonStartedAt.getUTCFullYear(),
      input.offseasonStartedAt.getUTCMonth(),
      input.offseasonStartedAt.getUTCDate(),
    )
    if (Date.UTC(y, mo - 1, d) >= startedDay) {
      return { sport: input.sport.toUpperCase(), season: input.season, opensAt, closesAt: null, source: 'custom' }
    }
  }
  return fallback
}
