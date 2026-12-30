import { defineMessages } from '@/lib/i18n/messages'

/**
 * "Your career here" — /core/career inside one league (components/core-app/screens/LeagueCareer.tsx).
 * The reasons a section is empty and the trade awards are written by lib/core-app/leagueCareer.ts and
 * live in leagueCareerFacts.ts.
 */
const c = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const leagueCareerPageMessages = defineMessages({
  en: {
    title: 'Your career here',
    acrossAll: 'Your career across every league →',
    acrossShort: 'Across every league →',
    since: (season: number) => `Every season you have played in this league, since ${season}.`,

    seasons: (n: number): string => (n === 1 ? 'Season' : 'Seasons'),
    allTimeRecord: 'All-time record',
    completedGames: (n: number) => `${n} completed games`,
    winRate: 'Win rate',
    rateNone: 'no completed games',
    rateHigh: 'well above .500',
    rateWinning: 'a winning record',
    rateEven: 'about even',
    rateLow: 'below .500',
    points: 'Points scored',
    perGame: (points: string) => `${points} per game`,
    perWeek: (points: string) => `${points} per week`,
    noTitles:
      "Titles and playoff runs are not shown here: this league's stored history records fixtures and scores, not which weeks were playoffs, and guessing that from week numbers would invent the one number people quote.",
    askLeague: (league: string) => `Ask Chimmy about ${league}`,

    tradeGrade: 'Career trade grade',
    tradeGradeNote: 'Graded on realised value per season — what each side of your trades actually went on to do.',
    waiverGrade: 'Career waiver grade',
    waiverGradeNote:
      "Claim value against this league's own median winning bid, on the same bands as the trade grade.",
    journey: 'Your trading journey',
    marketHistory: 'League market history',
    realised: 'realised value',
    bestTrade: 'Best trade',
    toughestTrade: 'Toughest trade',
    hindsight: 'with hindsight',
    allTrades: 'All completed trades',
    withPartner: (name: string) => `with ${name}`,
    week: (n: number) => `Week ${n}`,
    chartLabel: (value: string) => `Cumulative trade value ending at ${value}`,
    chartNote: 'Value after every completed deal',
    versus: (name: string) => `vs ${name}`,
    received: 'Received',
    sent: 'Sent',
    noAssets: 'No assets listed',
    gradeChange: (from: string, to: string) => `Grade ${from} → ${to}`,
    gradeWaits: 'No final grade until the picks are used',

    seasonBySeason: 'Season by season',
    barsNote: 'Bar height is win rate',
    rival: 'Toughest rival',
    rivalNote: (meetings: number, losses: number, margin: string) =>
      `${c(meetings, 'meeting', 'meetings')}, and they have beaten you ${c(losses, 'time', 'times')} — more than anyone else in this league. Average margin ${margin} to you.`,
    noRival:
      'You have not played anyone in this league twice yet, so there is no rivalry to name — one result is a game, not a pattern.',

    // Leagues that never pair teams
    weeklySince: (elimination: boolean, season: number) =>
      `${elimination ? 'A Guilly league' : 'A league scored against the whole field'}, so every week is your score against everyone still playing — since ${season}.`,
    weekShort: (n: number | null) => `Wk ${n}`,
    weeksSurvived: (n: number) => `${n === 1 ? 'Week' : 'Weeks'} survived`,
    choppedAfter: 'Chopped after',
    stillAliveIn: (season: number) => `still alive in ${season}`,
    weeksPlayedIn: (season: number, weeks: number) => `${season} · ${c(weeks, 'week', 'weeks')} played`,
    weeksPlayed: (n: number): string => (n === 1 ? 'Week played' : 'Weeks played'),
    averageFinish: 'Average weekly finish',
    ofTeams: (n: number) => `of up to ${n} teams`,
    topScores: (n: number): string => (n === 1 ? 'Top score' : 'Top scores'),
    topScoresNote: 'weeks you outscored everyone',
    noRecord:
      'No win-loss record or rival here: this league never pairs teams, so there is no opponent to count. Finishes rank your score among the teams that scored that week; a week before it is final is not counted.',
    finishNote: 'Finish is your weekly rank against the field',
    weeklyLine: (weeks: number, finish: string, field: number) =>
      `${c(weeks, 'week', 'weeks')} · avg finish ${finish} of ${field}`,
    best: (finish: number) => `Best #${finish}`,
    topCount: (n: number) => `${n} top ${n === 1 ? 'score' : 'scores'}`,
    lowCount: (n: number) => `${n} lowest ${n === 1 ? 'score' : 'scores'}`,
    chopped: (week: number) => `chopped after week ${week}`,
    stillAlive: 'still alive',
  },
  es: {
    title: 'Tu trayectoria aquí',
    acrossAll: 'Tu trayectoria en todas las ligas →',
    acrossShort: 'En todas las ligas →',
    since: (season) => `Todas las temporadas que has jugado en esta liga, desde ${season}.`,

    seasons: (n) => (n === 1 ? 'Temporada' : 'Temporadas'),
    allTimeRecord: 'Récord histórico',
    completedGames: (n) => c(n, 'partido terminado', 'partidos terminados'),
    winRate: '% de victorias',
    rateNone: 'sin partidos terminados',
    rateHigh: 'muy por encima de .500',
    rateWinning: 'un récord ganador',
    rateEven: 'más o menos parejo',
    rateLow: 'por debajo de .500',
    points: 'Puntos anotados',
    perGame: (points) => `${points} por partido`,
    perWeek: (points) => `${points} por semana`,
    noTitles:
      'Aquí no mostramos títulos ni playoffs: el historial guardado de esta liga tiene partidos y resultados, pero no dice qué semanas fueron de playoffs. Adivinarlo por el número de semana sería inventar el dato que todos citan.',
    askLeague: (league) => `Pregúntale a Chimmy sobre ${league}`,

    tradeGrade: 'Nota de intercambios',
    tradeGradeNote:
      'Se calcula con el valor real por temporada: lo que de verdad aportó cada parte de tus intercambios.',
    waiverGrade: 'Nota de reclamos',
    waiverGradeNote:
      'El valor de tus reclamos frente a la oferta ganadora mediana de esta liga, con la misma escala que la nota de intercambios.',
    journey: 'Tu trayectoria de intercambios',
    marketHistory: 'Mercado de la liga',
    realised: 'valor real',
    bestTrade: 'Mejor intercambio',
    toughestTrade: 'Peor intercambio',
    hindsight: 'visto hoy',
    allTrades: 'Todos los intercambios completados',
    withPartner: (name) => `con ${name}`,
    week: (n) => `Semana ${n}`,
    chartLabel: (value) => `Valor acumulado de tus intercambios: termina en ${value}`,
    chartNote: 'Valor después de cada intercambio',
    versus: (name) => `con ${name}`,
    received: 'Recibiste',
    sent: 'Diste',
    noAssets: 'Sin detalle',
    gradeChange: (from, to) => `Nota ${from} → ${to}`,
    gradeWaits: 'Sin nota final hasta que se usen las selecciones',

    seasonBySeason: 'Temporada por temporada',
    barsNote: 'La altura es el % de victorias',
    rival: 'Tu rival más difícil',
    rivalNote: (meetings, losses, margin) =>
      `${c(meetings, 'enfrentamiento', 'enfrentamientos')}, y te ha ganado ${c(losses, 'vez', 'veces')}, más que nadie en esta liga. Tu margen promedio: ${margin}.`,
    noRival:
      'Todavía no te has enfrentado dos veces a nadie en esta liga, así que no hay una rivalidad que nombrar: un resultado es un partido, no una tendencia.',

    weeklySince: (elimination, season) =>
      `${elimination ? 'Una liga Guilly' : 'Una liga en la que compites contra todos a la vez'}: cada semana son tus puntos contra todos los que siguen en juego, desde ${season}.`,
    weekShort: (n) => `Sem. ${n}`,
    weeksSurvived: (n) => (n === 1 ? 'Semana superada' : 'Semanas superadas'),
    choppedAfter: 'Eliminado tras',
    stillAliveIn: (season) => `sigues en juego en ${season}`,
    weeksPlayedIn: (season, weeks) => `${season} · ${c(weeks, 'semana jugada', 'semanas jugadas')}`,
    weeksPlayed: (n) => (n === 1 ? 'Semana jugada' : 'Semanas jugadas'),
    averageFinish: 'Puesto semanal promedio',
    ofTeams: (n) => `de hasta ${n} equipos`,
    topScores: (n) => (n === 1 ? 'Mejor puntuación' : 'Mejores puntuaciones'),
    topScoresNote: 'semanas en las que superaste a todos',
    noRecord:
      'Aquí no hay récord de victorias ni rival: esta liga nunca empareja equipos, así que no hay un oponente que contar. El puesto compara tus puntos con los de los equipos que puntuaron esa semana; una semana no cuenta hasta que termina.',
    finishNote: 'El puesto es tu posición de la semana frente a todos',
    weeklyLine: (weeks, finish, field) =>
      `${c(weeks, 'semana', 'semanas')} · puesto promedio ${finish} de ${field}`,
    best: (finish) => `Mejor puesto: ${finish}`,
    topCount: (n) => c(n, 'vez el mejor', 'veces el mejor'),
    lowCount: (n) => c(n, 'vez el último', 'veces el último'),
    chopped: (week) => `eliminado tras la semana ${week}`,
    stillAlive: 'sigues en juego',
  },
})
