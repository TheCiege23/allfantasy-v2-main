/** Published MLB regular-season end dates, in US Eastern calendar days. */
const MLB_REGULAR_SEASON_END: Readonly<Record<number, string>> = {
  2026: '2026-09-27',
  2027: '2027-09-26',
}

/**
 * MLB's final regular-season day for a year with no published date: the last Sunday of September,
 * which reproduces both published years above (2026-09-27, 2027-09-26). Without it a 2028 MLB
 * league created after that season ended was stamped 2028 — a finished season that never scores.
 */
function mlbRegularSeasonEnd(year: number): string {
  const published = MLB_REGULAR_SEASON_END[year]
  if (published) return published
  const sept30 = new Date(Date.UTC(year, 8, 30))
  const lastSunday = new Date(sept30.getTime() - sept30.getUTCDay() * 86_400_000)
  return lastSunday.toISOString().slice(0, 10)
}

/**
 * Sports whose season spans two calendar years, and the last month (US Eastern, 1-12) in which a
 * new league still joins the season that is IN PROGRESS rather than the next one.
 *
 * 🛑 WHY. Seasons are keyed by the calendar year they BEGIN (`dailySportSeasonStarts.ts`: "a 2026-27
 * season is `2026`"). Only MLB was adjusted here, so an NBA or NHL league created in February 2027
 * was stamped 2027 — the season that opens next October — instead of 2026, the one being played.
 * Same for NCAAB and soccer.
 *
 * The cutoffs deliberately err EARLY: a league created in the last weeks of a regular season is
 * stamped with the next one, where it waits and plays a full season. Erring late would stamp a
 * season that has already ended, which can never score. NBA/NHL regular seasons end mid-April,
 * NCAAB's regular season in early March, soccer's in late May.
 *
 * ⚠ This is the rule for leagues created BEFORE `LATE_SEASON_RULE_FROM`. See below.
 */
const SPLIT_YEAR_IN_PROGRESS_THROUGH_MONTH: Readonly<Record<string, number>> = {
  NBA: 3,
  NHL: 3,
  NCAAB: 2,
  NCAABB: 2,
  SOCCER: 4,
}

/**
 * ── FROM 2026-12-07: ABOUT FIVE WEEKS BEFORE A REGULAR SEASON ENDS, NEW LEAGUES START NEXT SEASON ──
 *
 * Owner's decision, 2026-12-03. A football Redraft created on December 3 was stamped 2026 and
 * played the last five weeks of a season — a league that is over before it has started. Each sport
 * now rolls to the next season about five weeks before its regular season ends (MM-DD, US Eastern):
 *
 *   NFL    12-01   regular season ends early January
 *   NCAAF  11-01   regular season ends early December
 *   MLB    the published end date minus 35 days (08-23 in 2026)
 *   NBA    03-08   ends mid-April
 *   NHL    03-08   ends mid-April
 *   NCAAB  02-01   ends early March
 *   SOCCER 04-19   ends late May
 *
 * 🛑 WHY IT HAS A START DATE INSTEAD OF REPLACING THE OLD RULE. `lib/league-media/dynastySeasonClock.ts`
 * and `lib/draft-lottery/dynastyYearGuard.ts` RE-DERIVE an existing league's first season from its
 * `createdAt` with this function. Moving a cutoff in place would silently re-stamp every league
 * already created in the moved window — an NFL dynasty created in December 2025 as season 2025
 * would start reading as a 2026 startup (a wrong "Year N", or a lottery refused in its second year).
 * A `createdAt` before `LATE_SEASON_RULE_FROM` therefore keeps the rule it was created under. The
 * date is after this rule's deploy, so no league is ever stamped by one rule and re-derived by the
 * other.
 */
export const LATE_SEASON_RULE_FROM = '2026-12-07'

/** Fixed MM-DD rollover days. MLB's is derived from its end date (`nextSeasonFromDay`). */
const NEXT_SEASON_FROM_MMDD: Readonly<Record<string, string>> = {
  NFL: '12-01',
  NCAAF: '11-01',
  NBA: '03-08',
  NHL: '03-08',
  NCAAB: '02-01',
  NCAABB: '02-01',
  SOCCER: '04-19',
}

/** Sports whose season sits inside one calendar year (keyed by that year). */
const CALENDAR_YEAR_SPORTS = new Set(['NFL', 'NCAAF', 'MLB'])

const MLB_ROLLOVER_DAYS_BEFORE_END = 35

function easternDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}

function shiftIsoDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** The Eastern day in `year` from which a new league is stamped with the NEXT season, or null. */
function nextSeasonFromDay(key: string, year: number): string | null {
  if (key === 'MLB') return shiftIsoDay(mlbRegularSeasonEnd(year), -MLB_ROLLOVER_DAYS_BEFORE_END)
  const mmdd = NEXT_SEASON_FROM_MMDD[key]
  return mmdd ? `${year}-${mmdd}` : null
}

/** The rule for a `createdAt` before `LATE_SEASON_RULE_FROM`, unchanged. */
function legacyCreationSeason(key: string, day: string, now: Date): number {
  const easternYear = Number(day.slice(0, 4))
  if (key === 'MLB') return day > mlbRegularSeasonEnd(easternYear) ? easternYear + 1 : easternYear
  const throughMonth = SPLIT_YEAR_IN_PROGRESS_THROUGH_MONTH[key]
  if (throughMonth != null) {
    const month = Number(day.slice(5, 7))
    // January..cutoff belongs to the season that began LAST calendar year.
    return month <= throughMonth ? easternYear - 1 : easternYear
  }
  return now.getFullYear()
}

/**
 * The season a NEW league is stamped with: the season in progress, or the next one once the
 * in-progress season is within about five weeks of its regular-season end.
 */
export function resolveLeagueCreationSeason(sport: string, now = new Date()): number {
  const key = sport.trim().toUpperCase()
  const day = easternDay(now)
  if (day < LATE_SEASON_RULE_FROM) return legacyCreationSeason(key, day, now)
  const easternYear = Number(day.slice(0, 4))
  const rollover = nextSeasonFromDay(key, easternYear)
  if (!rollover) return now.getFullYear()
  if (CALENDAR_YEAR_SPORTS.has(key)) return day >= rollover ? easternYear + 1 : easternYear
  // Split-year: before the rollover day the season that began LAST calendar year is still in progress.
  return day < rollover ? easternYear - 1 : easternYear
}

/**
 * The Eastern day (YYYY-MM-DD) from which new leagues for `sport` start the NEXT season, while that
 * day is still ahead of `now`. Null for a sport with no rollover rule. Used to say when a format
 * that cannot fit the season new leagues join today comes back.
 */
export function nextSeasonOpensOn(sport: string, now = new Date()): string | null {
  const key = sport.trim().toUpperCase()
  const day = easternDay(now)
  const easternYear = Number(day.slice(0, 4))
  const season = resolveLeagueCreationSeason(key, now)
  for (const year of [easternYear, easternYear + 1]) {
    const rollover = nextSeasonFromDay(key, year)
    if (!rollover || rollover <= day) continue
    // Only the rollover that moves new leagues from today's season to the very next one.
    if (resolveLeagueCreationSeason(key, new Date(`${rollover}T17:00:00Z`)) === season + 1) return rollover
  }
  return null
}
