import { defineMessages } from '@/lib/i18n/messages'

/**
 * /core/career's own frame: the overview (phone and desktop), the empty states, the share preview and
 * the survival table (components/core-app/screens/Career.tsx), and the ring list
 * (components/core-app/boards/CareerViews.tsx). The page header and "This season" are in careerGuide.ts,
 * the tabs, filters and trophy wall in careerParts.ts.
 */
const c = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const careerOverviewMessages = defineMessages({
  en: {
    // Empty and filtered-out
    emptyPhoneLive: (leagues: number) =>
      `No completed seasons yet. The trophy room is built from finished seasons — your ${c(leagues, 'live league', 'live leagues')} will land here once they finish.`,
    emptyPhone:
      'No completed seasons yet. The trophy room is built from finished seasons — import past seasons to backfill it.',
    noMatch: 'Nothing matches these filters.',
    noMatchWhy:
      'No finished season fits this combination of league, platform, sport and seasons. Widen the filter to see the rest of your career.',
    clearFilters: 'Clear filters',
    empty: 'No completed seasons yet.',
    emptyWhy: (leagues: number) =>
      `This page is built from finished seasons. You have ${c(leagues, 'league', 'leagues')} in progress — once they finish, your record, rings and career arc land here. Nothing is shown until then rather than a page of zeroes.`,
    importPast: 'Import past seasons',

    // Phone tiles and cards
    tileRings: 'RINGS',
    tilePlayoffs: 'PLAYOFFS',
    tileWin: 'WIN %',
    tileSeasons: 'SEASONS',
    noGames: 'no games',
    finalsLabel: 'Finals:',
    finalsNone: 'not recorded yet',
    finalsSplit: (all: number, won: number, lost: number | null) => `${all} (${won} won · ${lost} lost)`,
    bestSeasons: 'BEST SEASONS',
    shelf: 'THE SHELF',
    titles: (n: number) => c(n, 'TITLE', 'TITLES'),
    championships: (n: number) => c(n, 'CHAMPIONSHIP', 'CHAMPIONSHIPS'),
    arc: 'CAREER ARC',
    titlesFlag: 'TITLES',
    arcNote: 'win rate, games-weighted',
    peak: 'PEAK',
    awards: 'AWARDS',
    all: 'All →',
    prestigeCaps: 'GM PRESTIGE',
    legacyCaps: 'LEGACY',

    // Links row
    rankingsLabel: 'Career rankings',
    managerScore: 'My Manager Score',
    compareManagers: 'Compare managers',
    findLeague: 'Find a League',
    shareCard: 'Share a card',

    // The shelf
    shelfHint: 'Every ring links to the league it was won in',
    shelfEmpty: (leagueSeasons: string) =>
      `${leagueSeasons} completed league-seasons and no title so far. The shelf fills the first time you win one.`,
    openSlot: 'OPEN SLOT',
    thisSeason: (record: string) => `${record} this season`,
    notStarted: 'Season has not started',
    leaguesLive: (n: number) => `${n} leagues live`,
    noLeagues: 'No leagues in progress this season.',

    // AF rank, prestige, legacy, record book
    afRank: 'AF rank',
    levelOf: (level: number) => `LEVEL ${level} OF 25`,
    notRanked: 'Your career has not been ranked yet.',
    rankings: 'Rankings →',
    prestige: 'GM prestige',
    maxed: 'MAXED',
    prestige_championships: 'Championships',
    prestige_winRate: 'Win rate',
    prestige_tenure: 'Tenure',
    prestige_leagues: 'Leagues',
    prestige_playoffs: 'Playoffs',
    progression: 'Career progression',
    withRank: 'With rank →',
    legacy: 'Legacy score',
    dim_championship: 'Championship',
    dim_playoff: 'Playoff',
    dim_consistency: 'Consistency',
    dim_dynasty: 'Dynasty',
    dim_Rivalry: 'Rivalry',
    dim_Awards: 'Awards',
    notMeasured: 'NOT MEASURED',
    legacyNote:
      'The legacy score has six dimensions. Rivalry needs head-to-head results against a named manager and awards needs an awards record; an imported season carries a record, not an opponent ledger. Both are shown unweighted rather than scored zero, and the four above are re-normalised across what can be scored.',
    recordBook: 'Record book',
    open: 'Open →',
    recordBookNote:
      'Highest scores, streaks, best seasons, biggest trades, best drafts and your rivalry ledger — each record names the week, league and season it came from.',

    // Survival table
    survivalCaption: 'Completed elimination seasons. Scores require verified elimination results.',
    colSeason: 'Season',
    colLeague: 'League',
    colFormat: 'Format',
    colWeeks: 'Weeks survived',
    colScore: 'Score',
    unavailable: 'Unavailable',

    // Share preview
    shareEmpty: 'Nothing to put on a card yet.',
    shareEmptyWhy:
      'The card is built from finished seasons — record, rings, prestige and legacy. Once a league of yours completes a season there is something to share.',
    shareFailed: 'We could not build your card just now. This is a read failure on our side.',
    backToOverview: 'Back to Overview',
    sharing: 'Sharing this',
    sharingNote:
      'Every figure on the card is the same one your Overview shows — prestige, legacy, titles, record, win rate and XP all come from the same read, so the card cannot claim something the career page disagrees with.',
    imageNote: (width: number, height: number) =>
      `The downloadable image is generated server-side at exactly ${width}×${height}. It renders in a default sans rather than Archivo and JetBrains Mono — the layout is identical, the typeface is not.`,
    openImage: 'Open the image →',

    // Ring list
    listEmpty: 'No championship on file yet. This case is built from finished seasons where a league recorded you as its champion — ',
    listEmptyLive: (leagues: number) => `you have ${leagues} still running.`,
    listEmptyImport: 'import past seasons to backfill it.',
    listHead: 'Championships · most recent first',
    listCount: (titles: number, leagues: number) => `${titles} across ${c(leagues, 'league', 'leagues')}`,
    listFoot:
      "The record beside each ring is that season's regular season. We hold no championship box score, so no final is shown rather than a score nobody played.",
  },
  es: {
    emptyPhoneLive: (leagues) =>
      `Todavía no hay temporadas terminadas. La sala de trofeos se arma con temporadas terminadas: ${
        leagues === 1 ? 'tu liga en juego aparecerá aquí cuando termine' : `tus ${leagues} ligas en juego aparecerán aquí cuando terminen`
      }.`,
    emptyPhone:
      'Todavía no hay temporadas terminadas. La sala de trofeos se arma con temporadas terminadas: importa las anteriores para completarla.',
    noMatch: 'Nada coincide con estos filtros.',
    noMatchWhy:
      'Ninguna temporada terminada encaja con esta combinación de liga, plataforma, deporte y temporadas. Amplía el filtro para ver el resto de tu trayectoria.',
    clearFilters: 'Quitar filtros',
    empty: 'Todavía no hay temporadas terminadas.',
    emptyWhy: (leagues) =>
      `Esta página se arma con temporadas terminadas. Tienes ${c(leagues, 'liga', 'ligas')} en juego: cuando terminen, aquí aparecerán tu récord, tus anillos y tu trayectoria. Hasta entonces no mostramos nada, en lugar de una página llena de ceros.`,
    importPast: 'Importar temporadas anteriores',

    tileRings: 'ANILLOS',
    tilePlayoffs: 'PLAYOFFS',
    tileWin: '% VICT.',
    tileSeasons: 'TEMP.',
    noGames: 'sin partidos',
    finalsLabel: 'Finales:',
    finalsNone: 'sin registrar todavía',
    finalsSplit: (all, won, lost) =>
      `${all} (${c(won, 'ganada', 'ganadas')} · ${lost} ${lost === 1 ? 'perdida' : 'perdidas'})`,
    bestSeasons: 'MEJORES TEMPORADAS',
    shelf: 'LA REPISA',
    titles: (n) => c(n, 'TÍTULO', 'TÍTULOS'),
    championships: (n) => c(n, 'CAMPEONATO', 'CAMPEONATOS'),
    arc: 'TU TRAYECTORIA',
    titlesFlag: 'TÍTULOS',
    arcNote: '% de victorias, según los partidos',
    peak: 'MÁXIMO',
    awards: 'PREMIOS',
    all: 'Todos →',
    prestigeCaps: 'PRESTIGIO DE GM',
    legacyCaps: 'LEGADO',

    rankingsLabel: 'Clasificaciones de trayectoria',
    managerScore: 'Mi puntuación',
    compareManagers: 'Comparar mánagers',
    findLeague: 'Buscar una liga',
    shareCard: 'Compartir una tarjeta',

    shelfHint: 'Cada anillo lleva a la liga donde lo ganaste',
    shelfEmpty: (leagueSeasons) =>
      `${leagueSeasons} temporadas de liga terminadas y ningún título hasta ahora. La repisa se estrena cuando ganes el primero.`,
    openSlot: 'LUGAR LIBRE',
    thisSeason: (record) => `${record} esta temporada`,
    notStarted: 'La temporada no ha empezado',
    leaguesLive: (n) => `${n} ligas en juego`,
    noLeagues: 'No hay ligas en juego esta temporada.',

    afRank: 'Rango AF',
    levelOf: (level) => `NIVEL ${level} DE 25`,
    notRanked: 'Tu trayectoria todavía no está clasificada.',
    rankings: 'Clasificaciones →',
    prestige: 'Prestigio de GM',
    maxed: 'MÁX.',
    prestige_championships: 'Campeonatos',
    prestige_winRate: '% de victorias',
    prestige_tenure: 'Años jugados',
    prestige_leagues: 'Ligas',
    prestige_playoffs: 'Playoffs',
    progression: 'Progreso de tu trayectoria',
    withRank: 'Con tu puesto →',
    legacy: 'Puntuación de legado',
    dim_championship: 'Campeonato',
    dim_playoff: 'Playoffs',
    dim_consistency: 'Consistencia',
    dim_dynasty: 'Dinastía',
    dim_Rivalry: 'Rivalidades',
    dim_Awards: 'Premios',
    notMeasured: 'SIN MEDIR',
    legacyNote:
      'La puntuación de legado tiene seis dimensiones. Rivalidades necesita resultados cara a cara contra un mánager concreto, y Premios necesita un registro de premios; una temporada importada trae un récord, no la lista de rivales. Las dos se muestran sin peso en lugar de puntuarlas con cero, y las cuatro de arriba se reajustan con lo que sí se puede puntuar.',
    recordBook: 'Libro de récords',
    open: 'Abrir →',
    recordBookNote:
      'Puntuaciones más altas, rachas, mejores temporadas, mayores intercambios, mejores drafts y tu historial de rivalidades: cada récord dice de qué semana, liga y temporada es.',

    survivalCaption: 'Temporadas de eliminación terminadas. La puntuación necesita resultados de eliminación verificados.',
    colSeason: 'Temporada',
    colLeague: 'Liga',
    colFormat: 'Formato',
    colWeeks: 'Semanas superadas',
    colScore: 'Puntuación',
    unavailable: 'No disponible',

    shareEmpty: 'Todavía no hay nada que poner en una tarjeta.',
    shareEmptyWhy:
      'La tarjeta se arma con temporadas terminadas: récord, anillos, prestigio y legado. Cuando una de tus ligas termine una temporada, tendrás algo que compartir.',
    shareFailed: 'No pudimos armar tu tarjeta en este momento. Es un fallo de lectura de nuestra parte.',
    backToOverview: 'Volver al resumen',
    sharing: 'Al compartir',
    sharingNote:
      'Todas las cifras de la tarjeta son las mismas que muestra tu resumen: prestigio, legado, títulos, récord, porcentaje de victorias y XP salen de la misma lectura, así que la tarjeta no puede decir algo distinto.',
    imageNote: (width, height) =>
      `La imagen para descargar se genera en nuestro servidor a exactamente ${width}×${height}. Usa una letra estándar en lugar de Archivo y JetBrains Mono: el diseño es idéntico, la letra no.`,
    openImage: 'Abrir la imagen →',

    listEmpty:
      'Todavía no hay ningún campeonato registrado. Esta vitrina se arma con las temporadas terminadas en las que una liga te registró como campeón: ',
    listEmptyLive: (leagues) => `tienes ${c(leagues, 'liga', 'ligas')} en juego.`,
    listEmptyImport: 'importa temporadas anteriores para completarla.',
    listHead: 'Campeonatos · del más reciente al más antiguo',
    listCount: (titles, leagues) => `${titles} en ${c(leagues, 'liga', 'ligas')}`,
    listFoot:
      'El récord junto a cada anillo es el de la temporada regular de ese año. No guardamos el marcador de la final, así que no mostramos uno que nadie jugó.',
  },
})
