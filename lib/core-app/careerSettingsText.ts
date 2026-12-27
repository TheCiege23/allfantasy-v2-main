import { messagesFor } from '@/lib/i18n/messages'
import { careerPartMessages } from './messages/careerParts'
import { scoringFormatMessages } from './messages/scoringFormat'

/**
 * A finished season's settings tag ("DYNASTY · HALF PPR · 12 TEAM", `settingsLabel` in careerModel.ts)
 * in the reader's language. The tag is stored with the career profile in English capitals, so only the
 * team count and the scoring words change; format names stay as they are written everywhere else.
 */
export function careerSettingsText(label: string, language: string): string {
  const m = messagesFor(careerPartMessages, language)
  if (m === careerPartMessages.en) return label
  const words = messagesFor(scoringFormatMessages, language)
  return label
    .split(' · ')
    .map((part) => {
      const teams = /^(\d+) TEAM$/.exec(part)
      if (teams) return m.teamsTag(Number(teams[1]))
      if (/^HALF[ _-]PPR$/.test(part) || part === 'HALF') return words.halfPpr.toUpperCase()
      if (part === 'STANDARD') return words.standard.toUpperCase()
      return part
    })
    .join(' · ')
}
