/**
 * Lines the older Chimmy tab receives already written in English — stock replies, errors, incoming-trade
 * notes, the live matchup — in the reader's language. PURE and client-safe. A line none of these know is
 * shown as it came: Chimmy's own answers go through here too, and must come out untouched.
 */
import { chimmyNoteText } from '@/lib/chimmy/chimmyNoteText'
import { chimmyLabelEs } from '@/lib/core-app/messages/chimmyShellLabels'
import { chimmyShellReplyMessages } from '@/lib/core-app/messages/chimmyShell'
import { gradeReasonCopy } from '@/lib/core-app/gradeReasonCopy'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { translateKnown } from '@/lib/i18n/messages'

type Rule = [RegExp, (...groups: string[]) => string]

function byRule(rules: readonly Rule[], text: string): string | null {
  for (const [pattern, say] of rules) {
    const m = pattern.exec(text)
    if (m) return say(...(m.slice(1) as string[]))
  }
  return null
}

/** A label from a fixed table: a chip, a topic, a tool. */
export function chimmyLabelText(english: string, language: string | null | undefined): string {
  return language === 'es' ? (chimmyLabelEs[english] ?? english) : english
}

/** What Chimmy remembers about you (`buildMemorySummaryLine`): "risk style: aggressive; team build: rebuilder". */
const REMEMBERED: Readonly<Record<string, string>> = {
  'risk style': 'estilo de riesgo',
  'team build': 'plan del equipo',
  'scoring preference': 'puntuación preferida',
  'league type': 'tipo de liga',
  conservative: 'conservador',
  aggressive: 'agresivo',
  balanced: 'equilibrado',
  rebuilder: 'reconstrucción',
  contender: 'ir por el título',
  half_ppr: 'medio PPR',
  ppr: 'PPR',
  non_ppr: 'sin PPR',
}

export function chimmyMemoryText(english: string, language: string | null | undefined): string {
  const said = language === 'es' ? /^Remembered preferences — (.+)\.$/.exec(english) : null
  if (!said) return english
  const facts = said[1]!.split('; ').map((fact) => fact.split(': ').map((word) => REMEMBERED[word] ?? word).join(': '))
  return `Lo que recuerdo de ti: ${facts.join('; ')}.`
}

/** The note for a trade offer that just arrived (`buildAutoEvalMessage`). Its analysis is the engine's own. */
const INCOMING = /^Incoming trade\/counter offer in (.+)$/
const INCOMING_LINES: Rule[] = [
  [INCOMING, (league) => `Te llegó una oferta de intercambio en ${league === 'your league' ? 'tu liga' : league}`],
  [/^Your grade: (.+)$/, (letter) => `Tu calificación: ${letter}`],
  [/^Not graded: (.+)$/, (why) => `Sin calificación: ${gradeReasonCopy(why, 'es')}`],
  [/^This trade hasn't been graded yet — not enough data to grade it honestly\.$/, () => 'Este intercambio aún no tiene calificación: faltan datos para darla con honestidad.'],
  [/^Verdict: (.+)$/, (verdict) => `Veredicto: ${verdict}`],
  [/^\[Open Chimmy Trade Analyzer for a deeper response\]\((.+)\)$/, (href) => `[Abrir el analizador de intercambios para ver más](${href})`],
]

const FAILED: Rule[] = [[/^Request failed \((\d+)\)$/, (status) => `No se pudo completar (${status})`]]

/** A stock reply or an error. */
export function chimmyShellText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const reply = translateKnown(chimmyShellReplyMessages, english, 'es')
  if (reply !== english) return reply
  const note = chimmyNoteText(english, 'es')
  if (note !== english) return note
  const [first] = english.split('\n')
  if (INCOMING.test(first!)) return english.split('\n').map((line) => byRule(INCOMING_LINES, line) ?? line).join('\n')
  // "Failed to load conversation: Not Found" — the HTTP reason adds nothing in either language.
  const failed = /^(Failed to [a-z ]+): /.exec(english)
  if (failed) return translateKnown(chimmyShellReplyMessages, failed[1]!, 'es')
  return byRule(FAILED, english) ?? english
}

