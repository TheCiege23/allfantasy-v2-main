/**
 * The one sentence that says which of a league's scoring rules a number leaves out (2026-12-24), on My Team, the trade
 * grade, the waiver board and Chimmy's value answer. Pure and client-safe; the Spanish is read back from the English,
 * because the loaders that write it do not know the reader's language.
 */

const LABELS_ES: Readonly<Record<string, string>> = {
  'technical fouls': 'faltas técnicas',
  'flagrant fouls': 'faltas flagrantes',
  'plus/minus': 'más/menos',
  'double-doubles': 'dobles-dobles',
  'triple-doubles': 'triples-dobles',
  'quadruple-doubles': 'cuádruples-dobles',
  '40+ point games': 'partidos de 40+ puntos',
  '50+ point games': 'partidos de 50+ puntos',
  '15+ assist games': 'partidos de 15+ asistencias',
  '20+ rebound games': 'partidos de 20+ rebotes',
}

const list = (items: readonly string[], and: string) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`

/** Null when nothing is left out. */
export function leftOutRulesNote(leftOut: readonly string[] | null | undefined): string | null {
  return leftOut?.length
    ? `This league also scores ${list(leftOut, 'and')}. Our game data does not carry them, so these numbers leave them out.`
    : null
}

export const LEFT_OUT_RULES_PATTERN = /^This league also scores (.+)\. Our game data does not carry them, so these numbers leave them out\.$/

export function leftOutRulesNoteEs(match: RegExpMatchArray): string {
  const labels = match[1]!.split(/, | and /).map((label) => LABELS_ES[label] ?? label)
  return `Esta liga también puntúa ${list(labels, 'y')}. Nuestros datos de partidos no las traen, así que estos números no las incluyen.`
}
