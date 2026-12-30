import type { PlayoffBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import { defineMessages } from '@/lib/i18n/messages'
import type { RankSection } from '@/lib/core-app/railArrange'

/**
 * One league row in the league rail (components/core-app/RailRowBody.tsx).
 */

/** 1st, 2nd, 3rd, 4th … and 11th/12th/13th, which are the ones a naive rule gets wrong. */
function ordinal(n: number): string {
  const teens = n % 100
  if (teens >= 11 && teens <= 13) return `${n}th`
  const unit = n % 10
  if (unit === 1) return `${n}st`
  if (unit === 2) return `${n}nd`
  if (unit === 3) return `${n}rd`
  return `${n}th`
}

/** A chance as a whole percent, never a false 0 or 100. */
function chance(pct: number): string {
  if (pct > 0 && pct < 1) return '<1%'
  if (pct > 99 && pct < 100) return '>99%'
  return `${Math.round(pct)}%`
}

export const railRowMessages = defineMessages({
  en: {
    sideTitle: (pricedFrom: number | null, starterCount: number): string => pricedFrom == null
      ? 'Weekly baseline projection unavailable · live score is shown separately'
      : `Weekly baseline projection from AllFantasy for ${pricedFrom} of ${starterCount} starters under this league’s scoring · live score is shown separately`,
    /* The same, when the number is the plain projection rather than AllFantasy's own. */
    sideTitlePlain: (pricedFrom: number | null, starterCount: number): string =>
      `Projection for ${pricedFrom ?? 0} of ${starterCount} starters this week · live score is shown separately`,
    /* The small label in front of each side's projected total. */
    projShort: 'proj',
    byCategory: 'Categories',
    /* RailStanding */
    noHeadToHead: 'no head-to-head — rank not yet measurable',
    tiedPrefix: 'T-',
    rank: (n: number): string => ordinal(n),
    of: ' of ',
    tiedLowest: 'tied lowest',
    chopLine: (team: string, value: string) => `Lowest: ${team} · ${value}`,
    toPass: (team: string, value: string) => `To pass: ${team} · ${value}`,
    weeksLeft: (n: number) => (n === 1 ? '1 week left' : `${n} weeks left`),
    /* The draft time ("Mon 8pm"): the locale, and how the clock reads — English drops the space and lowercases AM/PM. */
    dateLocale: 'en-US',
    shortTime: (time: string): string => time.replace(/\s?([AP])M$/i, (_, h: string) => `${h.toLowerCase()}m`),
    /* The rail header's week ("Week 8"), which arrives in English from the server. */
    weekLabel: (label: string): string => label,
    onTheBlock: 'on the block',
    bottomOfLeague: 'bottom of the league',
    overTheCut: (margin: string) => `+${margin} over the cut`,
    overLast: (margin: string) => `+${margin} over last`,
    cutPosition: 'cut position',
    placesClear: (n: number): string => `${n} ${n === 1 ? 'place' : 'places'} clear`,
    onPoints: 'on points',
    onProjection: 'on projection',
    /* A best-ball league ranks on projected finals: banked points plus the best lineup still possible. */
    onBestBallProvisional: 'on projected best-ball final · provisional',
    onBestBallFinal: 'on final best-ball points',
    /* RailGuillotine */
    ofAlive: (n: number) => ` of ${n} alive`,
    choppedWeek: (week: number) => `Chopped wk ${week}`,
    chopped: 'Chopped',
    eliminated: 'eliminated',
    draft: 'Draft',
    seasonNotStarted: 'Season not started',
    firstChopWeekLower: (week: number) => `first chop wk ${week}`,
    aliveCount: (n: number) => `${n} alive`,
    firstChopWeek: (week: number) => `First chop wk ${week}`,
    noChopsYet: 'no chops yet',
    noScoresYet: 'no scores yet',
    inChopZone: 'in the chop zone',
    toSafety: (margin: string) => `${margin} to safety`,
    tiedAtLine: 'tied at the line',
    aboveChop: (margin: string) => `+${margin} above chop`,
    alive: 'alive',
    /* An imported elimination league that has knocked you out (railRecordRank.ts `knockedOutWeek`). */
    knockedOutWeek: (week: number) => `Knocked out · Week ${week}`,
    /* RailRowBody */
    syncPaused: 'Sync paused',
    updatesDelayed: 'Updates delayed',
    delayedNote: (n: number) => `Updates delayed in ${n} ${n === 1 ? 'league' : 'leagues'}`,
    lastResult: 'Last result',
    /* Between the two managers of a head-to-head. */
    vs: 'VS',
    /* The pill beside a league whose scores are moving right now. */
    live: 'LIVE',
    /* Flags on a league that needs you (urgencyBadges.ts). */
    noPlayoffMatch: 'No leagues match. Choose All to clear filters.',
    playoffFilter: 'Filter by playoff position',
    playoffs: 'Playoffs',
    playoffAll: 'All leagues',
    bracketGroup: 'Bracket status',
    titleRace: 'Still in the title race',
    titleShort: 'In the race',
    playoffRace: (n: number) => n === 1 ? '1 league still in play' : n + ' leagues still in play',
    championshipWeek: 'Championship week',
    titleGames: (n: number) => n === 1 ? 'You’re in the title game' : `You’re in ${n} title games`,
    playoffMore: (n: number) => n === 1 ? '1 more league still in play' : n + ' more leagues still in play',
    playoffFinished: 'No active playoff runs',
    playoffView: 'View leagues',
    playoffActions: 'Playoff actions',
    playoffAction: (kind: 'final' | 'lineup' | 'trade' | 'waivers') => ({
      final: 'Championship matchup', lineup: 'Check lineup', trade: 'Offer expires', waivers: 'Waiver run',
    })[kind],
    playoffProblem: (issue: 'empty' | 'out' | 'both') => ({
      empty: 'Empty slot', out: 'Starter unavailable', both: 'Empty slot and unavailable starter',
    })[issue],
    yourLineup: 'Check your lineup',
    starterKickoff: 'Kickoff',
    moreActions: (n: number) => n === 1 ? '1 more playoff action' : n + ' more playoff actions',
    fewerActions: 'Show fewer',
    standingsGroup: 'Standings',
    bracketShort: (status: PlayoffBracketStatus) => ({ clinched: 'Clinched', competing: 'Still competing', contention: 'In the final', eliminated: 'Eliminated', champion: 'Champion' })[status],
    playoffIn: 'In position',
    playoffOut: 'Outside',
    playoffInside: 'In playoff position',
    playoffOutside: 'Outside playoff spots',
    playoffLine: (n: number) => 'Top ' + n,
    playoffPriorities: 'Playoff priorities',
    bracketStatus: (status: PlayoffBracketStatus) => ({ clinched: 'Playoff spot clinched', competing: 'Still competing', eliminated: 'Eliminated', contention: 'In the title game', champion: 'Champion' })[status],
    fixLineup: 'Fix lineup',
    tradeOffer: 'Trade offer',
    /* The same facts /leagues shows a dot for (leagueDot.ts): a draft under way, a starter in doubt. */
    drafting: 'Drafting',
    checkLineup: 'Check lineup',
    /* The head-to-head's tooltip: a tap there opens the Matchup screen. */
    openMatchup: 'Open matchup',
    /* The odds bar's accessible name. */
    winOdds: (pct: number) => `${pct}% chance to win`,
    /* Appended to a flagged league row's accessible name, which the visible flags sit inside. */
    attentionAria: (kinds: ReadonlyArray<string>) =>
      `${kinds.includes('lineup') ? ', lineup needs fixing' : ''}${kinds.includes('check') ? ', check your lineup' : ''}${kinds.includes('drafting') ? ', draft under way' : ''}${kinds.includes('offer') ? ', trade offer waiting' : ''}`,
    /* Appended to the collapsed rail's hover text, where colour alone was the only status signal. */
    attentionTitle: (kinds: ReadonlyArray<string>) =>
      [kinds.includes('lineup') ? 'Fix lineup' : '', kinds.includes('check') ? 'Check lineup' : '', kinds.includes('drafting') ? 'Drafting' : '', kinds.includes('offer') ? 'Trade offer' : '']
        .filter(Boolean)
        .join(' · '),
    /* One word under a flagged crest on the collapsed rail (railTileFlag.ts) — it has ~60px to say it in. */
    flagShort: (kind: 'lineup' | 'check' | 'drafting' | 'offer'): string =>
      kind === 'lineup' ? 'Fix' : kind === 'check' ? 'Check' : kind === 'drafting' ? 'Draft' : 'Offer',
    /* Appended to a row's accessible name when its league chat has unread messages. */
    unreadAria: (count: string) => `, ${count} unread chat ${count === '1' ? 'message' : 'messages'}`,
    /* The favorites section at the top of the list (pinned leagues). */
    favoritesHeading: 'Favorites',
    favoritesShort: 'Favorites',
    /* The "Needs you" section at the very top: leagues with a lineup to fix or an offer waiting. */
    needsHeading: 'Needs you',
    needsShort: 'Needs you',
    /* The playoff order's blocks (railArrange.ts `playoffSections`). The short form fits the 42px collapsed list. */
    rankHeading: (section: RankSection): string =>
      ({ hunt: 'In the hunt', place: 'Final place', picks: 'Next draft', keepers: 'Keepers', redraft: 'Redraft' })[section],
    rankShort: (section: RankSection): string =>
      ({ hunt: 'Hunt', place: 'Place', picks: 'Draft', keepers: 'Keep', redraft: 'Redraft' })[section],
    /* Which order the list is in, offered only while a playoff order exists. */
    orderGroup: 'League order',
    orderPlayoffs: 'Playoff order',
    orderMine: 'My order',
    /* The line that says why a league sits where it does (leagueListRank.ts). */
    factTitle: (pct: number): string => `${chance(pct)} to win the title`,
    factWins: (n: number): string => `${n} ${n === 1 ? 'win' : 'wins'} from the title`,
    factAlive: (n: number): string => `Still alive · ${n} left`,
    /* A league with no playoffs, where first place wins it. */
    factFirst: (behind: number, tied: boolean): string => (behind === 0 ? (tied ? 'Tied for 1st place' : 'In 1st place') : `${behind} ${behind === 1 ? 'win' : 'wins'} behind 1st`),
    factPlayoffs: (pct: number): string => `${chance(pct)} to make the playoffs`,
    factFinished: (place: number): string => (place === 1 ? 'Champion' : `Finished ${ordinal(place)}`),
    factPlace: (best: number, worst: number): string =>
      worst === best ? `Can finish ${ordinal(best)}` : `Can finish ${ordinal(best)}${worst === best + 1 ? ' or ' : ' to '}${ordinal(worst)}`,
    factPick: (season: number, round: number, slot: number | null): string =>
      slot != null ? `Best ${season} pick: about ${round}.${String(slot).padStart(2, '0')}` : `Best ${season} pick: round ${round}`,
    factNoPicks: (season: number): string => `No ${season} picks`,
    factMissed: 'Missed the playoffs',
    factKeeper: 'See who to keep',
    /* While the lineup check is still on its way: the block it will fill, so rows do not appear from nowhere. */
    needsChecking: 'Checking what needs you…',
    /* The lineup check failed: an empty "Needs you" would read as "nothing to fix". */
    needsUnknown: "Couldn't check lineups right now",
    sectionToggleAria: (name: string, count: number, folded: boolean) =>
      `${name}, ${count} ${count === 1 ? 'league' : 'leagues'} — ${folded ? 'show' : 'hide'}`,
    /* Filter chips above the list. */
    noScopeMatch: 'No leagues match. Choose All to reset.',
    hostedSource: 'On AF', syncedSource: 'Synced',
    filterGroupAria: 'Filter leagues',
    filterLabel: (f: 'all' | 'live' | 'commissioner' | 'needs'): string =>
      f === 'all' ? 'All' : f === 'live' ? 'Live' : f === 'commissioner' ? 'Commissioner' : 'Needs action',
    holdHint: 'Drag a league to reorder it, or press and hold (right-click) it to pin, move or hide it.',
    /* The same hint while the list is in playoff order, where a drag would not stay. */
    holdHintRanked: 'Press and hold (right-click) a league to pin or hide it.',
    /* This week's projections on the league picker's rows. */
    projectedScore: (you: string, them: string | null): string => (them == null ? `Projected ${you}` : `Projected ${you} to ${them}`),
    /* The Pin and Move sheet. */
    menuTitle: (name: string) => `Options for ${name}`,
    menuClose: 'Close',
    pin: 'Pin to top',
    unpin: 'Unpin',
    moveUp: 'Move up',
    moveDown: 'Move down',
    reorder: 'Reorder leagues',
    reorderHint: 'Drag ⠿ to put your leagues in order.',
    hide: 'Hide from this list',
    /* An Exile Island row, in place of a matchup. */
    exileTokens: (tokens: number, need: number | null, week: number | null): string =>
      need != null && week != null
        ? `${tokens} of ${need} tokens · return after week ${week}`
        : `${tokens} ${tokens === 1 ? 'token' : 'tokens'}`,
    exileOnIsland: (count: number): string => (count === 0 ? 'Nobody on the island yet' : `${count} on the island`),
    hideNote: 'Bring it back any time in Settings.',
    hiddenCount: (n: number) => `${n} hidden · Settings`,
    hiddenCountAria: (n: number) => `${n} hidden ${n === 1 ? 'league' : 'leagues'} — manage in Settings`,
    menuDone: 'Done',
    yourTeam: 'Your team',
    opponentNotNamed: 'opponent not named',
    espnUnavailable: 'Matchup unavailable from ESPN',
    matchupNotAvailable: 'Matchup not available yet',
    loadingWeek: 'Loading this week…',
  },
  es: {
    sideTitle: (pricedFrom, starterCount) => pricedFrom == null
      ? 'Proyección base semanal no disponible · el marcador en vivo se muestra aparte'
      : `Proyección base semanal de AllFantasy con ${pricedFrom} de ${starterCount} titulares según la puntuación de esta liga · el marcador en vivo se muestra aparte`,
    sideTitlePlain: (pricedFrom, starterCount) =>
      `Proyección con ${pricedFrom ?? 0} de ${starterCount} titulares esta semana · el marcador en vivo se muestra aparte`,
    projShort: 'proy',
    byCategory: 'Categorías',
    noHeadToHead: 'sin enfrentamiento directo: posición aún no medible',
    tiedPrefix: 'E-',
    rank: (n) => `#${n}`,
    of: ' de ',
    tiedLowest: 'empatado en el último lugar',
    chopLine: (team, value) => `Más bajo: ${team} · ${value}`,
    toPass: (team, value) => `Por superar: ${team} · ${value}`,
    weeksLeft: (n) => (n === 1 ? 'queda 1 semana' : `quedan ${n} semanas`),
    dateLocale: 'es-US',
    shortTime: (time) => time,
    weekLabel: (label) => label.replace(/^Week (\d+)/, 'Semana $1'),
    onTheBlock: 'en la línea de corte',
    bottomOfLeague: 'último de la liga',
    overTheCut: (margin) => `+${margin} sobre el corte`,
    overLast: (margin) => `+${margin} sobre el último`,
    cutPosition: 'posición de corte',
    placesClear: (n) => `${n} ${n === 1 ? 'puesto' : 'puestos'} de margen`,
    onPoints: 'por puntos',
    onProjection: 'por proyección',
    onBestBallProvisional: 'por final proyectado de best ball · provisional',
    onBestBallFinal: 'por puntos finales de best ball',
    ofAlive: (n) => ` de ${n} vivos`,
    choppedWeek: (week) => `Eliminado sem ${week}`,
    chopped: 'Eliminado',
    eliminated: 'fuera de la liga',
    draft: 'Draft',
    seasonNotStarted: 'Temporada sin empezar',
    firstChopWeekLower: (week) => `primer corte sem ${week}`,
    aliveCount: (n) => `${n} vivos`,
    firstChopWeek: (week) => `Primer corte sem ${week}`,
    noChopsYet: 'sin cortes aún',
    noScoresYet: 'sin puntos todavía',
    inChopZone: 'en zona de corte',
    toSafety: (margin) => `${margin} para salvarse`,
    tiedAtLine: 'empatado en la línea',
    aboveChop: (margin) => `+${margin} sobre el corte`,
    alive: 'vivo',
    knockedOutWeek: (week) => `Eliminado · semana ${week}`,
    syncPaused: 'Sincronización en pausa',
    updatesDelayed: 'Actualizaciones retrasadas',
    delayedNote: (n) => `Actualizaciones retrasadas en ${n} ${n === 1 ? 'liga' : 'ligas'}`,
    lastResult: 'Último resultado',
    vs: 'VS',
    live: 'EN VIVO',
    noPlayoffMatch: 'No hay ligas que coincidan. Elige Todas para borrar los filtros.',
    playoffFilter: 'Filtrar por posición de playoffs',
    playoffs: 'Playoffs',
    playoffAll: 'Todas las ligas',
    bracketGroup: 'Estado de playoffs',
    titleRace: 'En la lucha por el título',
    titleShort: 'En la lucha',
    playoffRace: (n: number) => n === 1 ? '1 liga en juego' : n + ' ligas en juego',
    championshipWeek: 'Semana de finales',
    titleGames: (n: number) => n === 1 ? 'Estás en la final' : `Estás en ${n} finales`,
    playoffMore: (n: number) => n === 1 ? '1 liga más sigue en juego' : n + ' ligas más siguen en juego',
    playoffFinished: 'Sin playoffs activos',
    playoffView: 'Ver ligas',
    playoffActions: 'Acciones de playoffs',
    playoffAction: (kind: 'final' | 'lineup' | 'trade' | 'waivers') => ({
      final: 'Duelo por el título', lineup: 'Revisar alineación', trade: 'Vence la oferta', waivers: 'Procesamiento de reclamos',
    })[kind],
    playoffProblem: (issue: 'empty' | 'out' | 'both') => ({
      empty: 'Puesto vacío', out: 'Titular no disponible', both: 'Puesto vacío y titular no disponible',
    })[issue],
    yourLineup: 'Revisar tu alineación',
    starterKickoff: 'Inicio',
    moreActions: (n: number) => n === 1 ? '1 acción más de playoffs' : n + ' acciones más de playoffs',
    fewerActions: 'Mostrar menos',
    standingsGroup: 'Posiciones',
    bracketShort: (status: PlayoffBracketStatus) => ({ clinched: 'Clasificado', competing: 'En competencia', contention: 'En la final', eliminated: 'Eliminado', champion: 'Campeón' })[status],
    playoffIn: 'En puestos',
    playoffOut: 'Fuera',
    playoffInside: 'En puestos de playoffs',
    playoffPriorities: 'Prioridades de playoffs',
    bracketStatus: (status: PlayoffBracketStatus) => ({ clinched: 'Clasificado a playoffs', competing: 'Sigue en competencia', eliminated: 'Eliminado', contention: 'En la final', champion: 'Campeón' })[status],
    playoffOutside: 'Fuera de puestos de playoffs',
    playoffLine: (n: number) => 'Primeros ' + n,
    fixLineup: 'Corregir la alineación',
    tradeOffer: 'Oferta de intercambio',
    drafting: 'En el draft',
    checkLineup: 'Revisar la alineación',
    openMatchup: 'Abrir el enfrentamiento',
    winOdds: (pct) => `${pct}% de probabilidad de ganar`,
    attentionAria: (kinds) =>
      `${kinds.includes('lineup') ? ', hay que corregir la alineación' : ''}${kinds.includes('check') ? ', revisa tu alineación' : ''}${kinds.includes('drafting') ? ', draft en curso' : ''}${kinds.includes('offer') ? ', oferta de intercambio pendiente' : ''}`,
    attentionTitle: (kinds) =>
      [kinds.includes('lineup') ? 'Corregir la alineación' : '', kinds.includes('check') ? 'Revisar la alineación' : '', kinds.includes('drafting') ? 'En el draft' : '', kinds.includes('offer') ? 'Oferta de intercambio' : '']
        .filter(Boolean)
        .join(' · '),
    flagShort: (kind) =>
      kind === 'lineup' ? 'Corregir' : kind === 'check' ? 'Revisar' : kind === 'drafting' ? 'Draft' : 'Oferta',
    unreadAria: (count) => `, ${count} ${count === '1' ? 'mensaje' : 'mensajes'} de chat sin leer`,
    favoritesHeading: 'Favoritas',
    favoritesShort: 'Favoritas',
    needsHeading: 'Te necesitan',
    needsShort: 'Te necesitan',
    rankHeading: (section) =>
      ({ hunt: 'En la pelea', place: 'Puesto final', picks: 'Próximo draft', keepers: 'Keepers', redraft: 'Redraft' })[section],
    rankShort: (section) =>
      ({ hunt: 'Pelea', place: 'Puesto', picks: 'Draft', keepers: 'Keep', redraft: 'Redraft' })[section],
    orderGroup: 'Orden de las ligas',
    orderPlayoffs: 'Orden de playoffs',
    orderMine: 'Mi orden',
    factTitle: (pct) => `${chance(pct)} de ganar el título`,
    factWins: (n) => `A ${n} ${n === 1 ? 'victoria' : 'victorias'} del título`,
    factAlive: (n) => `Sigues con vida · quedan ${n}`,
    factFirst: (behind, tied) => (behind === 0 ? (tied ? 'Empate en el 1.er lugar' : 'En 1.er lugar') : `A ${behind} ${behind === 1 ? 'victoria' : 'victorias'} del 1.º`),
    factPlayoffs: (pct) => `${chance(pct)} de entrar a playoffs`,
    factFinished: (place) => (place === 1 ? 'Campeón' : `Terminó ${place}.º`),
    factPlace: (best, worst) =>
      worst === best ? `Puede terminar ${best}.º` : `Puede terminar ${best}.º ${worst === best + 1 ? 'o' : 'a'} ${worst}.º`,
    factPick: (season, round, slot) =>
      slot != null ? `Mejor selección ${season}: cerca de ${round}.${String(slot).padStart(2, '0')}` : `Mejor selección ${season}: ronda ${round}`,
    factNoPicks: (season) => `Sin selecciones ${season}`,
    factMissed: 'No entró a playoffs',
    factKeeper: 'Mira a quién conservar',
    needsChecking: 'Revisando qué te necesita…',
    needsUnknown: 'No pudimos revisar las alineaciones',
    sectionToggleAria: (name, count, folded) =>
      `${name}, ${count} ${count === 1 ? 'liga' : 'ligas'} — ${folded ? 'mostrar' : 'ocultar'}`,
    noScopeMatch: 'Ninguna liga coincide. Elige Todas para restablecer.',
    hostedSource: 'En AF', syncedSource: 'Sincronizadas',
    filterGroupAria: 'Filtrar ligas',
    filterLabel: (f) =>
      f === 'all' ? 'Todas' : f === 'live' ? 'En vivo' : f === 'commissioner' ? 'Comisionado' : 'Requieren acción',
    holdHint: 'Arrastra una liga para reordenarla, o mantenla pulsada (clic derecho) para fijarla, moverla u ocultarla.',
    holdHintRanked: 'Mantén pulsada una liga (clic derecho) para fijarla u ocultarla.',
    projectedScore: (you, them) => (them == null ? `Proyección ${you}` : `Proyección ${you} a ${them}`),
    menuTitle: (name) => `Opciones de ${name}`,
    menuClose: 'Cerrar',
    pin: 'Fijar arriba',
    unpin: 'Quitar de arriba',
    moveUp: 'Subir',
    moveDown: 'Bajar',
    reorder: 'Reordenar ligas',
    reorderHint: 'Arrastra ⠿ para ordenar tus ligas.',
    hide: 'Ocultar de esta lista',
    exileTokens: (tokens, need, week) =>
      need != null && week != null
        ? `${tokens} de ${need} fichas · regreso tras la semana ${week}`
        : `${tokens} ${tokens === 1 ? 'ficha' : 'fichas'}`,
    exileOnIsland: (count) => (count === 0 ? 'Nadie en la isla todavía' : `${count} en la isla`),
    hideNote: 'Puedes volver a mostrarla en Ajustes.',
    hiddenCount: (n) => `${n} ${n === 1 ? 'oculta' : 'ocultas'} · Ajustes`,
    hiddenCountAria: (n) => `${n} ${n === 1 ? 'liga oculta' : 'ligas ocultas'}; gestiónalas en Ajustes`,
    menuDone: 'Listo',
    yourTeam: 'Tu equipo',
    opponentNotNamed: 'rival sin nombre',
    espnUnavailable: 'ESPN no devolvió un calendario de enfrentamientos para esta liga',
    matchupNotAvailable: 'sin enfrentamiento directo registrado esta semana',
    loadingWeek: 'Cargando esta semana…',
  },
})
