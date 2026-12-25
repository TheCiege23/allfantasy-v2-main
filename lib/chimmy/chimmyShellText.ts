/**
 * Lines the older Chimmy tab receives already written in English — stock replies, errors, incoming-trade
 * notes, the live matchup — in the reader's language. PURE and client-safe. A line none of these know is
 * shown as it came: Chimmy's own answers go through here too, and must come out untouched.
 */
import { chimmyNoteText } from '@/lib/chimmy/chimmyNoteText'
import { chimmyLabelEs } from '@/lib/chimmy/chimmyShellLabels'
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

/** A value in a category line; "unqualified" is a rate stat below the league's minimum. */
const VALUE = String.raw`(-?[\d.]+|unqualified)`
const valueText = (v: string) => (v === 'unqualified' ? 'sin el mínimo' : v)
/** "Yahoo stat 12": a category the provider only numbers. A named one is the league's own word for it. */
const categoryName = (label: string) => label.replace(/^(Yahoo|ESPN|Fantrax) stat (.+)$/, 'Estadística $2 de $1')

/** A head-to-head category league. */
const CATEGORY_LINES: Rule[] = [
  [/^CATEGORY FANTASY MATCHUP — (.+) \(([A-Z]+)\), season (\d+), week (\d+)\.$/, (league, sport, season, week) =>
    `ENFRENTAMIENTO POR CATEGORÍAS — ${league} (${sport}), temporada ${season}, semana ${week}.`],
  [/^(YAHOO|ESPN|FANTRAX) CATEGORY MATCHUP — (.+) \(([A-Z]+)\), season (\d+), week (\d+)\.$/, (provider, league, sport, season, week) =>
    `ENFRENTAMIENTO POR CATEGORÍAS EN ${provider} — ${league} (${sport}), temporada ${season}, semana ${week}.`],
  [/^Stored (\S+) category snapshot computed (\S+)\.$/, (status, iso) => `${status === 'final' ? 'Resultado final, calculado' : 'Categorías actualizadas'}: ${when(iso)}.`],
  [/^Stored \S+ category snapshot\. Its refresh time is not recorded; .+$/, () => 'No sabemos cuándo se actualizaron estas categorías, así que pueden no estar al día.'],
  [/^This category snapshot has not refreshed in over 15 minutes\. .+$/, () => 'Estas categorías llevan más de 15 minutos sin actualizarse: pueden no estar al día.'],
  [new RegExp(`^(.+): you ${VALUE}, opponent ${VALUE}\\.$`), (label, you, them) => `${categoryName(label)}: tú ${valueText(you)}, rival ${valueText(them)}.`],
  [/^Provider totals last fetched (\S+)\.$/, (iso) => `Totales actualizados: ${when(iso)}.`],
  [/^No provider refresh time is recorded\.$/, () => 'No sabemos cuándo se actualizaron estos totales.'],
  [/^These category totals may be stale; they are not a real-time update\.$/, () => 'Estos totales pueden no estar al día.'],
  [/^Source: .*?(Yahoo|ESPN|Fantrax) .+\. Stat (?:keys|IDs) are .+$/, (provider) =>
    `Fuente: ${provider}. Son los totales de cada categoría: no dicen quién va ganando cada una y no son puntos fantasy.`],
  [/^Source: native redraft category matchup snapshot\. .+$/, () =>
    'Fuente: el enfrentamiento por categorías guardado en AllFantasy. Cada categoría se gana según las reglas de tu liga; estos números no son puntos fantasy.'],
  [/^No current category matchup snapshot is stored for your team in (.+)\. Do not infer .+$/, (league) => `Todavía no hay categorías guardadas para tu equipo en ${league}.`],
  [/^No claimed native roster is on file for you in (.+); category matchup data cannot be shown\.$/, (league) => `No tienes un equipo en ${league}, así que no hay categorías que mostrar.`],
  [/^No current scoring week is recorded for (.+); no category matchup is asserted\.$/, (league) => `Todavía no hay una semana en curso en ${league}.`],
  [/^(.+) uses category scoring, but the connected MFL .+$/, (league) =>
    `${league} puntúa por categorías, pero MFL solo nos da los puntos de cada equipo, no los totales por categoría, así que no podemos mostrar el resultado.`],
  [/^(.+) uses category scoring, but the connected Fleaflicker .+$/, (league) =>
    `${league} puntúa por categorías, pero el marcador semanal de Fleaflicker no trae los totales por categoría de cada enfrentamiento.`],
  [/^(.+) uses category scoring\. Verified provider category totals .+$/, (league) =>
    `${league} puntúa por categorías, y esta conexión no nos da los totales de cada una, así que no mostramos un resultado.`],
  [/^No current (\S+) category pairing is verified for your roster in (.+)\.$/, (provider, league) => `No encontramos en ${provider} tu enfrentamiento de esta semana en ${league}.`],
  [/^No verified (\S+) category totals are stored for your current (?:matchup in (.+); no 0–0 result is inferred|pairing in (.+))\.$/, (provider, a, b) =>
    `Todavía no tenemos de ${provider} los totales por categoría de tu enfrentamiento en ${a ?? b}.`],
]

