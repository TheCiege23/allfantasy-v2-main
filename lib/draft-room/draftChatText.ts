/**
 * Sentences the APP stored in the draft chat, read back in the reader's language: pick trades,
 * commissioner changes, and why Chimmy made an automatic pick. One draft room can hold readers in
 * both languages, so the row keeps its English and each reader's screen translates it.
 *
 * Each pattern below is a sentence some writer produces today, verbatim, named beside it; the tests run
 * the real writers through it. A sentence with no Spanish is shown as it was stored, whole: never half
 * of each.
 */

type Rule = [RegExp, (m: RegExpExecArray) => string]

function apply(rules: readonly Rule[], text: string): string | null {
  for (const [pattern, write] of rules) {
    const m = pattern.exec(text)
    if (m) return write(m)
  }
  return null
}

/* ── postDraftRoomEventChat.ts ────────────────────────────────────────────────────────────────── */

const EVENT_TITLE_ES: Record<string, string> = {
  'Pick trade': 'Intercambio de picks',
  'Commissioner change': 'Cambio del comisionado',
}

const teamEs = (name: string) => (name === 'A team' ? 'Un equipo' : name === 'another team' ? 'otro equipo' : name)

const EVENT_RULES: Rule[] = [
  [
    /^(.+) sent their Round (\d+) pick to (.+) for a Round (\d+) pick\.$/,
    (m) => `${teamEs(m[1]!)} envió su pick de la ronda ${m[2]} a ${teamEs(m[3]!)} por un pick de la ronda ${m[4]}.`,
  ],
  [/^Removed (.+) from pick (\S+)\.$/, (m) => `Se quitó a ${m[1]} del pick ${m[2]}.`],
  [/^Cleared pick (\S+)\.$/, (m) => `Se vació el pick ${m[1]}.`],
  [/^Replaced (.+) with (.+) at pick (\S+)\.$/, (m) => `Se cambió a ${m[1]} por ${m[2]} en el pick ${m[3]}.`],
  [/^Changed the player at pick (\S+) to (.+)\.$/, (m) => `Se cambió el jugador del pick ${m[1]}: ahora es ${m[2]}.`],
  [/^Changed the player at pick (\S+)\.$/, (m) => `Se cambió el jugador del pick ${m[1]}.`],
  [/^Put (.+?) at pick (\S+) for (.+)\.$/, (m) => `Se puso a ${m[1]} en el pick ${m[2]} para ${m[3]}.`],
  [/^Put (.+) at pick (\S+)\.$/, (m) => `Se puso a ${m[1]} en el pick ${m[2]}.`],
  [/^Filled pick (\S+)\.$/, (m) => `Se completó el pick ${m[1]}.`],
  [/^Moved pick (\S+) from (.+) to (.+)\.$/, (m) => `El pick ${m[1]} pasó de ${m[2]} a ${m[3]}.`],
  [/^Moved pick (\S+) to (.+)\.$/, (m) => `El pick ${m[1]} pasó a ${m[2]}.`],
  [/^Changed who owns pick (\S+)\.$/, (m) => `Cambió el dueño del pick ${m[1]}.`],
]

export function draftEventText<E extends { title: string; detail: string }>(event: E, language: string | null | undefined): { title: string; detail: string } {
  if (language !== 'es') return event
  return { title: EVENT_TITLE_ES[event.title] ?? event.title, detail: apply(EVENT_RULES, event.detail) ?? event.detail }
}

/* ── lib/draft-helper/RecommendationEngine.ts: `reason`, clauses joined with "; " ──────────────── */

const CLAUSE_RULES: Rule[] = [
  [/^fills critical (\S+) need$/, (m) => `cubre una necesidad urgente de ${m[1]}`],
  [/^improves (\S+) depth$/, (m) => `mejora tu profundidad en ${m[1]}`],
  [/^good value vs ADP$/, () => 'buen valor frente a su ADP'],
  [/^Superflex QB premium$/, () => 'los QB valen más en Superflex'],
  [/^2QB format premium$/, () => 'los QB valen más en ligas de 2 QB'],
  [/^bye already played$/, () => 'ya pasó su semana de descanso'],
  [/^no bye during the scoring window$/, () => 'no descansa durante las semanas que cuentan'],
  [/^(\S+) run in progress$/, (m) => `se están yendo los ${m[1]}`],
  [/^Best fit for roster and draft position$/, () => 'es quien mejor encaja en tu plantilla y en este punto del draft'],
  [/^Strong alternative if primary is taken$/, () => 'es una buena alternativa si ya eligieron al primero'],
  [/^Fallback option$/, () => 'es una opción de reserva'],
]

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "fills critical RB need; good value vs ADP" in Spanish; null when any clause is unknown. */
function clausesEs(reason: string): string | null {
  const out = reason.replace(/\.$/, '').split('; ').map((c) => apply(CLAUSE_RULES, c))
  return out.every((c): c is string => c != null) ? capital(out.join('; ')) : null
}

/* ── autopickBestAvailableSubmit.ts, SlowDraftRuntimeService.ts, autopick-expired, draftAsMeAutopick.ts ── */

