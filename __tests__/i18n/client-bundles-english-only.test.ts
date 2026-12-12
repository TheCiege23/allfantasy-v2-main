import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { translations } from '@/lib/i18n/translations'
import { translationsEn } from '@/lib/i18n/translations-en'

/*
 * 🛑 The root-layout language provider shipped every language (~1.15 MB decoded) on every page and
 * re-downloaded English from /api/i18n/translations each load (2026-11-23). It then imported English only,
 * statically (~147 KB gzipped, still on every page). Since 2026-12-12 it imports NO dictionary: English
 * reaches the page through lib/i18n/englishRuntime (the strings the server render used, written inline,
 * then the full dictionary as its own chunk), and other languages load as their own chunk when chosen.
 * __tests__/i18n/english-runtime-server.test.tsx and -client.test.tsx cover the runtime itself.
 */
const provider = readFileSync(join(process.cwd(), 'components/i18n/LanguageProviderClient.tsx'), 'utf8')

describe('client language bundle', () => {
  it('the provider statically imports no dictionary, and reads English through the runtime', () => {
    expect(provider).not.toMatch(/^import [^;]*from ["']@\/lib\/i18n\/translations-en["']/m)
    expect(provider).not.toMatch(/^import [^;]*from ["']@\/lib\/i18n\/translations["']/m)
    expect(provider).not.toMatch(/^import [^;]*translations-es-parity/m)
    expect(provider).toMatch(/from "@\/lib\/i18n\/englishRuntime";$/m)
  })

  it('other languages load lazily, from the combined module', () => {
    expect(provider).toMatch(/await import\("@\/lib\/i18n\/translations"\)/)
  })

  it('English makes no dictionary API request', () => {
    expect(provider).toMatch(/if \(language === "en"\) return; \/\/ English comes from lib\/i18n\/englishRuntime/)
  })

  it('the combined dictionary uses the very same English object', () => {
    expect(translations.en).toBe(translationsEn)
    expect(Object.keys(translationsEn).length).toBeGreaterThan(7000)
  })
})