/** A rotisserie league has a table, not a matchup. */
const ROTO_LINES: Rule[] = [
  [/^(?:IMPORTED )?ROTISSERIE STANDINGS — (.+) \(([A-Z]+)\), season (\d+)\.$/, (league, sport, season) => `CLASIFICACIÓN ROTISSERIE — ${league} (${sport}), temporada ${season}.`],
  [/^Your stored rank: (\d+); (\d+) teams have stored standings; (-?[\d.]+) category rank points\.$/, (rank, teams, pts) => `Tu puesto: ${rank} de ${teams} equipos, con ${pts} puntos por categorías.`],
  [/^Your stored rank: (\d+) of (\d+) ranked teams\.$/, (rank, teams) => `Tu puesto: ${rank} de ${teams} equipos.`],
  [/^(?:League standings|Standings) last updated (\S+)\.$/, (iso) => `Clasificación actualizada: ${when(iso)}.`],
  [/^No (?:standings )?refresh time is recorded\.$/, () => 'No sabemos cuándo se actualizó esta clasificación.'],
  [/^These standings may be stale; they are not a live category update\.$/, () => 'Esta clasificación puede no estar al día.'],
  [/^(\d+)\. (.+?)(?: — (-?[\d.]+) category rank points)?( \(you\))?\.$/, (rank, team, pts, you) =>
    `${rank}. ${team === 'Unnamed team' ? 'Equipo sin nombre' : team}${pts ? ` — ${pts} puntos por categorías` : ''}${you ? ' (tú)' : ''}.`],
  [/^Fleaflicker season category values fetched (\S+): (.+)\.$/, (iso, values) =>
    `Valores de la temporada en Fleaflicker (${when(iso)}): ${values.replace(/ \(rank (\d+)\)(?=;|$)/g, ' (puesto $1)')}.`],
  [/^These are season-to-date rotisserie stat values, not weekly matchup totals\.$/, () => 'Son valores de toda la temporada, no de esta semana.'],
  [/^Current Fleaflicker roto category values could not be verified from the provider\.$/, () => 'No pudimos confirmar con Fleaflicker los valores por categoría.'],
  [/^Source: stored native fantasy standings\. .+$/, () =>
    'Fuente: la clasificación guardada en AllFantasy. Los puntos suman tu puesto en cada categoría, y solo cuentan las semanas ya cerradas.'],
  [/^Source: stored (.+) imported league standings\. .+$/, (provider) =>
    `Fuente: la clasificación importada de ${provider === 'PROVIDER' ? 'tu liga' : provider}. Aquí solo está el puesto, no los totales por categoría.`],
  [/^No claimed native roster is on file for you in (.+); rotisserie rank cannot be attributed safely\.$/, (league) => `No tienes un equipo en ${league}, así que no hay un puesto que mostrar.`],
  [/^No finalized rotisserie category period is stored for (.+); .+$/, (league) => `Todavía no hay semanas cerradas en la clasificación de ${league}.`],
  [/^No verified season-to-date rotisserie rank is stored for your roster in (.+)\. Do not infer .+$/, (league) => `Todavía no tenemos tu puesto en ${league}.`],
  [/^Your team is not uniquely claimed in (.+); a rotisserie rank cannot be attributed\.$/, (league) => `No sabemos cuál es tu equipo en ${league}, así que no podemos mostrar tu puesto.`],
  [/^No played provider standings with verified ranks are stored for (.+); .+$/, (league) => `Todavía no hay una clasificación con semanas jugadas en ${league}.`],
  [/^Your provider standings rank is not stored for (.+)\.$/, (league) => `Todavía no tenemos tu puesto en ${league}.`],
]

/**
 * The live matchup's lines (`buildLiveFantasyMatchupContext`): points, elimination, category and rotisserie. The server writes them
 * for the model as well, so some of the English gives orders ("do not call this real-time"); a reader is
 * told what it means instead.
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
  ...CATEGORY_LINES,
  ...ROTO_LINES,
  // After the two above, whose own source lines this one would take.
  [/^Source: (.+?)( and .+ per-player fantasy scores)?\.$/, (source, players) =>
    `Fuente: ${source === 'AllFantasy week board' ? 'el marcador semanal de AllFantasy' : source.replace(/^(\S+) authorized current-week scoreboard$/, 'el marcador de esta semana en $1')}${players ? ', con los puntos de cada jugador' : ''}.`],
  [/^These are points already reported under this league's scoring, .+$/, () => 'Son puntos ya anotados con la puntuación de tu liga, no una proyección. Pueden cambiar con las jugadas y las correcciones de estadísticas.'],
  [/^No current matchup is on file for (.+)\. Do not infer a score from the schedule\.$/, (league) => `No hay un enfrentamiento actual en ${league}.`],
  [/^The selected league could not be read\. .+$/, () => 'No pudimos leer esta liga.'],
]

export function liveMatchupText(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  return english.split('\n').map((line) => byRule(MATCHUP_LINES, line) ?? line).join('\n')
}