const PICK_REASON_ES: Record<string, string> = {
  'First available player from your queue.': 'El primer jugador disponible de tu cola.',
  'The next available player in your queue.': 'El siguiente jugador disponible de tu cola.',
  'Best available player that preserves the frozen roster requirements.': 'El mejor jugador disponible que cumple los requisitos de plantilla de la liga.',
  'Queue empty; selected the prospect with the best draft outlook available.': 'Tu cola estaba vacía: se eligió al prospecto disponible con mejores perspectivas de draft.',
  'Queue empty; selected the best-ranked prospect available.': 'Tu cola estaba vacía: se eligió al prospecto disponible mejor clasificado.',
  'Queue empty; selected best ranked available player.': 'Tu cola estaba vacía: se eligió al jugador disponible mejor clasificado.',
  'Need-based fallback unavailable; selected best ranked available player.': 'Se eligió al jugador disponible mejor clasificado.',
  'Need-based fallback recommendation.': 'Es quien mejor cubre lo que necesita tu equipo.',
  'Draft OS recommendation.': 'Es la recomendación de Chimmy para este pick.',
}

const LIKE_ME_RULES: Rule[] = [
  [/^you usually take players about (\d+) picks before their ADP$/, (m) => `sueles elegir a los jugadores unos ${m[1]} picks antes de su ADP`],
  [/^you usually wait about (\d+) picks past ADP for value$/, (m) => `sueles esperar unos ${m[1]} picks después del ADP para buscar valor`],
  [/^you usually draft close to ADP$/, () => 'sueles elegir cerca del ADP'],
  [/^(?:and )?(\d+)% of your picks are (\S+?)s$/, (m) => `el ${m[1]}% de tus picks son ${m[2]}`],
  [/^and you draft about (\d+) years? younger than the room$/, (m) => `eliges jugadores ${years(m[1]!)} más jóvenes que el resto de la sala`],
  [/^and you draft about (\d+) years? older than the room$/, (m) => `eliges jugadores ${years(m[1]!)} mayores que el resto de la sala`],
]

const years = (n: string) => `${n === '1' ? 'cerca de 1 año' : `unos ${n} años`}`

const listEs = (parts: readonly string[]) => (parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`)

/** "Picked the way you draft: … . Your roster still needed a WR to start. Learned from 24 of your own picks in 2 past drafts (latest: Alpha)." */
function draftLikeMeEs(reason: string): string | null {
  const m =
    /^Picked the way you draft: (.+?)\.(?: Your roster still needed an? (\S+) to start\.)?(?: Learned from (\d+) of your own picks? in (\d+) past drafts?(?: \(latest: (.+)\))?\.)?$/.exec(reason)
  if (!m) return null
  const habits = m[1]!.split(', ').map((h) => apply(LIKE_ME_RULES, h))
  if (!habits.every((h): h is string => h != null)) return null
  const need = m[2] ? ` A tu plantilla aún le faltaba un titular en ${m[2]}.` : ''
  const learned = m[3]
    ? ` Lo aprendió de ${m[3] === '1' ? '1 pick tuyo' : `${m[3]} picks tuyos`} en ${m[4] === '1' ? '1 draft anterior' : `${m[4]} drafts anteriores`}${m[5] ? ` (el último: ${m[5]})` : ''}.`
    : ''
  return `Elegido como tú eliges: ${listEs(habits)}.${need}${learned}`
}

const NOT_ENOUGH = /^Draft like me needs (\d+) of your own picks from past drafts and has (\d+), so Chimmy took the best player for your roster instead\. Auto-picks and commissioner picks do not count\.$/
const CHIMMY_PICK = "Chimmy's pick for your team: "

/** Why an automatic pick was made, as `pickMetadata.autopick.reason` stores it. */
export function autoPickReasonText(reason: string, language: string | null | undefined): string {
  if (language !== 'es') return reason
  if (reason.startsWith(CHIMMY_PICK)) {
    const inner = reason.slice(CHIMMY_PICK.length)
    const why = PICK_REASON_ES[inner] ?? clausesEs(inner)
    return why ? `La elección de Chimmy para tu equipo: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : reason
  }
  const few = NOT_ENOUGH.exec(reason)
  if (few) {
    return `«Draft like me» necesita ${few[1]} picks tuyos de drafts anteriores y tiene ${few[2]}, así que Chimmy eligió al mejor jugador para tu plantilla. No cuentan los picks automáticos ni los del comisionado.`
  }
  return PICK_REASON_ES[reason] ?? draftLikeMeEs(reason) ?? clausesEs(reason) ?? reason
}

/* ── Chimmy's own notes (DraftRoomPageClient's copilot) ───────────────────────────────────────── */

/** The recommender's reason for a note; null when there is no Spanish for it, so the note leaves it out. */
export function recommendationReasonText(reason: string, language: string | null | undefined): string | null {
  return language !== 'es' ? reason : clausesEs(reason)
}

/** The scarcity line, or a tip that is one; null when there is no Spanish for it. */
export function draftTipText(tip: string, language: string | null | undefined): string | null {
  if (language !== 'es') return tip
  if (tip === 'Stay balanced with starters before depth.') return 'Mantén el equilibrio: primero titulares, luego profundidad.'
  const m = /^Positional scarcity: only (\d+) (\S+) options? remain in your visible pool\.$/.exec(tip)
  return m ? `Escasez: solo ${m[1] === '1' ? 'queda' : 'quedan'} ${m[1]} ${m[2]} en tu lista visible.` : null
}
