/** Only explicit provider boundaries are suitable for a pregame comparison. */
type Period = { week: number; start: string; end: string }
export function scoringPeriods(input: unknown): Period[] {
  if (!Array.isArray(input)) return []
  const periods: Period[] = []
  const instant = (date: unknown) => {
    if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.test(date)) return NaN
    const day = Date.parse(date.slice(0,10))
    if (!Number.isFinite(day) || new Date(day).toISOString().slice(0,10) !== date.slice(0,10)) return NaN
    return Date.parse(date)
  }
  for (const row of input) {
    if (typeof row?.number !== 'number' && !(typeof row?.number === 'string' && /^\d+$/.test(row.number))) return []
    const week = Number(row.number)
    const start = instant(row?.startDate)
    const end = instant(row?.endDate)
    if (!Number.isInteger(week) || week < 1 || week > 366 || !(start < end) || end - start > 31 * 86400000) return []
    periods.push({ week, start: new Date(start).toISOString(), end: new Date(end).toISOString() })
  }
  periods.sort((a,b) => a.week - b.week)
  return periods.some((p,i) => i > 0 && (p.week === periods[i-1]!.week || p.start <= periods[i-1]!.end)) ? [] : periods
}
