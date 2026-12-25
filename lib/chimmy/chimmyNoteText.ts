import { chimmyFollowUpEs, chimmyNoteMessages } from '@/lib/core-app/messages/chimmyTab'
import { translateKnown } from '@/lib/i18n/messages'

/** A Chimmy failure line in the reader's language. One the app did not write is shown as it came. */
export function chimmyNoteText(english: string, language: string | null | undefined): string {
  return translateKnown(chimmyNoteMessages, english, language)
}

/**
 * The suggested questions that carry a name: a trade's two sides, or a league and a position. Each has
 * its English and Spanish shape, so a tapped Spanish question can be turned back (`chimmyQuestionInEnglish`).
 */
const NAMED_QUESTIONS: ReadonlyArray<{
  en: RegExp
  es: RegExp
  toEn: (a: string, b: string) => string
  toEs: (a: string, b: string) => string
}> = [
  {
    en: /^Should I trade (.+?) for (.+)\? Explain a counter that protects my starting lineup\.$/,
    es: /^¿Debería intercambiar (.+?) por (.+)\? Dame una contraoferta que proteja mi alineación titular\.$/,
    toEn: (a, b) => `Should I trade ${a} for ${b}? Explain a counter that protects my starting lineup.`,
    toEs: (a, b) => `¿Debería intercambiar ${a} por ${b}? Dame una contraoferta que proteja mi alineación titular.`,
  },
  {
    en: /^Should I trade (.+?) for (.+)\? Explain future pick value and positional depth\.$/,
    es: /^¿Debería intercambiar (.+?) por (.+)\? Ten en cuenta el valor de las selecciones futuras y la profundidad por posición\.$/,
    toEn: (a, b) => `Should I trade ${a} for ${b}? Explain future pick value and positional depth.`,
    toEs: (a, b) => `¿Debería intercambiar ${a} por ${b}? Ten en cuenta el valor de las selecciones futuras y la profundidad por posición.`,
  },
  {
    en: /^Find me a trade(?: for ([A-Z][A-Z0-9/]{0,5}))? in (.+)$/,
    es: /^Búscame un intercambio(?: para ([A-Z][A-Z0-9/]{0,5}))? en (.+)$/,
    toEn: (pos, league) => `Find me a trade${pos ? ` for ${pos}` : ''} in ${league}`,
    toEs: (pos, league) => `Búscame un intercambio${pos ? ` para ${pos}` : ''} en ${league}`,
  },
  {
    en: /^Who is the best pickup(?: at ([A-Z][A-Z0-9/]{0,5}))? in (.+)\?$/,
    es: /^¿Quién es el mejor agente libre(?: para ([A-Z][A-Z0-9/]{0,5}))? en (.+)\?$/,
    toEn: (pos, league) => `Who is the best pickup${pos ? ` at ${pos}` : ''} in ${league}?`,
    toEs: (pos, league) => `¿Quién es el mejor agente libre${pos ? ` para ${pos}` : ''} en ${league}?`,
  },
  {
    en: /^Check my (lineup) in (.+)$/,
    es: /^Revisa mi (alineación) en (.+)$/,
    toEn: (_, league) => `Check my lineup in ${league}`,
    toEs: (_, league) => `Revisa mi alineación en ${league}`,
  },
]

/** A suggested next question in the reader's language — the one Chimmy will then be asked. */
export function chimmyFollowUpText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const exact = chimmyFollowUpEs[english]
  if (exact) return exact
  for (const q of NAMED_QUESTIONS) {
    const hit = q.en.exec(english)
    if (hit) return q.toEs(hit[1] ?? '', hit[2]!)
  }
  return english
}

const ENGLISH_OF = new Map(Object.entries(chimmyFollowUpEs).map(([en, es]) => [es, en]))

/**
 * One of OUR suggested questions, back in the English it was written from; any other text is returned
 * unchanged. Several of Chimmy's question readers (team comparison, a described trade, the trade finder)
 * only know English, and a Spanish suggestion must reach them exactly as the English one does. The model
 * is still given the question the person sent, so it answers in their language.
 *
 * ⚠ The Spanish wording is also what `intent-classifier-es.ts` reads: «explícame» there means a rules
 * question, so a trade suggestion must not say it.
 */
export function chimmyQuestionInEnglish(question: string): string {
  const text = question.trim()
  const exact = ENGLISH_OF.get(text)
  if (exact) return exact
  for (const q of NAMED_QUESTIONS) {
    const hit = q.es.exec(text)
    if (hit) return q.toEn(hit[1] ?? '', hit[2]!)
  }
  return question
}

/**
 * The question after the server resolved which league it is about (`preparePortfolioTurn`), in the
 * language it was asked in — the model answers in the language it is given.
 */
export function chimmyActionQuestion(asked: string, resolved: string): string {
  const english = chimmyQuestionInEnglish(asked)
  if (english === asked) return resolved
  return resolved.startsWith(english) ? `${asked.trim()}${resolved.slice(english.length).replace(/^ in /, ' en ')}` : chimmyFollowUpText(resolved, 'es')
}
