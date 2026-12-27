/**
 * Multi-language system for AllFantasy.
 * Used by: LanguageProviderClient, LanguageToggle, Settings, SyncProfilePreferences.
 * Storage: localStorage af_lang; API: UserProfile.preferredLanguage.
 */

export type LanguageCode = 'en' | 'es' | 'zh' | 'fil' | 'vi' | 'fr' | 'ar'
type LanguageSupportStatus = 'production-ready' | 'partial' | 'beta' | 'future-only'
type TextDirection = 'ltr' | 'rtl'

export const LANG_STORAGE_KEY = 'af_lang'
export const LANG_COOKIE_KEY = 'af_lang'

export const DEFAULT_LANG: LanguageCode = 'en'

export const SUPPORTED_LANGUAGES: LanguageCode[] = ['en', 'es', 'zh', 'fil', 'vi', 'fr', 'ar']
export const BETA_LANGUAGE_CODES: LanguageCode[] = ['zh', 'fil', 'vi']
const FUTURE_LANGUAGE_CODES: LanguageCode[] = ['fr', 'ar']

/**
 * What the pickers actually OFFER. Future-only languages have zero bundled
 * strings — selecting one delivered pure English, and Arabic additionally
 * flipped the whole app RTL with no RTL stylesheet behind it. They stay valid
 * as STORED values (resolveLanguage still accepts them, so nobody's saved
 * preference breaks), but they are not offered until real translations exist.
 *
 * 🛑 THE BETA LANGUAGES ARE HIDDEN TOO (owner's ruling, 2026-10-04). Chinese,
 * Filipino and Vietnamese were offered as "(Beta)", but nearly all of /core is
 * written as English or `language === 'es'` copy — the `t()` dictionary that
 * holds ~340 strings each (Google-filled at runtime) covers little of it — so a
 * reader who chose one got an English app. No account had chosen any of them
 * (134 English, 1 Spanish, production read 2026-10-04). Same treatment as French
 * and Arabic: still valid as stored values and still labelled "(Beta)" by
 * `getLanguageOptionLabel`, so offering them again is removing them from this
 * filter once /core reads them. `LanguageToggle` still lists a language someone
 * already has selected.
 */
export const SELECTABLE_LANGUAGES: LanguageCode[] = SUPPORTED_LANGUAGES.filter(
  (code) => !FUTURE_LANGUAGE_CODES.includes(code) && !BETA_LANGUAGE_CODES.includes(code)
)

const LANGUAGE_DISPLAY_NAMES: Record<LanguageCode, string> = {
  en: 'English',
  es: 'Espa\u00f1ol',
  zh: '\u4e2d\u6587',
  fil: 'Filipino',
  vi: 'Ti\u1ebfng Vi\u1ec7t',
  fr: 'Fran\u00e7ais',
  ar: '\u0627\u0644\u0639\u0631\u0628\u064a\u0629',
}

const LANGUAGE_SUPPORT_STATUS: Record<LanguageCode, LanguageSupportStatus> = {
  en: 'production-ready',
  es: 'partial',
  zh: 'beta',
  fil: 'beta',
  vi: 'beta',
  fr: 'future-only',
  ar: 'future-only',
}

const LANGUAGE_TEXT_DIRECTION: Record<LanguageCode, TextDirection> = {
  en: 'ltr',
  es: 'ltr',
  zh: 'ltr',
  fil: 'ltr',
  vi: 'ltr',
  fr: 'ltr',
  ar: 'rtl',
}

/**
 * ⚠ Spanish is 'es-US', NOT 'es'. Plain 'es' formats for Spain: "46.956", "14,5 %", "12,50 US$", "13:05".
 * Our Spanish readers are in the US and Latin America, and every score on screen already comes from
 * `toFixed`, with a point — so one row read "46.956 XP" beside "77.6". 'es-US' gives "46,956", "14.5%",
 * "$12.50" and "1:05 p.m.". (__tests__/i18n/spanish-number-style.test.ts keeps 'es' out of formatters.)
 */
const LANGUAGE_INTL_LOCALE: Record<LanguageCode, string> = {
  en: 'en-US',
  es: 'es-US',
  zh: 'zh-CN',
  fil: 'fil-PH',
  vi: 'vi-VN',
  fr: 'fr-FR',
  ar: 'ar',
}

export function getLanguageDisplayName(code: LanguageCode): string {
  return LANGUAGE_DISPLAY_NAMES[code] ?? code
}

function getLanguageSupportStatus(code: LanguageCode): LanguageSupportStatus {
  return LANGUAGE_SUPPORT_STATUS[code] ?? 'future-only'
}

export function getLanguageTextDirection(code: LanguageCode): TextDirection {
  return LANGUAGE_TEXT_DIRECTION[code] ?? 'ltr'
}

export function getIntlLocale(code: string | null | undefined): string {
  return LANGUAGE_INTL_LOCALE[resolveLanguage(code)]
}

export function getLanguageOptionLabel(code: LanguageCode): string {
  const name = getLanguageDisplayName(code)
  const status = getLanguageSupportStatus(code)
  if (status === 'beta') return `${name} (Beta)`
  if (status === 'future-only') return `${name} (Coming Soon)`
  // 'partial' shows the bare name: Spanish is near-complete, and a "(Partial)"
  // suffix on the one non-English language we're proud of undersells it.
  return name
}

export function resolveLanguage(value: string | null | undefined): LanguageCode {
  if (
    value === 'en' ||
    value === 'es' ||
    value === 'zh' ||
    value === 'fil' ||
    value === 'vi' ||
    value === 'fr' ||
    value === 'ar'
  ) return value
  return DEFAULT_LANG
}
