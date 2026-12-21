import { GUILLY_RULES_ES, GUILLY_RULES_OPTIONS_ES } from './guillyRulesSpanish'
import { guillyWarRoomEs } from './guillyWarRoomSpanish'

/**
 * Spanish for the Guilly Chop page and War Room, keyed by the English it replaces.
 *
 * WHY ENGLISH-KEYED. These screens were written with their English in place, and almost none of it was translated
 * (2026-12-20 audit). Keying by the English string means a label that is missing here still shows, in English,
 * rather than as a raw key; and the English a test or a reader sees in the component is the English on screen.
 *
 * Sentences with names and numbers in them (the hero headline, "Pass X to get above the chop line") are not in this
 * dictionary: they go through GUILLY_ES_RULES below.
 *
 * Wording follows what was already shipped in Spanish for this league type (components/guillotine/ChopUndoCard.tsx):
 * "eliminado" / "eliminación" for chopped / chop, "línea de corte" for the chop line.
 */
export const GUILLY_ES: Readonly<Record<string, string>> = {
  // Hero
  'Chance safe': 'Prob. de salvarte',
  'Your score': 'Tu puntuación',
  'Chop line': 'Línea de corte',
  'Players left': 'Jugadores por jugar',
  'Games left': 'Partidos por jugar',
  'Projected to go': 'Se proyecta que cae',
  'Next to go': 'El siguiente en caer',
  'Under the blade': 'Bajo la cuchilla',
  'Lowest right now:': 'El más bajo ahora:',
  'Chop locks in': 'La eliminación se cierra en',
  'Chop ran': 'Eliminación hecha',
  'Your week': 'Tu semana',
  You: 'Tú',
  Lowest: 'Más bajo',
  Highest: 'Más alto',
  'Sharpening the blade…': 'Afilando la cuchilla…',
  // The list
  'Who is getting chopped': 'Quién será eliminado',
  'Every team against the chop line': 'Todos los equipos frente a la línea de corte',
  'Lowest score is chopped': 'La puntuación más baja queda eliminada',
  'Lowest roto total is chopped': 'El total roto más bajo queda eliminado',
  Safe: 'A salvo',
  Danger: 'En peligro',
  'Chop zone': 'Zona de eliminación',
  'Projected chop zone': 'Zona de eliminación proyectada',
  'On the chopping block': 'En la cuerda floja',
  Bottom: 'Últimos',
  'Lowest score': 'Puntuación más baja',
  'Lowest projected': 'Proyección más baja',
  'Lowest roto total': 'Total roto más bajo',
  'Lowest scores so far': 'Puntuaciones más bajas hasta ahora',
  'Lowest roto totals': 'Totales roto más bajos',
  'No scores yet': 'Aún no hay puntuaciones',
  'Projected · no scores yet': 'Proyectado · aún no hay puntuaciones',
  'Waiting for games': 'Esperando los partidos',
  'Done for the week': 'Terminó su semana',
  'Immune this week': 'Inmune esta semana',
  'Chopped if it ended now': 'Eliminado si terminara ahora',
  'No chop this week': 'Sin eliminación esta semana',
  'Chop runs after stat corrections': 'La eliminación corre tras las correcciones de estadísticas',
  'The chop line appears once the season has started.': 'La línea de corte aparece cuando empieza la temporada.',
  'Earlier week': 'Semana anterior',
  'Later week': 'Semana siguiente',
  'This week': 'Esta semana',
  Final: 'Final',
  // Need, block, race
  'What you need': 'Lo que necesitas',
  'Already clear.': 'Ya estás a salvo.',
  'Projected to add': 'Se proyecta que sumes',
  'Projected to clear by': 'Se proyecta que pases por',
  'Projected short by': 'Se proyecta que te falten',
  'Chance you do': 'Prob. de lograrlo',
  'Safe at': 'A salvo con',
  'You have': 'Tienes',
  'See the numbers': 'Ver los números',
  'What “% safe” means': 'Qué significa “% a salvo”',
  'The chopping block': 'La cuerda floja',
  'No projection for this week, so the block is ranked by score so far.': 'No hay proyección esta semana, así que se ordena por la puntuación hasta ahora.',
  'The race around you': 'La carrera a tu alrededor',
  'To pass': 'Por alcanzar',
  'Chasing you': 'Te persigue',
  // Receipt, graveyard, bye day
  'Chop receipt': 'Recibo de la eliminación',
  'Decided by': 'Decidido por',
  Tiebreak: 'Desempate',
  'The commissioner': 'El comisionado',
  'The scores above are corrected. The chop stands.': 'Las puntuaciones de arriba están corregidas. La eliminación se mantiene.',
  Graveyard: 'Cementerio',
  'Chopped teams': 'Equipos eliminados',
  'Chopped teams, newest first': 'Equipos eliminados, del más reciente al más antiguo',
  Chopped: 'Eliminado',
  Remove: 'Quitar',
  'Bye day': 'Día de descanso',
  'No games count today.': 'Hoy no cuenta ningún partido.',
  'Try again': 'Reintentar',
  'Refreshing…': 'Actualizando…',
  // Refresh banner
  'We could not refresh the scores.': 'No pudimos actualizar las puntuaciones.',
  'Showing the last scores we loaded.': 'Mostramos las últimas puntuaciones cargadas.',
  // War Room
  'Guilly War Room': 'Sala de guerra Guilly',
  'Your chop risk': 'Tu riesgo de eliminación',
  'This league': 'Esta liga',
  'Weekly survival plan': 'Plan semanal de supervivencia',
  'Survival standings': 'Clasificación de supervivencia',
  'Ask Chimmy': 'Pregúntale a Chimmy',
  Ask: 'Preguntar',
  Analyze: 'Analizar',
  'Player you give': 'Jugador que das',
  'Player you get': 'Jugador que recibes',
  'Trades are disabled in this Guilly league.': 'Los intercambios están desactivados en esta liga Guilly.',
  'No players from chopped teams are on waivers yet.': 'Aún no hay jugadores de equipos eliminados en agentes libres.',
  safe: 'a salvo',
  'Running…': 'Analizando…',
  'No structural holes or injured starters.': 'Sin huecos en la plantilla ni titulares lesionados.',
  'No players from chopped teams yet — the target positions still apply.': 'Aún no hay jugadores de equipos eliminados; las posiciones objetivo siguen valiendo.',
  'points over the chop line': 'puntos sobre el corte',
  'points under the chop line': 'puntos bajo el corte',
  'Set lineup': 'Poner alineación',
  Waivers: 'Agentes libres',
  'My team': 'Mi equipo',
  // Small words the Chop page puts beside a number or a name
  alive: 'vivos',
  played: 'jugaron',
  chopped: 'eliminados',
  preview: '(vista previa)',
  '(you)': '(tú)',
  'You vs. the league': 'Tú contra la liga',
  'above the bottom': 'sobre el último',
  'Stat corrections after the chop': 'Correcciones de estadísticas tras la eliminación',
  'Bid on the chopped team’s players now.': 'Puja ya por los jugadores del equipo eliminado.',
  'Score so far plus the projection for the games left.': 'Puntuación hasta ahora más la proyección de los partidos que faltan.',
  'Ranked by roto total for the period: each category ranks every team still alive, best earns the most points.':
    'Ordenado por total roto del periodo: cada categoría ordena a los equipos vivos y el mejor gana más puntos.',
  'You finish above the projected line even if your players score nothing more.': 'Terminas sobre la línea proyectada aunque tus jugadores no sumen nada más.',
  'from your players left to clear the line.': 'de tus jugadores restantes para pasar la línea.',
  'We play out the rest of the week 4,000 times from each team’s score and the projection for the games it has left. It is a projection, not a promise.':
    'Jugamos el resto de la semana 4,000 veces con la puntuación de cada equipo y la proyección de los partidos que le quedan. Es una proyección, no una promesa.',
}

