/**
 * A house deadline written into a chat message. One message is read by the whole league, so it names its time zone
 * (Eastern, the clock the automatic deadlines run on); the screens show each reader their own time.
 */
export function formatHouseTime(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(at)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  const minute = get('minute')
  return `${get('weekday')}, ${get('month')} ${get('day')}, ${get('hour')}${minute === '00' ? '' : `:${minute}`} ${get('dayPeriod')} ET`
}

export function formatPoints(points: number): string {
  return (Math.round(points * 10) / 10).toFixed(1)
}
