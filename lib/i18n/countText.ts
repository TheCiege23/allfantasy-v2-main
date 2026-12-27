import { getIntlLocale } from './constants'

/** "1 title" / "1,234 titles" with the number formatted for one language. For message catalogs. */
export function countIn(language: 'en' | 'es') {
  const locale = getIntlLocale(language)
  return (n: number, one: string, many: string): string => `${n.toLocaleString(locale)} ${n === 1 ? one : many}`
}

/** A number formatted for one language. */
export function numberIn(language: 'en' | 'es') {
  const locale = getIntlLocale(language)
  return (n: number, options?: Intl.NumberFormatOptions): string => n.toLocaleString(locale, options)
}

/** "1st", "2nd", "11th". English only: other languages write their own ordinals in their catalog. */
export function englishOrdinal(n: number): string {
  const v = n % 100
  const last = n % 10
  const suffix = v >= 11 && v <= 13 ? 'th' : last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th'
  return `${n}${suffix}`
}