type Rule = readonly [RegExp, string | ((...m: string[]) => string)]

const N = '(\\d+)'
const P = '([\\d.,—-]+)'
const teams = (n: string, one: string, many: string) => (n === '1' ? one : `${n} ${many}`)

/**
 * Sentences with names and numbers in them: the board's headline and detail line
 * (lib/guillotine/survivalBoardModel.ts) and the phrases the Chop page builds itself. Each rule rewrites one
 * English sentence or fragment wherever it appears, so a detail line made of three sentences is translated
 * piece by piece and a sentence with no rule stays in English.
 *
 * ORDER MATTERS: whole-line rules first, then the fragments, then the bare "Week N" last, because the earlier
 * rules match on it.
 */
const DAY_ES: Record<string, string> = {
  Monday: 'lunes', Tuesday: 'martes', Wednesday: 'miércoles', Thursday: 'jueves', Friday: 'viernes', Saturday: 'sábado', Sunday: 'domingo',
}

/** "by Wednesday 7:00 AM ET" → "a más tardar el miércoles 7:00 AM ET". The clock time and "ET" stay as written. */
function dayTimeEs(when: string): string {
  return when
    .replace(/^by (?=Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/i, 'a más tardar el ')
    .replace(/^(?=Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/, 'el ')
    .replace(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/g, (d) => DAY_ES[d] ?? d)
}

const SHORT_DAY_ES: Record<string, string> = { Mon: 'lun', Tue: 'mar', Wed: 'mié', Thu: 'jue', Fri: 'vie', Sat: 'sáb', Sun: 'dom' }

/** One piece of the league header line (lib/guillotine/guillotineAtmosphere.ts guillotineBannerLine). */
function bannerPartEs(part: string): string {
  return part
    .replace(/^(\d+) alive$/, (_m, n) => (n === '1' ? '1 vivo' : `${n} vivos`))
    .replace(/^Chopped wk (\d+)$/, 'Eliminado en la sem. $1')
    .replace(/^Final chop$/, 'Eliminación final')
    .replace(/^wk (\d+)$/, 'sem. $1')
    .replace(/^Chop week (\d+)$/, 'Semana de eliminación $1')
    .replace(/^Last chop wk (\d+)$/, 'Última eliminación: sem. $1')
    .replace(/^First chop wk (\d+)$/, 'Primera eliminación: sem. $1')
}

const GUILLY_ES_RULES: readonly Rule[] = [
  // The league header line: "Chop week 12 · 9 alive", "16 alive · First chop wk 10", "Final chop · wk 17 · 2 alive".
  [/^(?:\d+ alive|Chopped wk \d+|Final chop|wk \d+|Chop week \d+|(?:Last|First) chop wk \d+)(?: · (?:\d+ alive|Chopped wk \d+|Final chop|wk \d+|Chop week \d+|(?:Last|First) chop wk \d+))*$/,
    (m) => m.split(' · ').map(bannerPartEs).join(' · ')],
  // The chop time on its own, under the countdown: "By Wednesday 7:00 AM ET", "Monday 12:00 PM ET", "Tue 9:00 AM ET".
  [/^(By )?(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) (\d+:\d+ [AP]M ET)$/, (_m, by, day, time) =>
    `${by ? 'A más tardar el' : 'El'} ${DAY_ES[day] ?? day} ${time}`],
  [/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d+:\d+ [AP]M ET)$/, (_m, day, time) => `${SHORT_DAY_ES[day] ?? day} ${time}`],
  // A week already chopped, told whole.
  [new RegExp(`^(Week ${N}|This week), final\\.(?: Chop line: ${P}\\.)?(?: (.+) (was|were) chopped\\.)?$`), (_m, _wk, n, line, who, verb) =>
    `${n ? `Semana ${n}` : 'Esta semana'}, final.${line ? ` Línea de corte: ${line}.` : ''}${who ? ` ${verb === 'were' ? `${who.replace(/ and /g, ' y ')} quedaron eliminados` : `${who} quedó eliminado`}.` : ''}`],
  // Headlines.
  [new RegExp(`^You were chopped in week (.+)$`), 'Te eliminaron en la semana $1'],
  [/^You were chopped$/, 'Te eliminaron'],
  [new RegExp(`^${N} teams alive$`), '$1 equipos vivos'],
  [/^Don't finish last this week$/, 'No termines último esta semana'],
  [/^You're immune this week$/, 'Eres inmune esta semana'],
  [new RegExp(`^${P} pts from safety$`), 'A $1 pts de salvarte'],
  [/^You're on the chopping block$/, 'Estás en la cuerda floja'],
  [new RegExp(`^Only ${P} above the chop line$`), 'Solo $1 sobre la línea de corte'],
  [/^Too close to the chop line$/, 'Demasiado cerca de la línea de corte'],
  [new RegExp(`^Safe by ${P}$`), 'A salvo por $1'],
  [/^You're safe$/, 'Estás a salvo'],
  [new RegExp(`^Chops start in week ${N}$`), 'Las eliminaciones empiezan en la semana $1'],
  [/^You survived on the tiebreaker$/, 'Sobreviviste por el desempate'],
  [new RegExp(`^You survived by ${P}$`), 'Sobreviviste por $1'],
  [/^Nobody was chopped$/, 'Nadie fue eliminado'],
  [/^(.+) were chopped$/, (_m, who) => `${who.replace(/ and /g, ' y ')} quedaron eliminados`],
  [/^(.+) was chopped$/, '$1 quedó eliminado'],
  // Detail sentences.
  [new RegExp(`${N} (?:team is|teams are) still alive\\. Follow the race to the last team standing\\.`), (_m, n) =>
    `${n === '1' ? 'Queda 1 equipo vivo' : `Quedan ${n} equipos vivos`}. Sigue la carrera hasta el último equipo en pie.`],
  [/No scores yet\. Nobody is chopped this week\./, 'Aún no hay puntuaciones. Nadie queda eliminado esta semana.'],
  [/No scores yet\./, 'Aún no hay puntuaciones.'],
  [new RegExp(` when week ${N} ends, so every point counts\\.`), ' cuando termine la semana $1, así que cada punto cuenta.'],
  [/ when the week ends, so every point counts\./, ' cuando termine la semana, así que cada punto cuenta.'],
  [new RegExp(`You are projected ${N}(?:st|nd|rd|th) of ${N}\\.`), 'Se proyecta que termines $1.º de $2.'],
  [/You had last week's top score, so this week's chop can't take you\./, 'Tuviste la mejor puntuación de la semana pasada, así que la eliminación de esta semana no puede alcanzarte.'],
  [new RegExp(`^Pass (.+) \\(${P}\\) to get above the chop line\\.`), 'Supera a $1 ($2) para quedar sobre la línea de corte.'],
  [/Score more to get above the chop line\./, 'Suma más puntos para quedar sobre la línea de corte.'],
  [new RegExp(`^(.+?) is ${P} behind you\\.`), '$1 está $2 detrás de ti.'],
  [/One bad night drops you into the chop zone\./, 'Una mala noche te manda a la zona de eliminación.'],
  [new RegExp(`${N} (?:team is|teams are) below you\\. Chop line: ${P}\\.`), (_m, n, line) =>
    `${n === '1' ? 'Hay 1 equipo' : `Hay ${n} equipos`} debajo de ti. Línea de corte: ${line}.`],
  [new RegExp(`Week ${N} doesn't count toward a chop\\. The lowest score in week ${N} is the first one chopped\\.`),
    'La semana $1 no cuenta para la eliminación. La puntuación más baja de la semana $2 será la primera eliminada.'],
  [new RegExp(` You have ${N} (?:player|players) left to play(?:; (.+) has ${N})?\\.$`), (_m, n, rival, theirs) =>
    ` Te ${n === '1' ? 'queda 1 jugador' : `quedan ${n} jugadores`} por jugar${rival ? `; ${rival} tiene ${theirs}` : ''}.`],
  // What gets chopped this week.
  [/No roster wipe this week/, 'Sin borrado de plantilla esta semana'],
  [new RegExp(`${N} teams lose their rosters this week`), '$1 equipos pierden su plantilla esta semana'],
  [/The lowest roto total loses its roster/, 'El total roto más bajo pierde su plantilla'],
  [/The lowest team loses its roster/, 'El equipo más bajo pierde su plantilla'],
  [/No chop this week/, 'Sin eliminación esta semana'],
  [new RegExp(`${N} teams get chopped this week`), '$1 equipos quedan eliminados esta semana'],
  [/The lowest roto total gets chopped/, 'El total roto más bajo queda eliminado'],
  [/The lowest score gets chopped/, 'La puntuación más baja queda eliminada'],
  // Phrases the Chop page builds.
  [new RegExp(`^${N} to play$`), '$1 por jugar'],
  [new RegExp(`^proj ${P}$`), 'proy. $1'],
  [new RegExp(`^\\+${P} over the line$`), '+$1 sobre la línea'],
  [new RegExp(`^${N} chopped this week$`), '$1 eliminados esta semana'],
  [new RegExp(`^\\+${P} ahead of you$`), '+$1 por delante de ti'],
  [new RegExp(`^${P} behind you$`), '$1 detrás de ti'],
  [new RegExp(`^from your ${N} (?:player|players) left to clear the line\\.$`), (_m, n) =>
    `${n === '1' ? 'de tu jugador restante' : `de tus ${n} jugadores restantes`} para pasar la línea.`],
  [new RegExp(`^has ${N} more (?:game|games) left than you$`), (_m, n) => `tiene ${teams(n, '1 partido', 'partidos')} más por jugar que tú`],
  [new RegExp(`^${N} to your ${N}$`), '$1 contra tus $2'],
  [new RegExp(`^(.+) is ${P} from climbing off the bottom\\.$`), '$1 está a $2 de salir del fondo.'],
  [/^The corrected scores would have chopped (.+)\. The chop stands\.$/, (_m, who) =>
    `Las puntuaciones corregidas habrían eliminado a ${who.replace(/ and /g, ' y ')}. La eliminación se mantiene.`],
  [/^Every claim is settled together (.+) ET, before the next game that counts\.$/, 'Todas las pujas se resuelven juntas el $1 ET, antes del próximo partido que cuenta.'],
  [new RegExp(`^Wk ${N}$`), 'Sem $1'],
  // The rules page.
  [/^1 team$/, '1 equipo'],
  [new RegExp(`^${N} teams$`), '$1 equipos'],
  [new RegExp(`^From week ${N}$`), 'Desde la semana $1'],
  [new RegExp(`^${N} teams (?:are )?left$`), 'Quedan $1 equipos'],
  [new RegExp(`^${N} left$`), 'quedan $1'],
  [/^Teams chopped each week$/, 'Equipos eliminados cada semana'],
  [/^Teams chopped each period$/, 'Equipos eliminados cada periodo'],
  [new RegExp(`^${N}% of it leaves with the chopped team\\.$`), 'El $1% se va con el equipo eliminado.'],
  [new RegExp(`^With the bye day on, the chop never waits more than ${N} hours, so it lands on the bye day\\.$`),
    'Con el día de descanso activado, la eliminación nunca espera más de $1 horas, así que cae en el día de descanso.'],
  [new RegExp(`^The last team standing is decided in week ${N}\\.$`), 'El último equipo en pie se decide en la semana $1.'],
  [new RegExp(`^The final ${N} is decided in week ${N}\\.$`), 'La final de $1 se decide en la semana $2.'],
  [/^The chop runs (.+?)(?:; waivers run (.+))?\.$/, (_m, chop, claims) =>
    `La eliminación corre ${dayTimeEs(chop)}${claims ? `; los reclamos se procesan ${dayTimeEs(claims)}` : ''}.`],
  // The pattern preview: which weeks a repeat lands on, and how many teams go.
  [/^(?:Week (\d+)|Weeks ([\d, ]+) and (\d+)): (?:no chop|(\d+) teams? chopped)\.$/, (_m, one, list, last, n) =>
    `${one ? `Semana ${one}` : `Semanas ${list} y ${last}`}: ${n == null ? 'sin eliminación' : n === '1' ? '1 equipo eliminado' : `${n} equipos eliminados`}.`],
  // The chop-night auction, described whole (lib/guillotine/chopAuction.ts describeChopAuction).
  [/^(Fixed for this season: the first chop has happened\. )?(?:(Off\. Survivors bid on the chopped team's players with blind waiver claims\.)|A live FAAB auction of the chopped team's players starts (?:right after each chop|(\d+) minutes after each chop): one player at a time, (\d+) minutes? each \(a late bid adds time\), highest bid wins\.)( Until a player's turn ends nobody can claim him on waivers; a player nobody bids on goes to waivers\. A full roster names a player to drop with its bid\. FAAB leagues only\.)?$/,
    (_m, fixed, off, delay, clock, tail) =>
      `${fixed ? 'Fijo esta temporada: la primera eliminación ya ocurrió. ' : ''}${off
        ? 'Desactivada. Los equipos que siguen vivos ofertan por los jugadores del equipo eliminado con reclamos a ciegas.'
        : `Una subasta de FAAB en vivo por los jugadores del equipo eliminado empieza ${delay ? `${delay} minutos después de cada eliminación` : 'justo después de cada eliminación'}: un jugador a la vez, ${clock === '1' ? '1 minuto' : `${clock} minutos`} cada uno (una oferta tardía suma tiempo); gana la oferta más alta.`}${tail
        ? ' Hasta que termine el turno de un jugador, nadie puede reclamarlo en agentes libres; el jugador por el que nadie oferta pasa a agentes libres. Una plantilla llena indica con su oferta a quién suelta. Solo en ligas con FAAB.'
        : ''}`],
  [/^Fixed for this season: the draft has started\. (.+)$/, 'Fijo esta temporada: el draft ya empezó. $1'],
  [new RegExp(`^${N} games$`), '$1 partidos'],
  [new RegExp(`^Week ${N} of ${N}$`), 'Semana $1 de $2'],
  [new RegExp(`^Weeks ${N}–${N}(?: of ${N})?$`), (_m, a, b, end) => `Semanas ${a}–${b}${end ? ` de ${end}` : ''}`],
  [new RegExp(`\\bWeek ${N}\\b`, 'g'), 'Semana $1'],
  [new RegExp(`\\bweek ${N}\\b`, 'g'), 'semana $1'],
  [/^This week\./, 'Esta semana.'],
]

/** Spanish for a sentence built with names or numbers, or the sentence unchanged when no rule knows it. */
export function guillySentenceEs(english: string): string {
  let out = english
  for (const [pattern, to] of GUILLY_ES_RULES) out = out.replace(pattern, to as never)
  return out
}

/**
 * The Spanish for an English label or sentence, or the English itself when there is none (or the language is not
 * Spanish). A fixed label comes from the dictionary; anything else goes through the sentence rules.
 */
export function guillyText(language: string | null | undefined, english: string): string {
  if (language !== 'es') return english
  return GUILLY_ES[english] ?? GUILLY_RULES_ES[english] ?? GUILLY_RULES_OPTIONS_ES[english] ?? guillyWarRoomEs(english) ?? guillySentenceEs(english)
}
