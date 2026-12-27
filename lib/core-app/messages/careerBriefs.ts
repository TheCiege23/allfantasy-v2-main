import { defineMessages } from '@/lib/i18n/messages'

/**
 * Career's detail views (components/core-app/career/CareerBriefViews.tsx): accomplishments, awards,
 * timeline, progress, season table, peers, record book and data coverage. Counts used only to pick
 * one/many arrive as numbers beside their formatted text, so both languages show the same digits.
 */
const s = (n: number, one: string, many: string) => (n === 1 ? one : many)

export const careerBriefMessages = defineMessages({
  en: {
    readFailure: 'This is a read failure on our side.',

    // Accomplishments
    accomplishments: 'Accomplishments',
    championships: 'Championships',
    finals: 'Finals',
    notRecorded: 'Not recorded',
    noBracket: 'No stored playoff bracket to check',
    finalsWonLost: (won: string, lost: string) => `${won} won · ${lost} lost`,
    playoffBerths: 'Playoff berths',
    berthRate: (rate: string, known: string) => `${rate} of ${known} with a known cut`,
    noCut: 'No league recorded its playoff cut',
    winPct: 'Win %',
    regularSeason: (record: string) => `${record} regular season`,
    noGames: 'No games on record',
    bestYear: 'Best year',
    titles: (n: number) => `${n} ${s(n, 'title', 'titles')}`,
    needsGames: 'Needs a year with 10+ games',

    bestSeasons: 'Best seasons',
    championTag: 'CHAMPION',
    playoffsTag: 'PLAYOFFS',
    ppg: (points: string) => `${points} ppg`,

    // Awards
    awards: 'Awards',
    allAwards: (n: number) => `All ${n} →`,
    moreFor: (n: number, left: string, one: string, many: string, tier: string) =>
      `${left} more ${s(n, one, many)} for ${tier}`,
    noAwardYet:
      'No award earned yet. Awards are thresholds on your recorded results — a first title, five playoff berths, ten trades — and appear the moment a finished season crosses one.',
    noAwards: 'No awards yet.',
    noAwardsNoSeasons: 'Awards are earned from finished seasons, and none are on file for this view.',
    noAwardsYetWhy:
      'Nothing in these seasons crosses an award threshold yet. Every award is a count of something recorded — titles, berths, trades, wins — never an estimate.',
    awardsLede: (n: number) =>
      `${n} ${s(n, 'award', 'awards')} earned. Each one is a threshold on your recorded results, dated to the season you crossed it. Share any of them as an image, or `,
    wholeCabinet: 'the whole cabinet',
    shareImage: 'Share image →',

    // Timeline
    timelineFailed: 'We could not build your timeline just now.',
    timelineFailedWhy: 'This is a read failure on our side, not an empty career.',
    eventType: 'Event type',
    everything: 'Everything',
    showEvents: (n: number) => `Show ${n} ${s(n, 'event', 'events')}`,
    noneOfKind: (kind: string) => `No ${kind.toLowerCase()} on file for this view.`,
    nothingYet: 'Nothing on file for this view yet.',
    entries: (n: number) => `${n} ${s(n, 'entry', 'entries')}`,
    andMore: (n: number) => `and ${n} more`,

    // Progress and seasons
    noProgress: 'No finished seasons in this view, so there is no progression to draw.',
    progression: 'Career progression',
    seasonTable: 'Every season, most recent first',
    colSeason: 'Season',
    colLeagues: 'Leagues',
    colRecord: 'Record',
    colWinPct: 'Win %',
    colPointsGame: 'Pts / g',
    colPlayoffs: 'Playoffs',
    colTitles: 'Titles',
    colBestLeague: 'Best league',
    championWord: 'champion',

    storyLabel: 'Season stories — swipe for earlier seasons',
    storyTitle: 'SEASON BY SEASON',
    swipe: 'swipe →',
    winRateOf: (rate: string) => `${rate} win rate`,
    leaguesFinished: (n: number) => `${n} ${s(n, 'league', 'leagues')} finished`,
    championshipCount: (n: number) => `${n} ${s(n, 'championship', 'championships')}`,
    madePlayoffs: (made: number, of: number) => `${made} of ${of} made the playoffs`,
    pointsAGame: (points: string) => `${points} points a game`,
    bestOf: (league: string, record: string) => `Best: ${league} · ${record}`,
    openSeason: (season: number) => `Open ${season}`,

    // Peers
    peersFailed: 'We could not read the comparison just now.',
    vsLeagues: 'You vs your leagues',
    colMeasure: 'Measure',
    colYou: 'You',
    colExpectation: 'League expectation',
    colBasis: 'Basis',
    winRate: 'Win rate',
    winRateBasis: (games: string) => `${games} games — every league averages .500 by definition`,
    titlesBasis: (seasons: string) => `expected from one-in-N odds across ${seasons} finished league-seasons`,
    noFinishedSeason: 'no finished league-season to judge',
    playoffsBasis: (seasons: string) => `expected from each league's own cut across ${seasons} seasons`,
    noCutLower: 'no league recorded its playoff cut',
    pointsPerGame: 'Points per game',
    noWeeklyScores: 'no weekly scores on file for your teams',
    pointsBasis: (seasons: string, games: string) =>
      `every team in the same ${seasons} league-seasons, ${games} of your games`,
    scoringIndex: 'Scoring index',
    noFormatGroup: 'no season with points has a comparable format group yet',
    scoringBasis: (games: string) => `vs the average AllFantasy team in the same format, over ${games} games`,
    vsManagers: 'You vs managers in your formats',
    rankedManagers: (n: number, shown: string) => `${shown} ranked managers`,
    notRanked:
      'Your account has not been ranked yet, so it is compared from your own records without a place on the board.',
    noCohort: (n: number, shown: string) =>
      `No format has enough other managers to compare against — a comparison needs at least two others with three or more seasons of results in the same kind of league. With ${shown} ranked managers today, most formats do not.`,
    cohortLeagues: (what: string) => `${what} leagues`,
    cohortRank: (rank: number, of: number) => `#${rank} of ${of}`,
    notPlaced: 'not placed',
    cohortOthers: (n: number, shown: string) => `${shown} others`,
    cohortSample: (shown: string) => `your sample ${shown}`,
    colPeerMedian: 'Peer median',
    metric_overall: 'AF score',
    metric_winRate: 'Win rate (adjusted)',
    metric_titles: 'Titles vs expected',
    metric_playoffs: 'Playoffs vs cut',
    metric_scoring: 'Scoring index',
    peersNoteBefore:
      'Both sides are scored from the rankings ledger, which dates and dedupes a few league-seasons differently from the overview — so a game count here can differ slightly from the record there. Scored with the same engine as ',
    rankings: 'Rankings',
    peersNoteAfter:
      ', over the same platform, sport and seasons you have filtered to. Adjusted win rate blends in 14 games at .500 so a short record cannot top a long one.',

    // Record book
    recordsFailed: 'We could not read your records just now.',
    recordsFailedWhy: 'This is a read failure on our side, not a career with nothing in it.',
    recordsLede: (games: string, leagues: number, leaguesShown: string, span: string | null) =>
      `Weekly records come from ${games} played games across ${leaguesShown} ${s(leagues, 'league', 'leagues')}${span ? `, ${span}` : ''}. Season records reach back to your first imported season.`,
    recordsNoWeekly:
      'No weekly games are on file for your claimed teams, so the single-week, streak and rivalry records are empty. Season, trade and draft records below come from your imported history.',
    empty_scoring: 'No played week is on file for any team you have claimed, so there is no single-week record to take.',
    empty_streaks: 'No streak can be measured without weekly games or consecutive recorded seasons.',
    empty_seasons: 'No finished league-season with games is on file for this view.',
    empty_trades: 'No trade of yours is on file for this view.',
    empty_drafts: 'No draft pick of yours is on file for this view.',
    empty_rivalries: 'No head-to-head game is on file for your claimed teams.',
    notHere: (why: string) => ` is not here: ${why}.`,
    ungradedTrades: (n: number, shown: string) =>
      `${shown} of your Sleeper leagues have not had their trades graded yet, so their trades count toward volume but not toward best and worst.`,
    rivalryLedger: 'Rivalry ledger',
    colOpponent: 'Opponent',
    colMeetings: 'Meetings',
    colPoints: 'Points',
    colWhere: 'Where',

    // Coverage
    onFile: 'What is on file',
    nothingImported: 'Nothing has been imported for this view yet.',
    leagueSeasons: (n: number, shown: string) => `${shown} league-seasons`,
    rosterless: (n: number, shown: string) =>
      `${shown} Sleeper ${s(n, 'league was', 'leagues were')} imported without a roster of yours, so ${s(n, 'it is', 'they are')} not counted.`,
    missingPoints: (n: number, shown: string) =>
      `${shown} finished league-seasons have a record but no points, so scoring comparisons skip them.`,
    missingPlayoffs: (n: number, shown: string) =>
      `${shown} finished league-seasons come from a source that cannot say whether you made the playoffs.`,
    stillPlaying: (n: number, shown: string) =>
      `${shown} league-seasons are still being played and are not in any total until they finish.`,
    ungradedLeagues: (n: number, shown: string) => `${shown} Sleeper leagues have not had their trades graded.`,
    finalsPartly: (unchecked: string, total: string) =>
      `Finals lost are read from stored Sleeper playoff brackets. ${unchecked} of ${total} finished league-seasons have no bracket to check, so a final lost there is not counted.`,
    finalsAllChecked:
      'Finals lost are read from stored Sleeper playoff brackets; every finished league-season could be checked.',
    finalsNoBracket:
      'Only a stored Sleeper playoff bracket says who lost a final, and none of these seasons has one, so title-game appearances cannot be counted.',
    uncountedTitles: (n: number, shown: string) =>
      `${shown} Sleeper playoff ${s(n, 'bracket names', 'brackets name')} you champion in a season whose source does not record the title, so ${s(n, 'it counts', 'they count')} as neither a title nor a final.`,
    coverageTable: 'Season by season — what each part of your history was built from',
    colLeagueSeasons: 'League-seasons',
    colFinished: 'Finished',
    colRecords: 'Records',
    colPlayoffCut: 'Playoff cut',
    colWeeklyScores: 'Weekly scores',
    colDrafts: 'Drafts',
    colTrades: 'Trades',
    liveMore: (n: number) => ` (+${n} live)`,
    weeklyCell: (games: string, leagues: number) => `${games} games · ${leagues} lg`,
    yes: 'yes',
    none: 'none',
    coverageNote:
      'Totals on every tab count finished seasons only. Weekly scores, drafts and trades come from separate imports, so a season can have a record without them — the table says which parts arrived. ',
    importMore: 'Import more history',

    completeness: 'Completeness',
    details: 'Details →',
    imported: (n: number, span: string | null, from: string | null) =>
      `${n} ${s(n, 'season', 'seasons')} imported${span ? ` (${span})` : ''} from ${from ?? 'no platform'}.`,
    pointsFor: (some: number, of: number) => `Points on file for ${some} of ${of} seasons.`,
    leftOut: (n: number) => ` ${n} leagues without your roster are left out.`,
    waiting: (n: number) => ` ${n} live league-seasons wait to finish.`,
  },
  es: {
    readFailure: 'Es un fallo de lectura de nuestra parte.',

    accomplishments: 'Logros',
    championships: 'Campeonatos',
    finals: 'Finales',
    notRecorded: 'Sin registro',
    noBracket: 'No hay un cuadro de playoffs guardado que revisar',
    finalsWonLost: (won, lost) =>
      `${won} ${won === '1' ? 'ganada' : 'ganadas'} · ${lost} ${lost === '1' ? 'perdida' : 'perdidas'}`,
    playoffBerths: 'Presencias en playoffs',
    berthRate: (rate, known) => `${rate} de ${known} con corte conocido`,
    noCut: 'Ninguna liga registró su corte de playoffs',
    winPct: '% de victorias',
    regularSeason: (record) => `${record} en temporada regular`,
    noGames: 'No hay partidos registrados',
    bestYear: 'Mejor año',
    titles: (n) => `${n} ${s(n, 'título', 'títulos')}`,
    needsGames: 'Hace falta un año con 10 partidos o más',

    bestSeasons: 'Mejores temporadas',
    championTag: 'CAMPEÓN',
    playoffsTag: 'PLAYOFFS',
    ppg: (points) => `${points} pts por partido`,

    awards: 'Premios',
    allAwards: (n) => `Ver los ${n} →`,
    moreFor: (n, left, one, many, tier) => `${s(n, 'Falta', 'Faltan')} ${left} ${s(n, one, many)} para ${tier}`,
    noAwardYet:
      'Todavía no has ganado ningún premio. Los premios son metas sobre tus resultados registrados (un primer título, cinco presencias en playoffs, diez intercambios) y aparecen en cuanto una temporada terminada alcanza una.',
    noAwards: 'Todavía no hay premios.',
    noAwardsNoSeasons: 'Los premios se ganan con temporadas terminadas, y no hay ninguna registrada en esta vista.',
    noAwardsYetWhy:
      'Nada en estas temporadas alcanza todavía la meta de un premio. Cada premio cuenta algo registrado (títulos, presencias en playoffs, intercambios, victorias), nunca una estimación.',
    awardsLede: (n) =>
      `${n} ${s(n, 'premio ganado', 'premios ganados')}. Cada uno es una meta sobre tus resultados registrados, con la temporada en que la alcanzaste. Comparte cualquiera como imagen, o `,
    wholeCabinet: 'la vitrina completa',
    shareImage: 'Compartir imagen →',

    timelineFailed: 'No pudimos armar tu línea de tiempo en este momento.',
    timelineFailedWhy: 'Es un fallo de lectura de nuestra parte, no una trayectoria vacía.',
    eventType: 'Tipo de evento',
    everything: 'Todo',
    showEvents: (n) => `Mostrar ${n} ${s(n, 'evento', 'eventos')}`,
    noneOfKind: (kind) => `${kind}: no hay nada registrado en esta vista.`,
    nothingYet: 'Todavía no hay nada registrado en esta vista.',
    entries: (n) => `${n} ${s(n, 'entrada', 'entradas')}`,
    andMore: (n) => `y ${n} más`,

    noProgress: 'No hay temporadas terminadas en esta vista, así que no hay progresión que dibujar.',
    progression: 'Progresión de tu trayectoria',
    seasonTable: 'Temporadas, la última primero',
    colSeason: 'Temporada',
    colLeagues: 'Ligas',
    colRecord: 'Récord',
    colWinPct: '% vict.',
    colPointsGame: 'Pts / part.',
    colPlayoffs: 'Playoffs',
    colTitles: 'Títulos',
    colBestLeague: 'Mejor liga',
    championWord: 'campeón',

    storyLabel: 'Historias por temporada: desliza para ver las anteriores',
    storyTitle: 'TEMPORADA A TEMPORADA',
    swipe: 'desliza →',
    winRateOf: (rate) => `${rate} de victorias`,
    leaguesFinished: (n) => `${n} ${s(n, 'liga terminada', 'ligas terminadas')}`,
    championshipCount: (n) => `${n} ${s(n, 'campeonato', 'campeonatos')}`,
    madePlayoffs: (made, of) => `Playoffs en ${made} de ${of}`,
    pointsAGame: (points) => `${points} puntos por partido`,
    bestOf: (league, record) => `La mejor: ${league} · ${record}`,
    openSeason: (season) => `Abrir ${season}`,

    peersFailed: 'No pudimos leer la comparación en este momento.',
    vsLeagues: 'Tú frente a tus ligas',
    colMeasure: 'Medida',
    colYou: 'Tú',
    colExpectation: 'Lo esperado en la liga',
    colBasis: 'Base',
    winRate: 'Porcentaje de victorias',
    winRateBasis: (games) => `${games} partidos; por definición, el promedio de cualquier liga es 50%`,
    titlesBasis: (seasons) => `lo esperado con una opción entre N, en ${seasons} temporadas de liga terminadas`,
    noFinishedSeason: 'no hay ninguna temporada de liga terminada que juzgar',
    playoffsBasis: (seasons) => `lo esperado según el corte de cada liga, en ${seasons} temporadas`,
    noCutLower: 'ninguna liga registró su corte de playoffs',
    pointsPerGame: 'Puntos por partido',
    noWeeklyScores: 'no hay puntos semanales registrados de tus equipos',
    pointsBasis: (seasons, games) =>
      `todos los equipos de las mismas ${seasons} temporadas de liga, con ${games} partidos tuyos`,
    scoringIndex: 'Índice de puntuación',
    noFormatGroup: 'ninguna temporada con puntos tiene todavía un grupo de formato comparable',
    scoringBasis: (games) => `frente al equipo promedio de AllFantasy en el mismo formato, en ${games} partidos`,
    vsManagers: 'Tú frente a mánagers de tus formatos',
    rankedManagers: (n, shown) => `${shown} ${s(n, 'mánager clasificado', 'mánagers clasificados')}`,
    notRanked:
      'Tu cuenta todavía no está clasificada, así que se compara con tus propios registros y sin un puesto en la tabla.',
    noCohort: (n, shown) =>
      `Ningún formato tiene suficientes mánagers con quienes compararte: hacen falta al menos otros dos con tres o más temporadas de resultados en el mismo tipo de liga. Con ${shown} ${s(n, 'mánager clasificado', 'mánagers clasificados')} hoy, la mayoría de los formatos no llega.`,
    cohortLeagues: (what) => `Ligas ${what}`,
    cohortRank: (rank, of) => `puesto ${rank} de ${of}`,
    notPlaced: 'sin puesto',
    cohortOthers: (n, shown) => `${shown} ${s(n, 'mánager más', 'mánagers más')}`,
    cohortSample: (shown) => `tu muestra: ${shown}`,
    colPeerMedian: 'Mediana del grupo',
    metric_overall: 'Puntuación AF',
    metric_winRate: '% de victorias (ajustado)',
    metric_titles: 'Títulos frente a lo esperado',
    metric_playoffs: 'Playoffs frente al corte',
    metric_scoring: 'Índice de puntuación',
    peersNoteBefore:
      'Los dos lados se puntúan con el registro de las clasificaciones, que fecha y agrupa algunas temporadas de liga de otra forma que el resumen; por eso aquí el número de partidos puede variar un poco. Usa el mismo cálculo que ',
    rankings: 'Clasificaciones',
    peersNoteAfter:
      ', con la misma plataforma, deporte y temporadas de tu filtro. El porcentaje de victorias ajustado suma 14 partidos al 50% para que un récord corto no supere a uno largo.',

    recordsFailed: 'No pudimos leer tus récords en este momento.',
    recordsFailedWhy: 'Es un fallo de lectura de nuestra parte, no una trayectoria sin nada.',
    recordsLede: (games, leagues, leaguesShown, span) =>
      `Los récords semanales salen de ${games} partidos jugados en ${leaguesShown} ${s(leagues, 'liga', 'ligas')}${span ? `, ${span}` : ''}. Los de temporada llegan hasta tu primera temporada importada.`,
    recordsNoWeekly:
      'No hay partidos semanales registrados de tus equipos, así que los récords de una semana, de rachas y de rivalidades están vacíos. Los de temporada, intercambios y drafts que ves abajo salen de tu historial importado.',
    empty_scoring:
      'No hay ninguna semana jugada registrada de tus equipos, así que no hay récord de una sola semana.',
    empty_streaks: 'No se puede medir ninguna racha sin partidos semanales o temporadas consecutivas registradas.',
    empty_seasons: 'No hay ninguna temporada de liga terminada con partidos en esta vista.',
    empty_trades: 'No hay ningún intercambio tuyo registrado en esta vista.',
    empty_drafts: 'No hay ninguna selección de draft tuya registrada en esta vista.',
    empty_rivalries: 'No hay ningún partido cara a cara registrado de tus equipos.',
    notHere: (why) => ` no aparece aquí: ${why}.`,
    ungradedTrades: (n, shown) =>
      `${shown} de tus ligas de Sleeper ${s(n, 'todavía no tiene', 'todavía no tienen')} evaluados sus intercambios, así que cuentan para el total, pero no para el mejor ni el peor.`,
    rivalryLedger: 'Historial de rivalidades',
    colOpponent: 'Rival',
    colMeetings: 'Partidos',
    colPoints: 'Puntos',
    colWhere: 'Dónde',

    onFile: 'Lo que tenemos registrado',
    nothingImported: 'Todavía no se ha importado nada para esta vista.',
    leagueSeasons: (n, shown) => `${shown} ${s(n, 'temporada de liga', 'temporadas de liga')}`,
    rosterless: (n, shown) =>
      `${shown} ${s(n, 'liga de Sleeper se importó', 'ligas de Sleeper se importaron')} sin una plantilla tuya, así que no ${s(n, 'cuenta', 'cuentan')}.`,
    missingPoints: (n, shown) =>
      `${shown} ${s(n, 'temporada de liga terminada tiene', 'temporadas de liga terminadas tienen')} récord pero no puntos, así que las comparaciones de puntuación no ${s(n, 'la incluyen', 'las incluyen')}.`,
    missingPlayoffs: (n, shown) =>
      `${shown} ${s(n, 'temporada de liga terminada viene', 'temporadas de liga terminadas vienen')} de una fuente que no dice si llegaste a los playoffs.`,
    stillPlaying: (n, shown) =>
      `${shown} ${s(n, 'temporada de liga se está jugando y no entra', 'temporadas de liga se están jugando y no entran')} en ningún total hasta que ${s(n, 'termine', 'terminen')}.`,
    ungradedLeagues: (n, shown) =>
      `${shown} ${s(n, 'liga de Sleeper no tiene', 'ligas de Sleeper no tienen')} evaluados sus intercambios.`,
    finalsPartly: (unchecked, total) =>
      `Las finales perdidas salen de los cuadros de playoffs de Sleeper que tenemos guardados. ${unchecked} de ${total} temporadas de liga terminadas no tienen un cuadro que revisar, así que una final perdida ahí no cuenta.`,
    finalsAllChecked:
      'Las finales perdidas salen de los cuadros de playoffs de Sleeper que tenemos guardados; pudimos revisar todas las temporadas de liga terminadas.',
    finalsNoBracket:
      'Solo un cuadro de playoffs de Sleeper guardado dice quién perdió una final, y ninguna de estas temporadas lo tiene, así que no podemos contar las finales jugadas.',
    uncountedTitles: (n, shown) =>
      `${shown} ${s(n, 'cuadro de playoffs de Sleeper te nombra', 'cuadros de playoffs de Sleeper te nombran')} campeón en una temporada cuya fuente no registra el título, así que no ${s(n, 'cuenta', 'cuentan')} ni como título ni como final.`,
    coverageTable: 'Temporada a temporada: de qué salió cada parte de tu historial',
    colLeagueSeasons: 'Temporadas de liga',
    colFinished: 'Terminadas',
    colRecords: 'Récords',
    colPlayoffCut: 'Corte de playoffs',
    colWeeklyScores: 'Puntos semanales',
    colDrafts: 'Drafts',
    colTrades: 'Intercambios',
    liveMore: (n) => ` (+${n} en juego)`,
    weeklyCell: (games, leagues) => `${games} part. · ${leagues} ${s(leagues, 'liga', 'ligas')}`,
    yes: 'sí',
    none: 'no',
    coverageNote:
      'Los totales de cada pestaña solo cuentan temporadas terminadas. Los puntos semanales, los drafts y los intercambios llegan en importaciones separadas, así que una temporada puede tener récord sin ellos: la tabla dice qué partes llegaron. ',
    importMore: 'Importar más historial',

    completeness: 'Datos completos',
    details: 'Detalles →',
    imported: (n, span, from) =>
      `${n} ${s(n, 'temporada importada', 'temporadas importadas')}${span ? ` (${span})` : ''}${from ? ` de ${from}` : ', sin plataforma'}.`,
    pointsFor: (some, of) => `Hay puntos registrados en ${some} de ${of} temporadas.`,
    leftOut: (n) => ` ${n} ${s(n, 'liga sin tu plantilla queda', 'ligas sin tu plantilla quedan')} fuera.`,
    waiting: (n) => ` ${n} ${s(n, 'temporada de liga en juego espera', 'temporadas de liga en juego esperan')} a terminar.`,
  },
})
