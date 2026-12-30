/**
 * Dates and times as the player pages say them. Pure, and safe in the browser.
 *
 * Built from parts rather than taken whole from `Intl`, because the server and the browser format the same
 * Spanish time differently ("4:25 p. m." with one kind of space or another), and Chrome puts an invisible
 * narrow space inside "4:25 PM".
 */
export const EASTERN = 'America/New_York'

type Lang = 'en' | 'es'

const LOCALE: Record<Lang, string> = { en: 'en-US', es: 'es-US' }

function parts(at: Date, timeZone: string, locale: string, options: Intl.DateTimeFormatOptions): Record<string, string> {
  return Object.fromEntries(new Intl.DateTimeFormat(locale, { timeZone, ...options }).formatToParts(at).map((p) => [p.type, p.value]))
}

/** The calendar day a moment falls on in a time zone: "2027-01-03". */
export function localDay(at: Date, timeZone: string): string {
  const d = parts(at, timeZone, 'en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' })
  return `${d.year}-${d.month}-${d.day}`
}

export function localHour(at: Date, timeZone: string): number {
  return Number(parts(at, timeZone, 'en-US', { hour: '2-digit', hourCycle: 'h23' }).hour)
}

/** "4:25 PM" / "a las 4:25 p. m." (Spanish carries its own "at"). */
export function timeOf(at: Date, timeZone: string, lang: Lang): string {
  const d = parts(at, timeZone, 'en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  const morning = /^a/i.test(d.dayPeriod ?? '')
  if (lang === 'en') return `${d.hour}:${d.minute} ${morning ? 'AM' : 'PM'}`
  return `${d.hour === '1' ? 'a la' : 'a las'} ${d.hour}:${d.minute} ${morning ? 'a. m.' : 'p. m.'}`
}

/** "Sunday, January 3" / "domingo 3 de enero". */
export function dayOf(at: Date, timeZone: string, lang: Lang): string {
  const d = parts(at, timeZone, LOCALE[lang], { weekday: 'long', month: 'long', day: 'numeric' })
  return lang === 'en' ? `${d.weekday}, ${d.month} ${d.day}` : `${d.weekday} ${d.day} de ${d.month}`
}

/** "December 29" / "29 de diciembre". */
export function dateOf(at: Date, timeZone: string, lang: Lang): string {
  const d = parts(at, timeZone, LOCALE[lang], { month: 'long', day: 'numeric' })
  return lang === 'en' ? `${d.month} ${d.day}` : `${d.day} de ${d.month}`
}

/** "Sunday" / "domingo". */
export function weekdayOf(at: Date, timeZone: string, lang: Lang): string {
  return parts(at, timeZone, LOCALE[lang], { weekday: 'long' }).weekday ?? ''
}
