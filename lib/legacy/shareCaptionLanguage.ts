import { getLanguageDisplayName, resolveLanguage } from '@/lib/i18n/constants'

/**
 * The line added to a caption or report prompt when the reader does not use AllFantasy in English.
 * Empty for English, so an English prompt is the one it always was.
 */
function writeIn(language: string | null | undefined): string | null {
  const code = resolveLanguage(language)
  return code === 'en' ? null : code === 'es' ? 'natural Latin American Spanish' : getLanguageDisplayName(code)
}

/** For /api/legacy/share: the caption, its alternates and the hashtags. */
export function captionLanguageRule(language: string | null | undefined): string {
  const name = writeIn(language)
  return name
    ? `\n\nLANGUAGE: write every caption and hashtag in ${name}. Keep player, team, league and tier names, usernames and "allfantasy.ai" exactly as given. Keep the JSON keys in English.`
    : ''
}

/** For /api/rankings/dynasty-roadmap: the plan's sentences, but not the fixed values the panel looks up. */
export function roadmapLanguageRule(language: string | null | undefined): string {
  const name = writeIn(language)
  return name
    ? `\n\nLANGUAGE: write every sentence and every year's theme in ${name}. Keep player, team and league names and positions exactly as given. Keep the JSON keys, the "Year N: " prefix of each label, and the values of horizon, currentPhase and confidence, in English exactly as listed.`
    : ''
}

/** For /api/legacy/ai-report: the sentences, but not the fixed values the page looks up. */
export function reportLanguageRule(language: string | null | undefined): string {
  const name = writeIn(language)
  return name
    ? `\n\nLANGUAGE: write every sentence in ${name}. Keep player, team and league names exactly as given. Keep the JSON keys, and the values of dynastyTier, severity, contenderOrRebuilder and windowStatus, in English exactly as listed.`
    : ''
}
