import { defineMessages } from '@/lib/i18n/messages'
import type { LeagueRecordKey } from './leagueRecords'

/**
 * Record Book › League Records and Rivalries: the words. A catalog (lib/i18n/messages.ts) rather
 * than the hub's English-to-Spanish table, because most of these are sentences with a manager's name
 * in them, and a name must pass through untranslated.
 */
export const leagueRecordsMessages = defineMessages({
  en: {
    recordLabel: (key: LeagueRecordKey): string =>
      ({
        highestWeek: 'Highest week',
        lowestWeek: 'Lowest week',
        biggestBlowout: 'Biggest blowout',
        closestGame: 'Closest game',
        longestWinStreak: 'Longest win streak',
        longestLossStreak: 'Longest losing streak',
        mostSeasonPoints: 'Most points in a season',
        bestSeasonAvg: 'Best season average',
      })[key],
    // Non-breaking spaces, so "2026 Wk 6" never splits across lines.
    weekOf: (season: string, week: number): string => `${season} Wk ${week}`,
    overLoser: (loser: string, when: string): string => `over ${loser} · ${when}`,
    marginValue: (points: string): string => `by ${points}`,
    streakSpan: (from: string, to: string, active: boolean): string => `${from} to ${to}${active ? ' · still going' : ''}`,
    streakValue: (n: number): string => `${n} in a row`,
    // Weeks, not games: the count is the weeks a manager scored in, which is what both season records are over.
    seasonWeeks: (season: string, weeks: number): string => `${season} · ${weeks} ${weeks === 1 ? 'week' : 'weeks'}`,
    you: (name: string): string => `${name} (you)`,
    recordsSource: (games: number, seasons: number): string =>
      `From ${games} ${games === 1 ? 'game' : 'games'} across ${seasons} ${seasons === 1 ? 'season' : 'seasons'}.`,
    recordsMissing: (n: number): string =>
      n === 1 ? '1 week or season could not be read and is left out.' : `${n} weeks or seasons could not be read and are left out.`,
    loading: 'Loading',
    loadingFirst: 'The first load reads every week of every season, so it can take a moment.',
    noGames: 'No head-to-head games are saved for this league yet.',
    failed: 'This could not be loaded just now.',
    retry: 'Try again',
    manager: 'Manager',
    versus: 'Versus',
    needTwo: 'A rivalry needs at least two managers.',
    leads: (a: string, b: string, record: string): string => `${a} leads ${b} ${record}.`,
    trails: (a: string, b: string, record: string): string => `${a} trails ${b} ${record}.`,
    tied: (a: string, b: string, record: string): string => `${a} and ${b} are tied ${record}.`,
    neverMet: (a: string, b: string): string => `${a} and ${b} have not played each other in a saved game.`,
    rowGames: 'Games played',
    rowMargin: 'Average margin',
    rowClosest: 'Closest game',
    marginFor: (name: string, points: string): string => `${name} by ${points}`,
    marginEven: 'Even',
    closestWon: (when: string, name: string, points: string): string => `${when} · ${name} by ${points}`,
    closestTie: (when: string): string => `${when} · tie`,
    share: 'Share as image',
    sharing: 'Making the image…',
    shared: 'Shared.',
    downloaded: 'Image saved.',
    shareFailed: 'The image could not be made. Try again.',
    shareTitle: (a: string, b: string): string => `${a} vs ${b}, all-time`,
  },
  es: {
    recordLabel: (key) =>
      ({
        highestWeek: 'Semana más alta',
        lowestWeek: 'Semana más baja',
        biggestBlowout: 'Mayor paliza',
        closestGame: 'Partido más cerrado',
        longestWinStreak: 'Racha de victorias más larga',
        longestLossStreak: 'Racha de derrotas más larga',
        mostSeasonPoints: 'Más puntos en una temporada',
        bestSeasonAvg: 'Mejor promedio de temporada',
      })[key],
    weekOf: (season, week) => `${season} Sem ${week}`,
    overLoser: (loser, when) => `a ${loser} · ${when}`,
    marginValue: (points) => `por ${points}`,
    streakSpan: (from, to, active) => `${from} a ${to}${active ? ' · sigue viva' : ''}`,
    streakValue: (n) => `${n} seguidas`,
    seasonWeeks: (season, weeks) => `${season} · ${weeks} ${weeks === 1 ? 'semana' : 'semanas'}`,
    you: (name) => `${name} (tú)`,
    recordsSource: (games, seasons) =>
      `De ${games} ${games === 1 ? 'partido' : 'partidos'} en ${seasons} ${seasons === 1 ? 'temporada' : 'temporadas'}.`,
    recordsMissing: (n) =>
      n === 1 ? 'No se pudo leer 1 semana o temporada, y queda fuera.' : `No se pudieron leer ${n} semanas o temporadas, y quedan fuera.`,
    loading: 'Cargando',
    loadingFirst: 'La primera carga lee cada semana de cada temporada, así que puede tardar un momento.',
    noGames: 'Esta liga aún no tiene partidos directos guardados.',
    failed: 'No se pudo cargar en este momento.',
    retry: 'Reintentar',
    manager: 'Mánager',
    versus: 'Contra',
    needTwo: 'Una rivalidad necesita al menos dos mánagers.',
    leads: (a, b, record) => `${a} supera a ${b} ${record}.`,
    trails: (a, b, record) => `${a} va por detrás de ${b} ${record}.`,
    tied: (a, b, record) => `${a} y ${b} están empatados ${record}.`,
    neverMet: (a, b) => `${a} y ${b} no se han enfrentado en un partido guardado.`,
    rowGames: 'Partidos jugados',
    rowMargin: 'Margen promedio',
    rowClosest: 'Partido más cerrado',
    marginFor: (name, points) => `${name} por ${points}`,
    marginEven: 'Parejo',
    closestWon: (when, name, points) => `${when} · ${name} por ${points}`,
    closestTie: (when) => `${when} · empate`,
    share: 'Compartir como imagen',
    sharing: 'Creando la imagen…',
    shared: 'Compartido.',
    downloaded: 'Imagen guardada.',
    shareFailed: 'No se pudo crear la imagen. Inténtalo de nuevo.',
    shareTitle: (a, b) => `${a} vs ${b}, histórico`,
  },
})
