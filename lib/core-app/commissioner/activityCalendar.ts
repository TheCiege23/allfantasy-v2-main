export const ACTIVITY_DAY_MS = 86_400_000
export const ACTIVITY_CALENDAR_DAYS = 365

export function activityCalendar(entered: readonly Date[], now: Date, inactivityExpected: boolean) {
  const days = [...new Set(entered.filter((d) => Number.isFinite(d.getTime()) && d <= now).map((d) => d.toISOString().slice(0, 10)))].sort().reverse()
  const last = days[0] ?? null
  const firstDate = new Date(now.getTime() - (ACTIVITY_CALENDAR_DAYS - 1) * ACTIVITY_DAY_MS).toISOString().slice(0, 10)
  const activeDays = days.filter((d) => d >= firstDate)
  const months: Record<string, string[]> = {}
  const weeks = new Set<string>()
  for (const day of activeDays) {
    const date = new Date(day)
    const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * ACTIVITY_DAY_MS)
    weeks.add(monday.toISOString().slice(0, 10))
    const month = day.slice(0, 7)
    const dates = months[month] ?? (months[month] = [])
    dates.push(day)
  }
  const daysSinceLast = last ? Math.floor((Date.parse(now.toISOString().slice(0, 10)) - Date.parse(last)) / ACTIVITY_DAY_MS) : null
  return { last, activeDays, activeWeeks: [...weeks], months, daysSinceLast, inactivityExpected }
}
