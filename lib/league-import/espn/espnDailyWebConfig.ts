import { parseEspnDailySource } from './EspnDailySource'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })

// The public scoreboard embeds ESPN's season-wide calendar. Read its JSON as data.
export function parseEspnDailyWebConfig(html: string, source: ReturnType<typeof parseEspnDailySource>) {
  const serialized = /__NEXT_DATA__\s*=\s*(\{[^\r\n]+\})[ \t]*\r?\n/.exec(html)?.[1]
  if (!serialized) return null
  try {
    const data = record(JSON.parse(serialized))
    const config = record(record(record(record(data.props).pageProps).page).config)
    return config.abbreviation === source.game.toUpperCase() && Number(config.currentSeason) === source.hostSeason
      ? record(config.constants) : null
  } catch { return null }
}

export async function fetchEspnDailyWebConfig(source: ReturnType<typeof parseEspnDailySource>) {
  const url = new URL(`https://fantasy.espn.com/${source.path}/league/scoreboard`)
  url.searchParams.set('leagueId', source.leagueId)
  url.searchParams.set('seasonId', String(source.hostSeason))
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' })
    if (!response.ok) return null
    const body = await response.text()
    return body.length < 1_250_000 ? parseEspnDailyWebConfig(body, source) : null
  } catch { return null }
}

export function readEspnDailyCalendar(constants: unknown, league: unknown) {
  const config = record(constants)
  const raw = record(league)
  const settings = record(raw.settings)
  const status = record(raw.status)
  const first = status.firstScoringPeriod
  const final = status.finalScoringPeriod
  if (typeof first !== 'number' || !Number.isSafeInteger(first) || first < 1 ||
    typeof final !== 'number' || !Number.isSafeInteger(final) || final < first || final - first >= 365) return []
  const segment = list(config.segments).map(record).find((row) => row.id === raw.segmentId)
  const weekType = list(segment?.periodTypes).map(record).find((row) => row.weekly === true)
  const weeks = new Map(list(weekType?.periods).map(record).map((row) => [row.id, row]))
  const dates = new Map(list(config.scoringPeriods).map(record).flatMap((row) => {
    const end = row.endDate
    // The host's end timestamp is the start of the next scoring day. Midday
    // before that boundary gives the period's displayed date, including DST.
    return typeof end === 'number' && end > Date.UTC(2010, 0) && end < Date.UTC(2101, 0) && row.postSeason === false
      ? [[row.id, eastern.format(end - 12 * 60 * 60 * 1000)] as const] : []
  }))
  const matchupPeriods = record(record(settings.scheduleSettings).matchupPeriods)
  const roto = record(settings.scoringSettings).scoringType === 'ROTO'
  const periods = Object.entries(roto ? Object.fromEntries([...weeks.keys()].map((week) => [String(week), [week]])) : matchupPeriods)
  const result = periods.flatMap(([id, baseWeeks]) => {
    const week = Number(id)
    if (!Number.isInteger(week) || week < 1 || week > 100 || !Array.isArray(baseWeeks) || !baseWeeks.length) return []
    const bounds = baseWeeks.map((baseWeek) => weeks.get(baseWeek))
    if (bounds.some((bound, i) => !bound || (i > 0 && Number(bounds[i - 1]?.scoringPeriodEnd) + 1 !== bound.scoringPeriodStart))) return []
    const start = Math.max(first, Number(bounds[0]?.scoringPeriodStart))
    const end = Math.min(final, Number(bounds.at(-1)?.scoringPeriodEnd))
    const startDay = dates.get(start)
    const endDay = dates.get(end)
    return startDay && endDay && start <= end && startDay <= endDay
      ? [{ week, startDay, endDay, firstScoringPeriod: start, finalScoringPeriod: end }] : []
  }).sort((a, b) => a.week - b.week)
  if (result.some((row, i) => i > 0 && (row.week !== result[i - 1]!.week + 1 ||
    row.firstScoringPeriod !== result[i - 1]!.finalScoringPeriod + 1 || row.startDay <= result[i - 1]!.endDay))) return []
  return result
}
