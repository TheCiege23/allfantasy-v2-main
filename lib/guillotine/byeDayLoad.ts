/**
 * The bye day of one league's week, read from the database (./byeDay.ts has the rule). Scoring calls this once per
 * roster, so the answer is held for a short while per league and week.
 */
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { readPeriodWeeks } from './eliminationPeriods'
import { byeDayAwardAt, byeDayEnabled, byeDayKeyOf, weekHasByeDay } from './byeDay'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'

const TTL_MS = 30_000
const memo = new Map<string, { at: number; value: Promise<string | null> }>()

/**
 * The 'YYYY-MM-DD' Eastern day of `week` that counts for no one in this league, or null. Cheap for every league
 * without the setting: no query is made unless the settings already say the bye day is on.
 */
export function guillotineByeDayKey(args: {
  leagueId: string
  sport: string | null | undefined
  settings: unknown
  season: number
  week: number
}): Promise<string | null> {
  if (!byeDayEnabled(args.settings, args.sport)) return Promise.resolve(null)
  const key = `${args.leagueId}:${args.season}:${args.week}`
  const hit = memo.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value
  const value = (async () => {
    const config = await getGuillotineConfig(args.leagueId).catch(() => null)
    if (!config) return null
    const has = weekHasByeDay({
      settings: args.settings,
      sport: args.sport,
      week: args.week,
      startWeek: config.eliminationStartWeek,
      endWeek: config.eliminationEndWeek ?? null,
      periodWeeks: readPeriodWeeks(args.settings),
    })
    if (!has) return null
    return byeDayKeyOf(resolveDailySportWeekWindow(String(args.sport ?? '').toUpperCase(), args.season, args.week))
  })()
  memo.set(key, { at: Date.now(), value })
  if (memo.size > 2000) memo.clear()
  return value
}

/**
 * The UTC weekday (0 = Sunday) the bye day's claims are awarded on, for this sport's season: daily-sport weeks are
 * seven days from the opener, so it is the same day every week. Null when the season's weeks are unknown.
 */
export function byeDayAwardWeekday(sport: string | null | undefined, season: number | null | undefined): number | null {
  const key = byeDayKeyOf(resolveDailySportWeekWindow(String(sport ?? '').toUpperCase(), season ?? null, 2))
  return key ? byeDayAwardAt(key).getUTCDay() : null
}

/**
 * A bye-day league's waiver run days with the award day added: the run that settles the chopped team's players
 * must happen the morning after the bye day, whatever days the league otherwise runs (MLB's Thursday is not one of
 * the default Mon/Wed/Fri). Unchanged for every other league.
 */
export function withByeDayAwardRun(
  league: { sport?: string | null; season?: number | null; settings?: unknown; guillotineMode?: boolean | null } | null | undefined,
  processingDays: unknown,
  processingDayOfWeek: number | null | undefined,
): unknown {
  if (!league || league.guillotineMode !== true || !byeDayEnabled(league.settings, league.sport)) return processingDays
  const award = byeDayAwardWeekday(league.sport, league.season)
  if (award == null) return processingDays
  const days = Array.isArray(processingDays) && processingDays.length > 0
    ? processingDays.map((x) => Number(x)).filter((n) => Number.isInteger(n))
    : [processingDayOfWeek ?? 3]
  return days.includes(award) ? processingDays : [...days, award].sort((a, b) => a - b)
}

/** Tests. */
export function clearGuillotineByeDayMemo(): void {
  memo.clear()
}