const when = (iso: string) => {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleString(getAppIntlLocale(), { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * The live matchup's lines for a points league (`buildLiveFantasyMatchupContext`). The server writes them
 * for the model as well, so some of the English gives orders ("do not call this real-time"); a reader is
 * told what it means instead. A category or rotisserie league's lines are not here and stay as sent.
 */
const MATCHUP_LINES: Rule[] = [
  [/^FANTASY MATCHUP SCOREBOARD — (.+) \(([A-Z]+)\), season (\d+), week (\d+)\.$/, (league, sport, season, week) => `MARCADOR — ${league} (${sport}), temporada ${season}, semana ${week}.`],
  [/^Score data last updated (\S+)\.$/, (iso) => `Marcador actualizado: ${when(iso)}.`],
  [/^No score refresh time is on file; do not call this real-time\.$/, () => 'No sabemos cuándo se actualizó este marcador, así que puede no estar al día.'],
  [/^This score has not refreshed in over 15 minutes\. Treat it as stale, not a live update\.$/, () => 'Este marcador lleva más de 15 minutos sin actualizarse: puede no estar al día.'],
  [/^(FINAL|CURRENT SCORE ON FILE): your team (-?[\d.]+), (.+) (-?[\d.]+)\. (Ahead|Behind) by ([\d.]+)\.$/, (state, you, name, them, lead, by) =>
    `${state === 'FINAL' ? 'FINAL' : 'MARCADOR ACTUAL'}: tu equipo ${you}, ${name === 'opponent' ? 'tu rival' : name} ${them}. ${lead === 'Ahead' ? 'Vas ganando' : 'Vas perdiendo'} por ${by}.`],
  [/^Elimination league: your score (-?[\d.]+); cut line (-?[\d.]+|unavailable); rank (\d+|unavailable) of (\d+)\.$/, (score, cut, rank, field) =>
    `Liga de eliminación: tus puntos, ${score}; línea de corte, ${cut === 'unavailable' ? 'sin datos' : cut}; puesto ${rank === 'unavailable' ? 'sin datos' : `${rank} de ${field}`}.`],
  [/^No fantasy points are on the board for your team yet\..*$/, () => 'Tu equipo todavía no tiene puntos en el marcador.'],
  [/^(Your|Opponent) starters with reported points: (.+)\.$/, (whose, players) => `${whose === 'Your' ? 'Tus titulares' : 'Titulares del rival'} con puntos: ${players}.`],
  [/^Player contributions are withheld until the matchup board reports points\.$/, () => 'Los puntos por jugador saldrán cuando el marcador tenga puntos.'],
  [/^Individual player contributions are not on file for this matchup\..*$/, () => 'No hay puntos por jugador para este enfrentamiento; vale el marcador de arriba.'],
  [/^Player contribution rows last updated (\S+); they may lag the provider team score\.$/, (iso) => `Puntos por jugador actualizados: ${when(iso)}; pueden ir por detrás del marcador.`],
  [/^Player contributions are omitted because roster identities collided; team scores remain on file\.$/, () => 'No mostramos los puntos por jugador porque no pudimos asignar bien las plantillas; el marcador sí vale.'],
  [/^(\d+) reported player lines could not be identified safely; they are omitted, not scored as zero\.$/, (n) => (n === '1' ? 'Falta 1 jugador que no pudimos identificar; no cuenta como cero.' : `Faltan ${n} jugadores que no pudimos identificar; no cuentan como cero.`)],
  [/^Source: (.+?)( and .+ per-player fantasy scores)?\.$/, (source, players) => `Fuente: ${source === 'AllFantasy week board' ? 'el marcador semanal de AllFantasy' : source}${players ? ', con los puntos de cada jugador' : ''}.`],
  [/^These are points already reported under this league's scoring, .+$/, () => 'Son puntos ya anotados con la puntuación de tu liga, no una proyección. Pueden cambiar con las jugadas y las correcciones de estadísticas.'],
  [/^No current matchup is on file for (.+)\. Do not infer a score from the schedule\.$/, (league) => `No hay un enfrentamiento actual en ${league}.`],
  [/^The selected league could not be read\. .+$/, () => 'No pudimos leer esta liga.'],
]

export function liveMatchupText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  return english.split('\n').map((line) => byRule(MATCHUP_LINES, line) ?? line).join('\n')
}
