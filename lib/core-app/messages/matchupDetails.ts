import { defineMessages } from '@/lib/i18n/messages'

/** Injured reserve, taxi and the history against one manager (components/core-app/screens/MatchupDetails.tsx). */
export const matchupDetailsMessages = defineMessages({
  en: {
    reserveTitle: 'Injured reserve',
    reserveNote: 'Current rosters. These players don’t score.',
    taxiTitle: 'Taxi squad',
    taxiCount: (n: number) => `${n} ${n === 1 ? 'player' : 'players'}`,
    slotsUsed: (used: number, of: number) => `${used} of ${of} used`,
    nobody: 'Nobody here',
    unknownPlayer: (id: string) => `Player ${id}`,
    you: 'Your team',
    opponent: 'Opponent',

    statusIR: 'Injured reserve',
    statusOUT: 'Out',
    statusD: 'Doubtful',
    statusQ: 'Questionable',
    statusGTD: 'Game-time decision',
    statusDTD: 'Day to day',
    statusPUP: 'PUP list',
    statusNFI: 'NFI list',
    statusSUS: 'Suspended',

    seriesNone: 'You two have no scored games on file before this week.',
    leadUp: 'You lead the series',
    leadDown: 'They lead the series',
    leadEven: 'The series is even',
    ties: (n: number) => `${n} ${n === 1 ? 'tie' : 'ties'}`,
    streakW: (n: number) => (n === 1 ? 'You won the last one' : `You’ve won ${n} in a row`),
    streakL: (n: number) => (n === 1 ? 'They won the last one' : `They’ve won ${n} in a row`),
    streakT: 'You tied the last one',
    average: 'Average score',
    thisSeason: 'This season',
    week: (n: number) => `Week ${n}`,
    playoffs: 'Playoffs',
    won: 'Won',
    lost: 'Lost',
    tied: 'Tied',
    older: (n: number) => (n === 1 ? 'Show 1 earlier season' : `Show ${n} earlier seasons`),
    seriesBasis: (seasons: string) => `Seasons on file: ${seasons}. Your score is first. The week on screen isn’t counted.`,

    defenseKey: 'DEF ranks NFL teams by fantasy points allowed per game to each position before this week. #1 allows the fewest. Green marks a favorable matchup, red a tough one.',
  },
  es: {
    reserveTitle: 'Reserva de lesionados',
    reserveNote: 'Plantillas actuales. Estos jugadores no suman puntos.',
    taxiTitle: 'Taxi squad',
    taxiCount: (n: number) => `${n} ${n === 1 ? 'jugador' : 'jugadores'}`,
    slotsUsed: (used: number, of: number) => `${used} de ${of} en uso`,
    nobody: 'Nadie aquí',
    unknownPlayer: (id: string) => `Jugador ${id}`,
    you: 'Tu equipo',
    opponent: 'Rival',

    statusIR: 'Reserva de lesionados',
    statusOUT: 'Fuera',
    statusD: 'Poco probable',
    statusQ: 'Dudoso',
    statusGTD: 'Se decide al inicio',
    statusDTD: 'Día a día',
    statusPUP: 'Lista PUP',
    statusNFI: 'Lista NFI',
    statusSUS: 'Suspendido',

    seriesNone: 'No tienen partidos con puntaje registrado antes de esta semana.',
    leadUp: 'Vas arriba en la serie',
    leadDown: 'Ellos van arriba en la serie',
    leadEven: 'La serie está empatada',
    ties: (n: number) => `${n} ${n === 1 ? 'empate' : 'empates'}`,
    streakW: (n: number) => (n === 1 ? 'Ganaste el último' : `Llevas ${n} victorias seguidas`),
    streakL: (n: number) => (n === 1 ? 'Ellos ganaron el último' : `Ellos llevan ${n} victorias seguidas`),
    streakT: 'Empataron el último',
    average: 'Puntaje promedio',
    thisSeason: 'Esta temporada',
    week: (n: number) => `Semana ${n}`,
    playoffs: 'Playoffs',
    won: 'Ganaste',
    lost: 'Perdiste',
    tied: 'Empate',
    older: (n: number) => (n === 1 ? 'Ver 1 temporada anterior' : `Ver ${n} temporadas anteriores`),
    seriesBasis: (seasons: string) => `Temporadas registradas: ${seasons}. Tu puntaje va primero. La semana en pantalla no cuenta.`,

    defenseKey: 'DEF ordena a los equipos de la NFL por los puntos de fantasy que permiten por partido a cada posición antes de esta semana. El #1 permite menos. Verde es un cruce favorable; rojo, uno difícil.',
  },
})

type Copy = typeof matchupDetailsMessages.en

/** A designation in the reader's language. A word we do not know is shown as the feed wrote it. */
export function statusLabel(status: string, code: string | null, m: Copy): string {
  switch (code) {
    case 'IR': return m.statusIR
    case 'OUT': return m.statusOUT
    case 'D': return m.statusD
    case 'Q': return m.statusQ
    case 'GTD': return m.statusGTD
    case 'DTD': return m.statusDTD
    case 'PUP': return m.statusPUP
    case 'NFI': return m.statusNFI
    case 'SUS': return m.statusSUS
    default: return status
  }
}
