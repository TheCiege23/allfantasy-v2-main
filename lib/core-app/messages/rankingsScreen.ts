import { countIn, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * Every view of /core/rankings (components/core-app/screens/Rankings.tsx): the community board and its
 * explanation, My portfolio, one league, and Class.
 *
 * Where a sentence carries a bold figure or a link, it is split around it (`…Before`, `…After`), so the
 * order of the words can differ between languages. Level and tier names ("All-Pro") stay English, as
 * everywhere else in the app.
 */
const en = numberIn('en')
const es = countIn('es')
const n = numberIn('es')

type Confidence = 'low' | 'medium' | 'high'
const CONFIDENCE_ES: Record<Confidence, string> = { low: 'baja', medium: 'media', high: 'alta' }

export const rankingsScreenMessages = defineMessages({
  en: {
    never: 'never',
    unknown: 'unknown',
    dash: '—',

    // Movement
    notTracked: 'not tracked',
    noChange: 'no change',
    up: (places: number) => `up ${places} ${places === 1 ? 'place' : 'places'}`,
    down: (places: number) => `down ${places} ${places === 1 ? 'place' : 'places'}`,
    window_sevenDay: '7 days',
    window_week: 'This week',
    window_season: 'Since last season',
    movesAria: 'Rank movement on the Overall board',
    movesNote: 'Movement is tracked on the unfiltered Overall board.',

    // The score, part by part
    partsCaption: 'How the AF manager score is built',
    colComponent: 'Component',
    colMeasured: 'Measured',
    colWeight: 'Weight',
    colPoints: 'Points',
    notMeasured: 'not measured',
    nominal: (pct: number) => `nominal ${pct}%`,
    managerScore: 'AF manager score',
    confidenceTag: (c: Confidence): string => (c === 'high' ? 'High confidence' : c === 'medium' ? 'Medium confidence' : 'Low confidence'),

    // The community board
    colRank: 'Rank',
    colManager: 'Manager',
    colScore: 'Score',
    colWinRate: 'Win %',
    colWinRateFull: 'Adjusted win rate',
    colTitles: 'Titles',
    colTitlesFull: 'Titles won over titles expected',
    colPlayoffs: 'Playoffs',
    colPlayoffsFull: 'Playoff berths against expectation',
    colScoring: 'Scoring',
    colScoringFull: 'Scoring index, 100 is average',
    colSample: 'Sample',
    colSampleFull: 'League-seasons and games with results',
    colMove: '7d',
    colMoveFull: 'Places moved in seven days',
    why: 'Why',
    colWhyFull: 'Explain this rank',
    you: ' (you)',
    compareTitle: (handle: string) => `Compare your career with @${handle}`,
    rowSub: (level: number, c: Confidence, updated: string | null) =>
      `Lvl ${level} · ${c} confidence${updated ? ` · data ${updated}` : ''}`,
    explainTitle: (rank: number, handle: string) => `Explain #${rank} @${handle}`,
    everyone: 'Everyone',
    whoAria: 'Who is on this board',
    divisions: (lo: number, hi: number) => (lo === hi ? `Division ${lo}` : `Divisions ${lo}–${hi}`),
    divisionOn: (division: number) =>
      `Managers in Division ${division} and the ones next to it. Managers without an established Class are not shown.`,
    divisionOff: (division: number) =>
      `You are in Division ${division}. This shows the managers public leagues would match you with.`,
    boardsAria: 'Leaderboards',
    sortedBy: (column: string) => `Sort: ${column}`,
    emptyBelow: (min: number, filters: string, more: number) =>
      `Nobody has ${min}+ league-seasons with results in ${filters}. Lower the minimum sample to see ${more} more ${more === 1 ? 'manager' : 'managers'}.`,
    emptyBoard: (filters: string) => `No ranked manager has results in ${filters}.`,
    unmeasured: (count: number) => `${count} ${count === 1 ? 'manager has' : 'managers have'} nothing this board can measure. `,
    movementSince: (day: string) => `Movement is measured against daily snapshots kept since ${day}.`,
    movementSoon: 'Movement starts once the first daily snapshot is written.',
    movementOverall: 'Movement is shown on the unfiltered Overall board only.',
    freshness: 'Freshness',
    boardFresh: (rows: number, newest: string, stalest: string) =>
      `Built from ${en(rows)} league-seasons · newest import ${newest} · least recently updated manager ${stalest}`,
    youBar: (rank: number, of: number) => `You · #${rank} of ${of}`,
    whyAsk: 'Why?',

    // Why someone holds their place
    explainHead: (handle: string, rank: number, board: string) => `Why @${handle} is #${rank} on ${board}`,
    close: 'Close',
    explainLine: (s: {
      leagueSeasons: number
      games: number
      completed: number
      years: number
      filters: string | null
      teams: number | null
      playoffPct: number | null
    }) =>
      `Scored over ${s.leagueSeasons} league-seasons with results (${en(s.games)} games, ${s.completed} completed) across ${s.years} ${s.years === 1 ? 'year' : 'years'}` +
      `${s.filters ? `, filtered to ${s.filters}` : ''}. Average field ${s.teams == null ? 'unknown' : `${s.teams} teams`}` +
      `${s.playoffPct == null ? '' : `, ${s.playoffPct}% of each league makes the playoffs`}.`,
    explainNote: (newest: string) =>
      `Newest data behind this row: ${newest}. Opponent quality is not part of the score — imported history stores only each manager's own roster, so the field is judged by its size and playoff cut instead.`,

    // The managers just above you
    rivalsHead: 'Next to pass',
    rivalsDivision: 'in your divisions',
    rivalsBoard: (board: string) => `on ${board}`,
    rivalLine: (level: number, theirs: string, yours: string) => `Lvl ${level} · ${theirs} vs your ${yours}`,
    compareCareers: 'Compare careers',
    headToHead: (last: number | null) => `head to head${last ? `, last ${last}` : ''}`,
    neverPlayed: 'never played',

    // How the Overall board is scored
    method_winRate: (pct: string) => `Win rate · ${pct}`,
    method_winRateText: ' per game, so a 13- and a 17-week season weigh by games played.',
    method_scoring: (pct: string) => `Scoring · ${pct}`,
    method_scoringText: ' points per game against teams in the same sport, season and scoring format.',
    method_titles: (pct: string) => `Titles · ${pct}`,
    method_titlesText: ' against each league’s 1-in-N chance, so bigger fields count for more.',
    method_playoffs: (pct: string) => `Playoffs · ${pct}`,
    method_playoffsText: ' against each league’s own playoff cut.',
    methodNote: 'Platform and league type never change a score — they are filters. Small samples are pulled toward average. ',
    methodLink: 'Full method →',

    // My portfolio: level and XP
    yourRank: 'Your rank',
    noRankYet: 'Nothing you have imported has a season result yet. Import a league and your XP, level and tier appear here.',
    noRankOut: 'Sign in to see where you sit on the ladder. The tiers and their thresholds are the same for everyone.',
    yourLevel: 'Your level',
    levelOf: (level: number, of: number) => `LEVEL ${level} OF ${of}`,
    tierName: (tier: string) => `${tier} tier`,
    progressAria: 'Progress to the next level',
    xpToBefore: (xp: number) => `${en(xp)} XP to `,
    lastRungBefore: (level: number) => `Level ${level}`,
    lastRungAfter: ' — the last rung.',
    xpStale: (stored: number | null, written: string, computed: number) =>
      `Your saved total is ${stored == null ? '' : en(stored)} XP, written ${written}. The published rules over the leagues on file today give ${en(computed)}, which is the figure shown here. They will agree after your next import recalculates your rank.`,
    xpHead: 'Where your XP came from ',
    xpTotal: 'Total',
    xpNote:
      'XP is a ladder, not a ranking: losses never subtract, and imported seasons count the same as leagues played here. Playoff berths only count once games have been played.',
    ladder: 'The ladder',
    ladderSize: (levels: number, tiers: number) => `${levels} levels · ${tiers} tiers`,
    here: 'YOU ARE HERE',
    ladderNote: 'Levels are absolute — nobody is demoted because someone else climbed.',
    ladderLink: 'Read the FAQ →',

    // My portfolio: score and league-seasons
    myScore: 'My AF manager score ',
    outOf: '/ 100',
    onBoard: (rank: number, of: number) => `#${rank} of ${of} on the unfiltered community board.`,
    offBoard: 'Not on the community board yet.',
    scoreSample: (seasons: number, games: number, rest: number) =>
      `${seasons} league-seasons with results, ${en(games)} games, ${rest} not yet played or draft-only.`,
    mySeasons: 'My league-seasons',
    rowsCount: (rows: number) => `${en(rows)} rows`,
    noResult: 'No measured result',
    mySeasonsEmpty: (filters: string) => `You have no league-seasons in ${filters}.`,
    portfolioFresh: (rows: number, newest: string, saved: string, calculated: string) =>
      `${en(rows)} league-seasons · newest import ${newest} · rank last saved ${saved} · calculated ${calculated}`,
    colSeason: 'Season',
    colLeague: 'League',
    colPlatform: 'Platform',
    colType: 'Type',
    colFormat: 'Format',
    colTeams: 'Teams',
    colTeamsFull: 'Teams and playoff cut',
    colRecord: 'Record',
    colPpg: 'PPG',
    colPpgFull: 'Points per game',
    colIndex: 'Index',
    colIndexFull: 'Scoring index, 100 is average for the format',
    colFinish: 'Finish',
    colScoreFull: 'Manager score',
    scoreFrom: 'Where my score comes from',
    scoreFromEmpty: 'No league-season in this view has a result yet, so there is nothing to score.',
    trends: 'Trends',
    trendDaily: '7-day rank',
    trendDailyEmpty: 'No daily snapshot in the last week includes you.',
    trendDailySoon: 'Daily snapshots have not started yet.',
    trendWeekly: 'Weekly rank',
    weekOf: (day: string) => `Week of ${day}`,
    trendWeeklyEmpty: (since: string) => `Weekly points start ${since}; none recorded yet.`,
    trendWeeklySoon: 'Weekly snapshots have not started yet.',
    trendSeason: 'Score by season',
    trendCareer: 'Career score',
    through: (season: number) => `Through ${season}`,
    trendSeasonEmpty: 'No season has a result yet.',
    trendNote: (since: string | null) =>
      `Season and career lines are computed from your league-seasons. Daily and weekly lines come only from snapshots taken at the time${since ? `, kept since ${since}` : ''} — they are never rebuilt after the fact.`,

    // One league
    pickLeague: 'Pick a league',
    noLeagues: 'You have no connected leagues yet. Import one to see its standings here.',
    oneLeague: (platform: string, season: number) => `One league · ${platform} · ${season}`,
    compareTeams: 'Compare two teams',
    otherLeagues: 'Other leagues',
    leagueNote: "This league's own results only, ranked by points for. Career XP and the community score play no part here.",
    standingsUnread: 'League standings could not be read just now.',
    standingsOf: (league: string) => `${league} standings`,
    colPointsRank: 'Points rank',
    colTeam: 'Team',
    colPf: 'PF',
    colPfFull: 'Points for',
    colAvg: 'Avg',
    colAvgFull: 'Points per scored week',
    colWk: 'Wk',
    colWkFull: 'Places moved since last week',
    standingsEmpty: 'No team in this league has a scored week yet.',
    chartTitle: 'Points for',
    chartSub: 'Top ten, same data as the table',
    chartValue: 'Points',
    leagueFresh: (synced: string, week: number | null, complete: boolean) =>
      `league last synced ${synced}${week != null ? ` · through week ${week}${complete ? ' (season complete)' : ''}` : ''}`,

    // The league's stored power ranking
    power: 'Power',
    powerRun: (week: number, season: number, when: string) => `week ${week}, ${season} · run ${when}`,
    powerNotRun: 'not run yet',
    league: 'League',
    powerCaption: (league: string) => `${league} power ranking`,
    colPowerRank: 'Power rank',
    colPowerFull: 'Power score',
    colPowerMove: 'Move',
    colPowerMoveFull: 'Places moved since the last power ranking',
    colTier: 'Tier',
    powerEmpty: 'No team in this power ranking.',
    strengths: 'Strengths',
    risks: 'Risks',
    powerNone: 'Nobody in this league has run a power ranking yet. Run one in Power rankings and it shows here for everyone.',
    powerOpen: 'Luck, odds and win window →',
    powerRunLink: 'Run power rankings →',

    // Class
    classUnread: 'Class ratings could not be read just now.',
    classWord: 'Class',
    classNotReady: 'Class ratings are calculated once a day. The first run has not finished yet — check back tomorrow.',
    classNoWeeks: 'No week has been rated yet. Import a league with weekly matchups and your Class appears after the next finished week.',
    yourClass: 'Your Class',
    yourClassIn: (sport: string) => `Your Class · ${sport}`,
    classLevel: (level: number) => `Class ${level}`,
    classDivision: (division: number) => ` · Division ${division}`,
    rating: 'Rating',
    top: (pct: number) => `Top ${pct}%`,
    ofEstablished: (count: number) => ` of ${en(count)} established managers`,
    matchBefore: 'Public leagues match you with ',
    matchAfter: '. A commissioner can invite you into any league.',
    provisional: 'Provisional',
    provisionalNote: (target: number, left: number) =>
      `Your Class is set once the ± narrows to ${target} — ${left} more points of certainty, which a few more finished weeks bring. Until then no league turns you away.`,
    classSummaryAria: 'Class summary',
    classH2h: 'Head-to-head',
    ratedWeeks: 'Rated weeks',
    onAllFantasy: 'On AllFantasy',
    askMoved: 'Ask Chimmy why I moved',
    classNone: 'You have no rated weeks yet. Import a league with weekly matchups and your Class appears after the next finished week.',
    classOut: 'Sign in to see your own Class and every week behind it.',
    weeksHead: 'Your rated weeks',
    weeksShown: (weeks: number) => `last ${weeks}, newest first`,
    weeksCaption: 'Your rated weeks and how each moved your Class rating',
    colWeek: 'Week',
    colRatingFull: 'Rating change that week, and the rating it left',
    colAllPlay: 'Vs the league',
    colAllPlayFull: 'Teams you outscored that week, every league — what moves the rating',
    colMatchup: 'Matchup',
    colMatchupFull: 'Your head-to-head result that week',
    colLeagues: 'Leagues',
    colLeaguesFull: 'Each league’s share of the week’s change',
    weekKey: (season: number, week: number) => `${season} wk ${week}`,
    now: (rating: number) => `now ${rating}`,
    beat: (wins: string, games: number) => `Beat ${wins} of ${games}`,
    pts: (points: string) => `${points} pts`,
    acrossLeagues: (leagues: number) => `across ${leagues} leagues`,
    leaguesCount: (leagues: number) => `${leagues} leagues`,
    result: (r: 'W' | 'L' | 'T', score: string) => `${r} ${score}`,
    versus: (opponent: string) => `vs ${opponent}`,
    classNow: (level: number) => `Class ${level} now`,
    weeksEmpty: 'No rated weeks yet.',
    ratingMoves: 'How your rating moves',
    ratingMovesBefore: 'Your rating follows how you scored against ',
    ratingMovesBold: 'everyone in your league',
    ratingMovesAfter:
      " that week, not only your matchup — so a win while most of the league outscored you can still lower it, and a loss in a high-scoring week can raise it. Every league you played that week folds into one update; the Leagues column shows each one's share.",
    classFilterOn: 'The managers public leagues match you with.',
    classFilterOff: (divisions: string) => `Show only ${divisions} — who public leagues match you with.`,
    classBoard: 'Class board',
    classBoardWho: 'AllFantasy managers with an established Class',
    colClassFull: 'Class and division',
    colRatingSure: 'Rating and how sure it is',
    colH2hFull: 'Head-to-head record',
    colTop: 'Top',
    colTopFull: 'Share of established managers at or above',
    lvl: (level: number) => `Lvl ${level}`,
    div: (division: number) => `Div ${division}`,
    weeksCount: (weeks: number) => `${weeks} weeks`,
    classBoardEmptyDiv: 'No AllFantasy manager in your divisions has an established Class yet.',
    classBoardEmpty: 'No AllFantasy manager has an established Class yet.',
    classFresh: (rated: number, established: number, calculated: string) =>
      `${en(rated)} managers rated, on AllFantasy or not · ${en(established)} established · calculated ${calculated}`,

    // How Class is rated
    classMethod: 'How Class is rated',
    classM1: 'Every finished week counts',
    classM1Text:
      ' — imported history and leagues played here. A week is rated once your league has moved past it, never while it is still being played.',
    classM2: 'You against the whole league.',
    classM2Text:
      ' Each week compares your score with every team in the league, so who you happened to be scheduled against does not decide it.',
    classM3: 'The field matters.',
    classM3Text: ' Outscoring a strong league moves you more than outscoring a weak one.',
    classM4: '± is how sure we are.',
    classM4Text:
      ' It shrinks as you play and grows back over an offseason. The board ranks by the rating minus twice that, so nobody tops it on a lucky few weeks.',
    classM5: 'Class is your weight class.',
    classM5Text:
      ' Class 1–25 is where you sit among established managers; every five Classes is a Division. Find a League uses this to sort NFL matches by competitive fit.',
    classMethodNote:
      'League-mates who are not on AllFantasy are rated too, from their own weeks. Level, on the other tabs, is how much you have played; Class is how well.',

    // The page around the views
    calculated: (when: string, population: number) =>
      `Calculated ${when} from ${population} ranked ${population === 1 ? 'manager' : 'managers'}`,
    portfolioOut: 'Sign in to see your own portfolio ranking — your score, your XP and every league-season behind them.',
    leagueOut: 'Sign in to see the standings of your own leagues.',

    // Typed into Chimmy's message box for the reader to send
    askBoard: (q: {
      rank: number
      of: number
      board: string
      metric: string
      value: string
      sevenDay: number | null
      rival: { handle: string; value: string } | null
    }) =>
      `I'm #${q.rank} of ${q.of} on the AllFantasy ${q.board} board (${q.metric}: ${q.value})` +
      (q.sevenDay ? `, ${q.sevenDay > 0 ? 'up' : 'down'} ${Math.abs(q.sevenDay)} in 7 days` : '') +
      (q.rival ? `. @${q.rival.handle} is right above me at ${q.rival.value}` : '') +
      '. What is holding my rank back, and what would move it most?',
    askClass: (q: {
      classLevel: number | null
      division: number | null
      rating: number
      rd: number
      record: string
      last: { season: number; week: number; wins: number; games: number; result: 'W' | 'L' | 'T' | null; change: string } | null
    }) =>
      (q.classLevel != null
        ? `My AllFantasy Class is ${q.classLevel} (Division ${q.division}), rating ${q.rating} ±${q.rd}`
        : `My AllFantasy Class is still provisional, rating ${q.rating} ±${q.rd}`) +
      `, head-to-head ${q.record}` +
      (q.last
        ? `. Last rated week (${q.last.season} week ${q.last.week}): I beat ${q.last.wins} of ${q.last.games} teams in my league` +
          (q.last.result ? `, ${q.last.result === 'W' ? 'won' : q.last.result === 'L' ? 'lost' : 'tied'} my matchup` : '') +
          `, rating ${q.last.change}`
        : '') +
      '. Why did my Class rating move, and what decisions would raise it?',
  },
  es: {
    never: 'nunca',
    unknown: 'sin fecha',
    dash: '—',

    notTracked: 'sin registro',
    noChange: 'sin cambios',
    up: (places) => `sube ${es(places, 'puesto', 'puestos')}`,
    down: (places) => `baja ${es(places, 'puesto', 'puestos')}`,
    window_sevenDay: '7 días',
    window_week: 'Esta semana',
    window_season: 'Desde la temporada pasada',
    movesAria: 'Cambio de puesto en la tabla General',
    movesNote: 'Los cambios se registran en la tabla General sin filtros.',

    partsCaption: 'Cómo se forma la puntuación de mánager AF',
    colComponent: 'Componente',
    colMeasured: 'Medición',
    colWeight: 'Peso',
    colPoints: 'Puntos',
    notMeasured: 'sin medir',
    nominal: (pct) => `peso base ${pct}%`,
    managerScore: 'Puntuación de mánager AF',
    confidenceTag: (c) => `Confianza ${CONFIDENCE_ES[c]}`,

    colRank: 'Puesto',
    colManager: 'Mánager',
    colScore: 'Punt.',
    colWinRate: '% de vict.',
    colWinRateFull: '% de victorias ajustado',
    colTitles: 'Títulos',
    colTitlesFull: 'Títulos ganados sobre títulos esperados',
    colPlayoffs: 'Playoffs',
    colPlayoffsFull: 'Presencias en playoffs frente a lo esperado',
    colScoring: 'Anotación',
    colScoringFull: 'Índice de puntuación, 100 es el promedio',
    colSample: 'Muestra',
    colSampleFull: 'Temporadas de liga y partidos con resultados',
    colMove: '7 d',
    colMoveFull: 'Puestos ganados o perdidos en siete días',
    why: 'Por qué',
    colWhyFull: 'Explicar este puesto',
    you: ' (tú)',
    compareTitle: (handle) => `Compara tu trayectoria con la de @${handle}`,
    rowSub: (level, c, updated) => `Niv. ${level} · confianza ${CONFIDENCE_ES[c]}${updated ? ` · datos del ${updated}` : ''}`,
    explainTitle: (rank, handle) => `Explicar el puesto #${rank} de @${handle}`,
    everyone: 'Todos',
    whoAria: 'Quién está en esta tabla',
    divisions: (lo, hi) => (lo === hi ? `División ${lo}` : `Divisiones ${lo}–${hi}`),
    divisionOn: (division) =>
      `Mánagers de la División ${division} y de las divisiones vecinas. No aparecen los que no tienen una Clase establecida.`,
    divisionOff: (division) =>
      `Estás en la División ${division}. Aquí ves a los mánagers con los que te emparejarían las ligas públicas.`,
    boardsAria: 'Tablas',
    sortedBy: (column) => `Orden: ${column}`,
    emptyBelow: (min, filters, more) =>
      `Nadie tiene ${min}+ temporadas de liga con resultados en ${filters}. Baja el mínimo para ver ${more} ${more === 1 ? 'mánager' : 'mánagers'} más.`,
    emptyBoard: (filters) => `Ningún mánager clasificado tiene resultados en ${filters}.`,
    unmeasured: (count) => `${es(count, 'mánager no tiene', 'mánagers no tienen')} nada que esta tabla pueda medir. `,
    movementSince: (day) => `Los cambios se miden con registros diarios guardados desde el ${day}.`,
    movementSoon: 'Los cambios empiezan cuando se guarde el primer registro diario.',
    movementOverall: 'Los cambios solo se muestran en la tabla General sin filtros.',
    freshness: 'Datos',
    boardFresh: (rows, newest, stalest) =>
      `Basado en ${es(rows, 'temporada de liga', 'temporadas de liga')} · última importación: ${newest} · mánager con los datos más antiguos: ${stalest}`,
    youBar: (rank, of) => `Tú · #${rank} de ${of}`,
    whyAsk: '¿Por qué?',

    explainHead: (handle, rank, board) => `Por qué @${handle} es #${rank} en ${board}`,
    close: 'Cerrar',
    explainLine: (s) =>
      `Medido en ${es(s.leagueSeasons, 'temporada de liga', 'temporadas de liga')} con resultados (${es(s.games, 'partido', 'partidos')}, ${es(s.completed, 'completa', 'completas')}) a lo largo de ${es(s.years, 'año', 'años')}` +
      `${s.filters ? `, con el filtro ${s.filters}` : ''}. Tamaño medio de liga: ${s.teams == null ? 'desconocido' : `${s.teams} equipos`}` +
      `${s.playoffPct == null ? '' : `; llega a playoffs el ${s.playoffPct}% de cada liga`}.`,
    explainNote: (newest) =>
      `Datos más recientes de esta fila: ${newest}. La calidad de los rivales no forma parte de la puntuación: el historial importado solo guarda la plantilla de cada mánager, así que la competencia se mide por el tamaño de la liga y su corte de playoffs.`,

    rivalsHead: 'Próximos a superar',
    rivalsDivision: 'en tus divisiones',
    rivalsBoard: (board) => `en ${board}`,
    rivalLine: (level, theirs, yours) => `Niv. ${level} · ${theirs} frente a tu ${yours}`,
    compareCareers: 'Comparar trayectorias',
    headToHead: (last) => `cara a cara${last ? `, el último en ${last}` : ''}`,
    neverPlayed: 'nunca se han enfrentado',

    method_winRate: (pct) => `% de victorias · ${pct}`,
    method_winRateText: ' por partido, así que una temporada de 13 semanas y una de 17 pesan según los partidos jugados.',
    method_scoring: (pct) => `Anotación · ${pct}`,
    method_scoringText: ' puntos por partido frente a equipos del mismo deporte, temporada y formato de puntuación.',
    method_titles: (pct) => `Títulos · ${pct}`,
    method_titlesText: ' frente a la probabilidad de 1 entre N de cada liga, así que las ligas grandes cuentan más.',
    method_playoffs: (pct) => `Playoffs · ${pct}`,
    method_playoffsText: ' frente al corte de playoffs de cada liga.',
    methodNote:
      'La plataforma y el tipo de liga nunca cambian una puntuación: son filtros. Las muestras pequeñas se acercan al promedio. ',
    methodLink: 'Método completo →',

    yourRank: 'Tu nivel',
    noRankYet: 'Nada de lo que has importado tiene todavía el resultado de una temporada. Importa una liga y aquí verás tu XP, tu nivel y tu rango.',
    noRankOut: 'Inicia sesión para ver en qué peldaño estás. Los rangos y sus umbrales son iguales para todos.',
    yourLevel: 'Tu nivel',
    levelOf: (level, of) => `NIVEL ${level} DE ${of}`,
    tierName: (tier) => `Rango ${tier}`,
    progressAria: 'Progreso hacia el siguiente nivel',
    xpToBefore: (xp) => `${n(xp)} XP para `,
    lastRungBefore: (level) => `Nivel ${level}`,
    lastRungAfter: ': el último peldaño.',
    xpStale: (stored, written, computed) =>
      `Tu total guardado es de ${stored == null ? '' : n(stored)} XP, calculado el ${written}. Con las reglas publicadas y las ligas registradas hoy salen ${n(computed)}, la cifra que ves aquí. Coincidirán cuando tu próxima importación recalcule tu nivel.`,
    xpHead: 'De dónde sale tu XP ',
    xpTotal: 'Total',
    xpNote:
      'El XP es una escalera, no una clasificación: las derrotas nunca restan y las temporadas importadas cuentan igual que las ligas jugadas aquí. Los playoffs solo cuentan cuando ya se han jugado partidos.',
    ladder: 'La escalera',
    ladderSize: (levels, tiers) => `${levels} niveles · ${tiers} rangos`,
    here: 'ESTÁS AQUÍ',
    ladderNote: 'Los niveles son absolutos: nadie baja porque otro haya subido.',
    ladderLink: 'Ver cómo se calcula →',

    myScore: 'Mi puntuación AF ',
    outOf: '/ 100',
    onBoard: (rank, of) => `#${rank} de ${of} en la tabla de la comunidad sin filtros.`,
    offBoard: 'Aún no estás en la tabla de la comunidad.',
    scoreSample: (seasons, games, rest) =>
      `${es(seasons, 'temporada de liga', 'temporadas de liga')} con resultados, ${es(games, 'partido', 'partidos')} y ${rest} sin jugar o solo con draft.`,
    mySeasons: 'Mis temporadas de liga',
    rowsCount: (rows) => es(rows, 'fila', 'filas'),
    noResult: 'Sin resultado medido',
    mySeasonsEmpty: (filters) => `No tienes temporadas de liga en ${filters}.`,
    portfolioFresh: (rows, newest, saved, calculated) =>
      `${es(rows, 'temporada de liga', 'temporadas de liga')} · última importación: ${newest} · nivel guardado: ${saved} · calculado: ${calculated}`,
    colSeason: 'Temporada',
    colLeague: 'Liga',
    colPlatform: 'Plataforma',
    colType: 'Tipo',
    colFormat: 'Formato',
    colTeams: 'Equipos',
    colTeamsFull: 'Equipos y corte de playoffs',
    colRecord: 'Récord',
    colPpg: 'PPG',
    colPpgFull: 'Puntos por partido',
    colIndex: 'Índice',
    colIndexFull: 'Índice de puntuación, 100 es el promedio del formato',
    colFinish: 'Final',
    colScoreFull: 'Puntuación de mánager',
    scoreFrom: 'De dónde sale mi puntuación',
    scoreFromEmpty: 'Ninguna temporada de liga de esta vista tiene resultado todavía, así que no hay nada que puntuar.',
    trends: 'Tendencias',
    trendDaily: 'Puesto en 7 días',
    trendDailyEmpty: 'Ningún registro diario de la última semana te incluye.',
    trendDailySoon: 'Los registros diarios aún no han empezado.',
    trendWeekly: 'Puesto semanal',
    weekOf: (day) => `Semana del ${day}`,
    trendWeeklyEmpty: (since) => `Los puntos semanales empiezan el ${since}; aún no hay ninguno.`,
    trendWeeklySoon: 'Los registros semanales aún no han empezado.',
    trendSeason: 'Puntuación por temporada',
    trendCareer: 'Puntuación de la trayectoria',
    through: (season) => `Hasta ${season}`,
    trendSeasonEmpty: 'Ninguna temporada tiene resultado todavía.',
    trendNote: (since) =>
      `Las líneas de temporada y trayectoria se calculan con tus temporadas de liga. Las diarias y semanales salen solo de registros tomados en su momento${since ? `, guardados desde el ${since}` : ''}: nunca se rehacen después.`,

    pickLeague: 'Elige una liga',
    noLeagues: 'Aún no tienes ligas conectadas. Importa una para ver aquí su clasificación.',
    oneLeague: (platform, season) => `Una liga · ${platform} · ${season}`,
    compareTeams: 'Comparar dos equipos',
    otherLeagues: 'Otras ligas',
    leagueNote: 'Solo los resultados de esta liga, ordenados por puntos a favor. El XP y la puntuación de la comunidad no cuentan aquí.',
    standingsUnread: 'No se pudo leer la clasificación de la liga en este momento.',
    standingsOf: (league) => `Clasificación de ${league}`,
    colPointsRank: 'Puesto por puntos',
    colTeam: 'Equipo',
    colPf: 'PF',
    colPfFull: 'Puntos a favor',
    colAvg: 'Prom.',
    colAvgFull: 'Puntos por semana puntuada',
    colWk: 'Sem.',
    colWkFull: 'Puestos ganados o perdidos desde la semana pasada',
    standingsEmpty: 'Ningún equipo de esta liga tiene una semana puntuada todavía.',
    chartTitle: 'Puntos a favor',
    chartSub: 'Los diez primeros, con los datos de la tabla',
    chartValue: 'Puntos',
    leagueFresh: (synced, week, complete) =>
      `última sincronización de la liga: ${synced}${week != null ? ` · hasta la semana ${week}${complete ? ' (temporada completa)' : ''}` : ''}`,

    power: 'Poder',
    powerRun: (week, season, when) => `semana ${week}, ${season} · calculado: ${when}`,
    powerNotRun: 'sin calcular',
    league: 'Liga',
    powerCaption: (league) => `Ranking de poder de ${league}`,
    colPowerRank: 'Puesto por poder',
    colPowerFull: 'Puntuación de poder',
    colPowerMove: 'Cambio',
    colPowerMoveFull: 'Puestos ganados o perdidos desde el último ranking de poder',
    colTier: 'Rango',
    powerEmpty: 'No hay equipos en este ranking de poder.',
    strengths: 'Fortalezas',
    risks: 'Riesgos',
    powerNone: 'Nadie en esta liga ha calculado todavía un ranking de poder. Calcula uno y todos lo verán aquí.',
    powerOpen: 'Suerte, probabilidades y ventana →',
    powerRunLink: 'Calcular el ranking de poder →',

    classUnread: 'No se pudieron leer las Clases en este momento.',
    classWord: 'Clase',
    classNotReady: 'Las Clases se calculan una vez al día. El primer cálculo aún no ha terminado: vuelve mañana.',
    classNoWeeks: 'Aún no se ha calificado ninguna semana. Importa una liga con enfrentamientos semanales y tu Clase aparecerá cuando termine la próxima semana.',
    yourClass: 'Tu Clase',
    yourClassIn: (sport) => `Tu Clase · ${sport}`,
    classLevel: (level) => `Clase ${level}`,
    classDivision: (division) => ` · División ${division}`,
    rating: 'Rating',
    top: (pct) => `Top ${pct}%`,
    ofEstablished: (count) => ` de ${es(count, 'mánager establecido', 'mánagers establecidos')}`,
    matchBefore: 'Las ligas públicas te emparejan con ',
    matchAfter: '. Un comisionado puede invitarte a cualquier liga.',
    provisional: 'Provisional',
    provisionalNote: (target, left) =>
      `Tu Clase se fija cuando el ± baja a ${target}: ${left === 1 ? 'falta 1 punto' : `faltan ${left} puntos`} de certeza, que llegan con unas semanas más. Hasta entonces, ninguna liga te rechaza.`,
    classSummaryAria: 'Resumen de tu Clase',
    classH2h: 'Cara a cara',
    ratedWeeks: 'Semanas calificadas',
    onAllFantasy: 'En AllFantasy',
    askMoved: 'Pregunta a Chimmy por qué cambió',
    classNone: 'Aún no tienes semanas calificadas. Importa una liga con enfrentamientos semanales y tu Clase aparecerá cuando termine la próxima semana.',
    classOut: 'Inicia sesión para ver tu Clase y cada semana que la forma.',
    weeksHead: 'Tus semanas calificadas',
    weeksShown: (weeks) => `las últimas ${weeks}, de la más nueva a la más antigua`,
    weeksCaption: 'Tus semanas calificadas y cómo cambió cada una el rating de tu Clase',
    colWeek: 'Semana',
    colRatingFull: 'Cambio del rating esa semana y el rating que quedó',
    colAllPlay: 'Contra la liga',
    colAllPlayFull: 'Equipos a los que superaste esa semana, en todas tus ligas: es lo que mueve el rating',
    colMatchup: 'Enfrentamiento',
    colMatchupFull: 'Tu resultado cara a cara esa semana',
    colLeagues: 'Ligas',
    colLeaguesFull: 'La parte de cada liga en el cambio de la semana',
    weekKey: (season, week) => `${season} sem. ${week}`,
    now: (rating) => `ahora ${rating}`,
    beat: (wins, games) => `Superaste a ${wins} de ${games}`,
    pts: (points) => `${points} pts`,
    acrossLeagues: (leagues) => `en ${es(leagues, 'liga', 'ligas')}`,
    leaguesCount: (leagues) => es(leagues, 'liga', 'ligas'),
    result: (r, score) => `${{ W: 'Ganaste', L: 'Perdiste', T: 'Empate' }[r]} ${score}`,
    versus: (opponent) => `contra ${opponent}`,
    classNow: (level) => `ahora Clase ${level}`,
    weeksEmpty: 'Aún no hay semanas calificadas.',
    ratingMoves: 'Cómo cambia tu rating',
    ratingMovesBefore: 'Tu rating depende de cómo puntuaste esa semana frente a ',
    ratingMovesBold: 'todos los equipos de tu liga',
    ratingMovesAfter:
      ', no solo frente a tu rival: puede bajar con una victoria si casi toda la liga te superó, y subir con una derrota en una semana de muchos puntos. Todas las ligas que jugaste esa semana se juntan en un solo cambio; la columna Ligas muestra la parte de cada una.',
    classFilterOn: 'Los mánagers con los que te emparejan las ligas públicas.',
    classFilterOff: (divisions) => `Ver solo ${divisions}: con quienes te emparejan las ligas públicas.`,
    classBoard: 'Tabla de Clases',
    classBoardWho: 'Mánagers de AllFantasy con una Clase establecida',
    colClassFull: 'Clase y división',
    colRatingSure: 'Rating y su certeza',
    colH2hFull: 'Récord cara a cara',
    colTop: 'Top',
    colTopFull: 'Parte de los mánagers establecidos en ese nivel o por encima',
    lvl: (level) => `Niv. ${level}`,
    div: (division) => `Div. ${division}`,
    weeksCount: (weeks) => es(weeks, 'semana', 'semanas'),
    classBoardEmptyDiv: 'Ningún mánager de AllFantasy en tus divisiones tiene todavía una Clase establecida.',
    classBoardEmpty: 'Ningún mánager de AllFantasy tiene todavía una Clase establecida.',
    classFresh: (rated, established, calculated) =>
      `${es(rated, 'mánager calificado', 'mánagers calificados')}, estén o no en AllFantasy · ${es(established, 'establecido', 'establecidos')} · calculado: ${calculated}`,

    classMethod: 'Cómo se calcula la Clase',
    classM1: 'Cuenta cada semana terminada',
    classM1Text:
      ': el historial importado y las ligas jugadas aquí. Una semana se califica cuando tu liga ya la ha dejado atrás, nunca mientras se juega.',
    classM2: 'Tú contra toda la liga.',
    classM2Text:
      ' Cada semana se compara tu puntuación con la de todos los equipos de la liga, así que no la decide quién te tocó en el calendario.',
    classM3: 'El nivel de la liga importa.',
    classM3Text: ' Superar a una liga fuerte te mueve más que superar a una débil.',
    classM4: 'El ± indica cuánta certeza hay.',
    classM4Text:
      ' Baja a medida que juegas y vuelve a crecer entre temporadas. La tabla ordena por el rating menos dos veces esa cifra, para que nadie la encabece por unas pocas semanas con suerte.',
    classM5: 'La Clase es tu categoría de peso.',
    classM5Text:
      ' De la 1 a la 25, indica dónde estás entre los mánagers establecidos; cada cinco Clases forman una División. Buscar una liga la usa para ordenar las ligas de NFL según lo competitivas que serían para ti.',
    classMethodNote:
      'Los compañeros de liga que no están en AllFantasy también se califican, con sus propias semanas. El nivel, en las otras pestañas, es cuánto has jugado; la Clase es lo bien que lo haces.',

    calculated: (when, population) => `Calculado el ${when} con ${es(population, 'mánager clasificado', 'mánagers clasificados')}`,
    portfolioOut: 'Inicia sesión para ver tu propia clasificación: tu puntuación, tu XP y cada temporada de liga que las forma.',
    leagueOut: 'Inicia sesión para ver la clasificación de tus ligas.',

    askBoard: (q) =>
      `Soy #${q.rank} de ${q.of} en la tabla ${q.board} de AllFantasy (${q.metric}: ${q.value})` +
      (q.sevenDay ? `, y ${q.sevenDay > 0 ? 'subí' : 'bajé'} ${es(Math.abs(q.sevenDay), 'puesto', 'puestos')} en 7 días` : '') +
      (q.rival ? `. Justo por encima está @${q.rival.handle} con ${q.rival.value}` : '') +
      '. ¿Qué frena mi puesto y qué lo mejoraría más?',
    askClass: (q) =>
      (q.classLevel != null
        ? `Mi Clase en AllFantasy es la ${q.classLevel} (División ${q.division}), con un rating de ${q.rating} ±${q.rd}`
        : `Mi Clase en AllFantasy aún es provisional, con un rating de ${q.rating} ±${q.rd}`) +
      ` y un récord cara a cara de ${q.record}` +
      (q.last
        ? `. En la última semana calificada (semana ${q.last.week} de ${q.last.season}) superé a ${q.last.wins} de ${q.last.games} equipos de mi liga` +
          (q.last.result ? `, ${q.last.result === 'W' ? 'gané' : q.last.result === 'L' ? 'perdí' : 'empaté'} mi enfrentamiento` : '') +
          ` y mi rating cambió ${q.last.change}`
        : '') +
      '. ¿Por qué cambió el rating de mi Clase y qué decisiones lo subirían?',
  },
})
