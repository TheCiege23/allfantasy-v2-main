import { countIn, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * Career → Record book (lib/core-app/careerRecordBook.ts).
 *
 * ⚠ THE WEEKLY HALF IS STORED IN ENGLISH. `careerRecordsSummary` saves the finished sentences, so a
 * reader in another language gets them through `weeklyRecordsIn`, which rebuilds each one from its
 * `key`. Everything else is written in the reader's language when the page is built.
 */
const es = countIn('es')
const enN = numberIn('en')
const esN = numberIn('es')

export const careerRecordBookMessages = defineMessages({
  en: {
    sectionScoring: 'Scoring',
    sectionStreaks: 'Streaks',
    sectionSeasons: 'Seasons',
    sectionTrades: 'Trades',
    sectionDrafts: 'Drafts',
    sectionRivalries: 'Rivalries',

    // Weekly games (stored)
    'high-week': 'Highest single week',
    'low-week': 'Lowest single week',
    blowout: 'Biggest blowout',
    closest: 'Closest win',
    'worst-loss': 'Heaviest defeat',
    'win-streak': 'Longest win streak',
    'loss-streak': 'Longest losing streak',
    'rival-most': 'Most-played opponent',
    'rival-best': 'Best record vs one opponent',
    'rival-worst': 'Toughest opponent',
    weekOf: (league: string, week: number, season: number) => `${league} · week ${week}, ${season}`,
    gamesValue: (n: number) => `${n} gms`,
    meetings: (name: string, n: number) => `${name} · ${n} meetings`,
    unnamedManager: 'Unnamed manager',

    // Seasons
    'best-record': 'Best regular season',
    'most-points-season': 'Most points in a season',
    'best-ppg': 'Best points per game',
    'league-titles': 'Most titles in one league',
    'title-streak': 'Consecutive titles',
    'playoff-streak': 'Consecutive playoff berths',
    'busiest-year': 'Most leagues finished in a year',
    champion: 'champion',
    games: (n: number) => `${n} games`,
    inARow: (n: number) => `${n} in a row`,
    seasons: (n: number) => `${n} seasons`,

    // Trades
    'trades-season': 'Most trades in a season',
    'trade-size': 'Biggest trade by pieces moved',
    'trade-best': 'Best trade',
    'trade-worst': 'Trade that hurt most',
    acrossLeagues: (season: number) => `${season} · across your leagues`,
    assets: (n: number) => `${n} assets`,
    leagueNotOnFile: 'league not on file',
    points: (signed: string) => `${signed} pts`,
    got: (players: string) => `got ${players}`,
    gave: (players: string) => `gave ${players}`,
    nowGrade: (grade: string) => `now ${grade}`,
    picksWord: 'picks',

    // Drafts
    'draft-best': 'Best draft',
    'draft-worst': 'Toughest draft',
    'draft-steal': 'Best value pick',
    'draft-picks': 'Draft picks on file',
    picksGraded: (n: number) => `${n} picks graded`,
    roundPick: (round: number, pick: number) => `round ${round}, pick ${pick}`,
    picksOnFile: (n: number) => enN(n),
    picksOnFileNote: 'every pick your teams made in drafts we have imported',

    // Records we cannot show yet
    missingAdds: 'Most waiver adds in a season',
    missingAddsWhy:
      'waiver claims are stored per league as settings and pending claims, not as a per-manager transaction ledger we can count across seasons',
    missingRostered: 'Most leagues rostering one player at once',
    missingRosteredWhy:
      'roster snapshots are current-state only — there is no historical roster table to ask "in week 9 of 2024, how many of my teams held him"',
    missingDraftGrades: 'Draft grades',
    missingDraftGradesWhy:
      'draft report cards exist only for Sleeper leagues whose draft report has been built — none of yours has one yet',
  },
  es: {
    sectionScoring: 'Puntuación',
    sectionStreaks: 'Rachas',
    sectionSeasons: 'Temporadas',
    sectionTrades: 'Intercambios',
    sectionDrafts: 'Drafts',
    sectionRivalries: 'Rivalidades',

    'high-week': 'Semana con más puntos',
    'low-week': 'Semana con menos puntos',
    blowout: 'Mayor paliza',
    closest: 'Victoria más ajustada',
    'worst-loss': 'Derrota más abultada',
    'win-streak': 'Racha de victorias más larga',
    'loss-streak': 'Racha de derrotas más larga',
    'rival-most': 'Rival al que más has enfrentado',
    'rival-best': 'Mejor récord contra un rival',
    'rival-worst': 'Rival más difícil',
    weekOf: (league, week, season) => `${league} · semana ${week}, ${season}`,
    // Big type in half a phone's width, like "gms": the long words broke onto a second line.
    gamesValue: (n) => `${n} part.`,
    meetings: (name, n) => `${name} · ${es(n, 'partido', 'partidos')}`,
    unnamedManager: 'Mánager sin nombre',

    'best-record': 'Mejor temporada regular',
    'most-points-season': 'Más puntos en una temporada',
    'best-ppg': 'Más puntos por partido',
    'league-titles': 'Más títulos en una misma liga',
    'title-streak': 'Títulos consecutivos',
    'playoff-streak': 'Playoffs consecutivos',
    'busiest-year': 'Más ligas terminadas en un año',
    champion: 'campeón',
    games: (n) => es(n, 'partido', 'partidos'),
    inARow: (n) => `${n} seguidos`,
    seasons: (n) => `${n} temp.`,

    'trades-season': 'Más intercambios en una temporada',
    'trade-size': 'Intercambio con más piezas',
    'trade-best': 'Mejor intercambio',
    'trade-worst': 'Intercambio que más te costó',
    acrossLeagues: (season) => `${season} · en todas tus ligas`,
    assets: (n) => es(n, 'pieza', 'piezas'),
    leagueNotOnFile: 'liga sin registrar',
    points: (signed) => `${signed} pts`,
    got: (players) => `recibiste ${players}`,
    gave: (players) => `diste ${players}`,
    nowGrade: (grade) => `ahora ${grade}`,
    picksWord: 'selecciones',

    'draft-best': 'Mejor draft',
    'draft-worst': 'Draft más flojo',
    'draft-steal': 'Selección de más valor',
    'draft-picks': 'Selecciones de draft registradas',
    picksGraded: (n) => es(n, 'selección evaluada', 'selecciones evaluadas'),
    roundPick: (round, pick) => `ronda ${round}, selección ${pick}`,
    picksOnFile: (n) => esN(n),
    picksOnFileNote: 'todas las selecciones de tus equipos en los drafts que hemos importado',

    missingAdds: 'Más jugadores agregados en una temporada',
    missingAddsWhy:
      'los reclamos se guardan por liga como ajustes y reclamos pendientes, no como un historial por mánager que podamos contar entre temporadas',
    missingRostered: 'Más ligas con el mismo jugador a la vez',
    missingRosteredWhy:
      'solo guardamos las plantillas actuales, así que no hay un historial al que preguntarle «en la semana 9 de 2024, ¿cuántos de mis equipos lo tenían?»',
    missingDraftGrades: 'Notas de draft',
    missingDraftGradesWhy:
      'los informes de draft solo existen para ligas de Sleeper cuyo informe ya se generó, y ninguna de las tuyas lo tiene todavía',
  },
})
