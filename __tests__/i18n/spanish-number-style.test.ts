import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getIntlLocale } from '@/lib/i18n/constants'

/**
 * Spanish numbers, prices and times in the US style, everywhere.
 *
 * Plain 'es' is Spain's: "46.956", "14,5 %", "12,50 US$", "13:05". Scores on every screen come from
 * `toFixed`, with a point, so a row used to read "46.956 XP" next to "77.6". 'es-US' agrees with them.
 */
const es = getIntlLocale('es')
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

describe('the shared Spanish style', () => {
  it('writes numbers the way toFixed does', () => {
    expect((46956).toLocaleString(es)).toBe('46,956')
    expect((1234).toLocaleString(es)).toBe('1,234')
    expect((77.6).toLocaleString(es, { minimumFractionDigits: 1 })).toBe((77.6).toFixed(1))
    expect(plain((0.145).toLocaleString(es, { style: 'percent', maximumFractionDigits: 1 }))).toBe('14.5%')
  })

  it('writes prices and times the way a US reader does, with Spanish month and day names', () => {
    expect(plain((12.5).toLocaleString(es, { style: 'currency', currency: 'USD' }))).toBe('$12.50')
    const at = new Date('2026-10-05T17:05:00Z')
    expect(plain(at.toLocaleTimeString(es, { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }))).toMatch(/^1:05 p\. ?m\.$/)
    expect(at.toLocaleDateString(es, { timeZone: 'America/New_York', weekday: 'long', month: 'long' })).toMatch(/lunes/)
  })
})

describe('no screen brings Spain’s style back', () => {
  const files = execFileSync('git', ['ls-files', '-z', 'lib', 'components', 'app', 'hooks', 'server'], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\0')
    .filter((f) => /\.tsx?$/.test(f) && f !== 'lib/i18n/constants.ts' && f !== 'lib/decision-os/sdk/types.ts')
  // A formatter called with 'es' / 'es-ES', directly or through a ternary, or a catalog key holding one.
  const FORMATTER = /(?:toLocale(?:Date|Time)?String\(|(?:Number|DateTime|RelativeTime)Format\()\s*(?:[^,(){}]*\?\s*)?["']es(?:-ES)?["']/
  const KEY = /\b\w+Locale: ["']es["']/
  // The bare language ('es') handed to a formatter in a variable: it needs getIntlLocale(language).
  const BARE = /(?:toLocale(?:Date|Time)?String\(|(?:Number|DateTime|RelativeTime)Format\()\s*(?:language|lang)\s*(?:\|\|[^,)]*)?[,)]/
  // Spain by name, whatever helper it is passed through.
  const SPAIN = /["']es-ES["']/
  const brings = (line: string) => [FORMATTER, KEY, BARE, SPAIN].some((r) => r.test(line))

  it('finds a planted one', () => {
    for (const bad of ["n.toLocaleString('es')", "d.toLocaleDateString(lang === 'es' ? 'es' : 'en', {})", 'new Intl.NumberFormat("es-ES")', "numberLocale: 'es-ES',", "clockLocale: 'es',", 'd.toLocaleDateString(language, { month: "short" })', 'n.toLocaleString(lang)', "new Intl.DateTimeFormat(language || undefined, {})", "windowWhen(iso, 'es-ES')"]) {
      expect(brings(bad), bad).toBe(true)
    }
    for (const fine of ["n.toLocaleString(lang === 'es' ? 'es-US' : 'en-US')", "locale: 'es', name: 'Español'", "x.toLocaleLowerCase('es')", 'n.toLocaleString(getIntlLocale(language))', 'formatLanguage(language, 1)']) {
      expect(brings(fine), fine).toBe(false)
    }
  })

  it('in any source file', () => {
    expect(files.length).toBeGreaterThan(5000)
    const found = files.flatMap((f) =>
      readFileSync(f, 'utf8').split('\n').flatMap((line, i) => (brings(line) ? [`${f}:${i + 1}`] : [])),
    )
    expect(found).toEqual([])
  })
})
