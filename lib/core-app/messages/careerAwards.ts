import { countIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * Career awards (lib/core-app/careerAwards.ts): names, what each one counts, and its evidence line.
 * The same words go on the award share images, so keep the names short.
 */
const en = countIn('en')
const es = countIn('es')

export const careerAwardMessages = defineMessages({
  en: {
    bronze: 'Bronze',
    silver: 'Silver',
    gold: 'Gold',
    platinum: 'Platinum',
    oneLeague: 'one league',

    ringCollector: 'Ring Collector',
    ringCollectorBlurb: 'Championships won, across every league you have played.',
    ringCollectorOne: 'title',
    ringCollectorMany: 'titles',
    ringCollectorEvidence: (titles: number, leagues: number) =>
      `${en(titles, 'title', 'titles')} across ${en(leagues, 'league', 'leagues')}`,

    dynastyBuilder: 'Dynasty Builder',
    dynastyBuilderBlurb: 'The most titles you have won inside one league.',
    dynastyBuilderOne: 'title in one league',
    dynastyBuilderMany: 'titles in one league',
    dynastyBuilderEvidence: (titles: number, league: string) => `${en(titles, 'title', 'titles')} in ${league}`,

    backToBack: 'Back-to-Back',
    backToBackBlurb: 'Consecutive championships in the same league.',
    backToBackOne: 'straight title',
    backToBackMany: 'straight titles',
    backToBackEvidence: (titles: number, league: string) => `${titles} straight in ${league}`,

    playoffRegular: 'Playoff Regular',
    playoffRegularBlurb: 'Playoff berths in finished seasons whose league recorded its cut.',
    playoffRegularOne: 'berth',
    playoffRegularMany: 'berths',
    playoffRegularEvidence: (berths: number, known: number) =>
      `${en(berths, 'berth', 'berths')} in ${en(known, 'league-season', 'league-seasons')} with a known cut`,

    dynastyDealMaker: 'Dynasty Deal Maker',
    dynastyDealMakerBlurb: 'Trades you made in dynasty leagues.',
    dynastyDealMakerOne: 'dynasty trade',
    dynastyDealMakerMany: 'dynasty trades',
    dynastyDealMakerEvidence: (trades: number, leagues: number) =>
      `${en(trades, 'trade', 'trades')} across ${en(leagues, 'dynasty league', 'dynasty leagues')}`,

    dealMaker: 'Deal Maker',
    dealMakerBlurb: 'Every trade on file for your account.',
    dealMakerOne: 'trade',
    dealMakerMany: 'trades',
    dealMakerEvidence: (trades: number, seasons: number) =>
      `${en(trades, 'trade', 'trades')} over ${en(seasons, 'season', 'seasons')}`,

    ironManager: 'Iron Manager',
    ironManagerBlurb: 'Seasons with at least one finished league.',
    ironManagerOne: 'season',
    ironManagerMany: 'seasons',
    ironManagerEvidence: (seasons: number, span: string | null) =>
      `${en(seasons, 'season', 'seasons')}${span ? `, ${span}` : ''}`,

    centuryClub: 'Century Club',
    centuryClubBlurb: 'Regular-season wins across your career.',
    centuryClubOne: 'win',
    centuryClubMany: 'wins',
    centuryClubEvidence: (wins: number, games: number) => `${en(wins, 'win', 'wins')} in ${en(games, 'game', 'games')}`,

    juggernaut: 'Juggernaut',
    juggernautBlurb: 'League-seasons won at an .800 clip or better over at least ten games.',
    juggernautOne: 'dominant season',
    juggernautMany: 'dominant seasons',
    juggernautEvidence: (seasons: number, unbeaten: number) =>
      `${en(seasons, 'season', 'seasons')} at .800 or better${unbeaten ? `, ${unbeaten} unbeaten` : ''}`,

    portfolioManager: 'Portfolio Manager',
    portfolioManagerBlurb: 'The most leagues you have finished in a single year.',
    portfolioManagerOne: 'league in a year',
    portfolioManagerMany: 'leagues in a year',
    portfolioManagerEvidence: (leagues: number, year: number | null) =>
      `${en(leagues, 'league', 'leagues')} finished${year ? ` in ${year}` : ''}`,

    multiSport: 'Multi-Sport',
    multiSportBlurb: 'Sports you have finished a season in.',
    multiSportOne: 'sport',
    multiSportMany: 'sports',

    crossPlatform: 'Cross-Platform',
    crossPlatformBlurb: 'Platforms you have finished a season on.',
    crossPlatformOne: 'platform',
    crossPlatformMany: 'platforms',

    // The share images only (components/career/AwardShareCard.tsx).
    imageAward: 'ALLFANTASY CAREER AWARD',
    imageCabinet: 'ALLFANTASY TROPHY CABINET',
    imageTitles: 'TITLES',
    imageRecord: 'RECORD',
    imageSeasons: 'SEASONS',
    imageAwards: 'AWARDS',
  },
  es: {
    bronze: 'Bronce',
    silver: 'Plata',
    gold: 'Oro',
    platinum: 'Platino',
    oneLeague: 'una liga',

    ringCollector: 'Coleccionista de anillos',
    ringCollectorBlurb: 'Campeonatos ganados en todas las ligas que has jugado.',
    ringCollectorOne: 'título',
    ringCollectorMany: 'títulos',
    ringCollectorEvidence: (titles, leagues) => `${es(titles, 'título', 'títulos')} en ${es(leagues, 'liga', 'ligas')}`,

    dynastyBuilder: 'Constructor de dinastías',
    dynastyBuilderBlurb: 'La mayor cantidad de títulos que has ganado en una misma liga.',
    dynastyBuilderOne: 'título en una misma liga',
    dynastyBuilderMany: 'títulos en una misma liga',
    dynastyBuilderEvidence: (titles, league) => `${es(titles, 'título', 'títulos')} en ${league}`,

    backToBack: 'Títulos al hilo',
    backToBackBlurb: 'Campeonatos consecutivos en la misma liga.',
    backToBackOne: 'título seguido',
    backToBackMany: 'títulos seguidos',
    backToBackEvidence: (titles, league) => `${titles} seguidos en ${league}`,

    playoffRegular: 'Fijo en playoffs',
    playoffRegularBlurb: 'Presencias en playoffs en temporadas terminadas cuya liga registró el corte.',
    playoffRegularOne: 'presencia en playoffs',
    playoffRegularMany: 'presencias en playoffs',
    playoffRegularEvidence: (berths, known) =>
      `${es(berths, 'presencia', 'presencias')} en ${es(known, 'temporada de liga', 'temporadas de liga')} con corte conocido`,

    dynastyDealMaker: 'Negociador dynasty',
    dynastyDealMakerBlurb: 'Intercambios que hiciste en ligas dynasty.',
    dynastyDealMakerOne: 'intercambio en dynasty',
    dynastyDealMakerMany: 'intercambios en dynasty',
    dynastyDealMakerEvidence: (trades, leagues) =>
      `${es(trades, 'intercambio', 'intercambios')} en ${es(leagues, 'liga dynasty', 'ligas dynasty')}`,

    dealMaker: 'Negociador',
    dealMakerBlurb: 'Todos los intercambios registrados en tu cuenta.',
    dealMakerOne: 'intercambio',
    dealMakerMany: 'intercambios',
    dealMakerEvidence: (trades, seasons) =>
      `${es(trades, 'intercambio', 'intercambios')} en ${es(seasons, 'temporada', 'temporadas')}`,

    ironManager: 'Mánager de hierro',
    ironManagerBlurb: 'Temporadas con al menos una liga terminada.',
    ironManagerOne: 'temporada',
    ironManagerMany: 'temporadas',
    ironManagerEvidence: (seasons, span) => `${es(seasons, 'temporada', 'temporadas')}${span ? `, ${span}` : ''}`,

    centuryClub: 'Club de los cien',
    centuryClubBlurb: 'Victorias de temporada regular en toda tu trayectoria.',
    centuryClubOne: 'victoria',
    centuryClubMany: 'victorias',
    centuryClubEvidence: (wins, games) => `${es(wins, 'victoria', 'victorias')} en ${es(games, 'partido', 'partidos')}`,

    juggernaut: 'Arrollador',
    juggernautBlurb: 'Temporadas de liga con al menos 80% de victorias en diez partidos o más.',
    juggernautOne: 'temporada dominante',
    juggernautMany: 'temporadas dominantes',
    juggernautEvidence: (seasons, unbeaten) =>
      `${es(seasons, 'temporada', 'temporadas')} con 80% de victorias o más${unbeaten ? `, ${es(unbeaten, 'invicta', 'invictas')}` : ''}`,

    portfolioManager: 'Mánager multiliga',
    portfolioManagerBlurb: 'La mayor cantidad de ligas que has terminado en un solo año.',
    portfolioManagerOne: 'liga en un año',
    portfolioManagerMany: 'ligas en un año',
    portfolioManagerEvidence: (leagues, year) =>
      `${es(leagues, 'liga terminada', 'ligas terminadas')}${year ? ` en ${year}` : ''}`,

    multiSport: 'Multideporte',
    multiSportBlurb: 'Deportes en los que has terminado una temporada.',
    multiSportOne: 'deporte',
    multiSportMany: 'deportes',

    crossPlatform: 'Multiplataforma',
    crossPlatformBlurb: 'Plataformas en las que has terminado una temporada.',
    crossPlatformOne: 'plataforma',
    crossPlatformMany: 'plataformas',

    imageAward: 'PREMIO DE ALLFANTASY',
    imageCabinet: 'VITRINA DE TROFEOS DE ALLFANTASY',
    imageTitles: 'TÍTULOS',
    imageRecord: 'RÉCORD',
    imageSeasons: 'TEMPORADAS',
    imageAwards: 'PREMIOS',
  },
})
