/**
 * The franchise tag window's end date (`SalaryCapLeagueConfig.offseasonPhaseEndsAt`), as a commissioner sets it.
 *
 * A commissioner picks a DAY; the window closes at 11:59 PM Eastern on it — the time the Commissioner Hub and the
 * closing reminder (lib/salary-cap/capNotifications.ts) already state the end in. One rule, here, so the editor,
 * the server's check and every screen that shows the date agree on which instant a day means.
 *
 * Pure and client-safe. Daylight saving is handled by asking Intl what Eastern wall time an instant has, rather than
 * assuming a fixed −5.
 */

export const TAG_WINDOW_ZONE = 'America/New_York'
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** The Eastern wall-clock reading of an instant, as UTC milliseconds of the same Y-M-D h:m. */
function easternWallMs(instant: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TAG_WINDOW_ZONE, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(instant)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

/** 11:59 PM Eastern on a `YYYY-MM-DD` day, or null for anything that is not a real calendar day. */
export function tagWindowEndForDay(day: string): Date | null {
  const m = DAY_RE.exec(day.trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const wall = Date.UTC(y, mo - 1, d, 23, 59, 0)
  const check = new Date(Date.UTC(y, mo - 1, d))
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null
  // Start from the wall time read as UTC, then correct by the zone's offset at that instant (twice, for DST edges).
  let instant = wall
  for (let i = 0; i < 2; i++) instant = wall - (easternWallMs(instant) - instant)
  return new Date(instant)
}

/** The Eastern `YYYY-MM-DD` an instant falls on — what the editor's date field shows for a stored end. */
export function easternDayOf(value: Date | string): string {
  const instant = typeof value === 'string' ? Date.parse(value) : value.getTime()
  const wall = new Date(easternWallMs(instant))
  return wall.toISOString().slice(0, 10)
}

/** "Feb 11, 11:59 PM EST" — always Eastern, so the server render and the browser agree. */
export function formatTagWindowEnd(value: Date | string): string {
  return new Date(value).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TAG_WINDOW_ZONE, timeZoneName: 'short',
  })
}

/** The longest a commissioner can set the window ahead: a year, so a typo of the wrong year is caught. */
export const TAG_WINDOW_MAX_AHEAD_MS = 366 * 86_400_000
