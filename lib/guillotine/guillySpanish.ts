/**
 * Spanish for the Guilly Chop page and War Room, keyed by the English it replaces.
 *
 * WHY ENGLISH-KEYED. These screens were written with their English in place, and almost none of it was translated
 * (2026-12-20 audit). Keying by the English string means a label that is missing here still shows, in English,
 * rather than as a raw key; and the English a test or a reader sees in the component is the English on screen.
 *
 * WHAT IS NOT HERE YET: the sentences the board model writes with names and numbers in them (the hero headline,
 * "Pass X to get above the chop line"), and the rules page. They still show in English.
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
  'points over the chop line': 'puntos sobre el corte',
  'points under the chop line': 'puntos bajo el corte',
}

/** The Spanish for an English label, or the English itself when there is none (or the language is not Spanish). */
export function guillyText(language: string | null | undefined, english: string): string {
  return language === 'es' ? GUILLY_ES[english] ?? english : english
}
