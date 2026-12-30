/**
 * The injury feeds' short reason ("Knee - ACL", "Left Ankle Sprain", "G League - Two-Way", "Unrevealed")
 * as words a sentence can use. Pure.
 *
 * English keeps the feed's own words. Spanish names the body part from the table below and drops a reason
 * it cannot translate, rather than leaving English in a Spanish sentence.
 */
export type InjuryReason =
  | { kind: 'none' }
  | { kind: 'gLeague' | 'notWithTeam' | 'personal' | 'rest' | 'illness' | 'concussion' | 'undisclosed' }
  | { kind: 'injury'; words: string; part: string | null; upkeep: boolean }

/** Longest first, so "lower back" is not read as "back". The Spanish follows the word "lesión". */
const PARTS: ReadonlyArray<readonly [string, string]> = [
  ['lower body', 'en la parte inferior del cuerpo'],
  ['upper body', 'en la parte superior del cuerpo'],
  ['lower back', 'de espalda baja'],
  ['lower leg', 'de pierna'],
  ['quadriceps', 'de cuádriceps'],
  ['hamstring', 'de isquiotibial'],
  ['collarbone', 'de clavícula'],
  ['shoulder', 'de hombro'],
  ['achilles', 'de tendón de Aquiles'],
  ['pectoral', 'de pectoral'],
  ['abdominal', 'de abdomen'],
  ['abdomen', 'de abdomen'],
  ['adductor', 'de aductor'],
  ['triceps', 'de tríceps'],
  ['forearm', 'de antebrazo'],
  ['oblique', 'de oblicuo'],
  ['biceps', 'de bíceps'],
  ['finger', 'de dedo'],
  ['ankle', 'de tobillo'],
  ['elbow', 'de codo'],
  ['wrist', 'de muñeca'],
  ['groin', 'de ingle'],
  ['thumb', 'de pulgar'],
  ['thigh', 'de muslo'],
  ['chest', 'de pecho'],
  ['glute', 'de glúteo'],
  ['heel', 'de talón'],
  ['quad', 'de cuádriceps'],
  ['knee', 'de rodilla'],
  ['neck', 'de cuello'],
  ['back', 'de espalda'],
  ['calf', 'de pantorrilla'],
  ['foot', 'de pie'],
  ['head', 'de cabeza'],
  ['hand', 'de mano'],
  ['shin', 'de espinilla'],
  ['nose', 'de nariz'],
  ['ribs', 'de costillas'],
  ['rib', 'de costilla'],
  ['jaw', 'de mandíbula'],
  ['eye', 'de ojo'],
  ['hip', 'de cadera'],
  ['toe', 'de dedo del pie'],
  ['leg', 'de pierna'],
  ['arm', 'de brazo'],
  ['lat', 'de dorsal'],
]

export function injuryReason(raw: string | null | undefined): InjuryReason {
  const text = String(raw ?? '')
    .replace(/^injury\/illness\s*-\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!/[a-z]/i.test(text)) return { kind: 'none' }
  if (/g[\s-]?league|two-way|on assignment/i.test(text)) return { kind: 'gLeague' }
  if (/not with team/i.test(text)) return { kind: 'notWithTeam' }
  if (/personal|bereavement|paternity|family/i.test(text)) return { kind: 'personal' }
  if (/^(rest|load management)$/i.test(text)) return { kind: 'rest' }
  if (/unrevealed|undisclosed|not specified|unspecified/i.test(text)) return { kind: 'undisclosed' }
  if (/illness|flu\b|sick/i.test(text)) return { kind: 'illness' }
  if (/concussion/i.test(text)) return { kind: 'concussion' }

  // "Knee - ACL" is a knee; the ligament is not a word this page needs.
  const words = text.split(/\s+-\s+|;|\(/)[0]!.trim().toLowerCase().replace(/\bachilles\b/g, 'Achilles')
  // A sentence, a code or a coach's decision is not a body part. Say nothing rather than print it.
  if (words.length < 3 || words.length > 40 || !/^[a-z][a-z' /-]*$/i.test(words)) return { kind: 'none' }
  if (/coach|decision|trade|suspen/i.test(words)) return { kind: 'none' }
  const part = PARTS.find(([en]) => new RegExp(`\\b${en}\\b`, 'i').test(words))?.[1] ?? null
  return { kind: 'injury', words, part, upkeep: /management|maintenance|recovery|conditioning/.test(words) }
}

/** Words that already say what is wrong, so "injury" is not added after them. */
const CONDITION =
  /(sprain|strain|tear|fracture|contusion|bruise|laceration|dislocation|soreness|tightness|inflammation|spasms?|swelling|irritation|tend[io]n(?:itis|opathy)|surgery|impingement|rupture|injury|stinger|cramps?)$/
const NO_ARTICLE = /(soreness|tightness|inflammation|spasms|swelling|irritation|tend[io]n(?:itis|opathy)|impingement|cramps)$/

/** " with a neck injury", " after right knee surgery", or "" when there is nothing to say. */
export function reasonInEnglish(reason: InjuryReason): string {
  switch (reason.kind) {
    case 'none':
      return ''
    case 'gLeague':
      return ' because he is with the club’s G League team'
    case 'notWithTeam':
      return ' because he is not with the team'
    case 'personal':
      return ' for personal reasons'
    case 'rest':
      return ' to rest'
    case 'illness':
      return ' with an illness'
    case 'concussion':
      return ' with a concussion'
    case 'undisclosed':
      return ' with an injury the team has not described'
    default: {
      const { words } = reason
      if (reason.upkeep) return ` for ${words}`
      if (/surgery$/.test(words)) return ` after ${words}`
      const said = CONDITION.test(words) ? words : `${words} injury`
      return NO_ARTICLE.test(said) ? ` with ${said}` : ` with ${/^[aeiou]/i.test(said) ? 'an' : 'a'} ${said}`
    }
  }
}

/** " por una lesión de cuello", or "" when the reason has no Spanish words here. */
export function reasonInSpanish(reason: InjuryReason): string {
  switch (reason.kind) {
    case 'gLeague':
      return ' porque está con el equipo de la G League'
    case 'notWithTeam':
      return ' porque no está con el equipo'
    case 'personal':
      return ' por motivos personales'
    case 'rest':
      return ' por descanso'
    case 'illness':
      return ' por enfermedad'
    case 'concussion':
      return ' por una conmoción cerebral'
    case 'undisclosed':
      return ' por una lesión que el equipo no ha descrito'
    case 'injury':
      return reason.part ? ` por una lesión ${reason.part}` : ''
    default:
      return ''
  }
}

/** The word or two after a status in a list: "Questionable, oblique". Null when there is none. */
export function shortReason(reason: InjuryReason): { en: string | null; es: string | null } {
  switch (reason.kind) {
    case 'injury':
      return { en: reason.words, es: reason.part ? reason.part.replace(/^(?:de|en la) /, '') : null }
    case 'illness':
      return { en: 'illness', es: 'enfermedad' }
    case 'concussion':
      return { en: 'concussion', es: 'conmoción' }
    case 'personal':
      return { en: 'personal reasons', es: 'motivos personales' }
    case 'rest':
      return { en: 'rest', es: 'descanso' }
    default:
      return { en: null, es: null }
  }
}
