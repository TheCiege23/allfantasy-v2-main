import { defineMessages } from '@/lib/i18n/messages'
import type { RoundName } from '@/lib/core-app/playoffBoardModel'

/**
 * The playoff brackets (components/matchup-shared/PlayoffBracket.tsx) and the one sentence about where
 * you are in them.
 *
 * ⚠ THE LOWER BRACKET NEVER SAYS WHO MOVES ON. In a toilet bowl the LOSER does, and the platform's stored
 * bracket does not say which kind it is, so an open slot there reads "From 1 vs 7", not "Winner of".
 */
const EN_ROUND: Record<RoundName, string> = { first: 'First round', quarter: 'Quarterfinals', semi: 'Semifinals', final: 'Final' }
const ES_ROUND: Record<RoundName, string> = { first: 'Primera ronda', quarter: 'Cuartos de final', semi: 'Semifinales', final: 'Final' }

function enOrdinal(n: number): string {
  const tens = n % 100
  return tens >= 11 && tens <= 13 ? `${n}th` : `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

export const playoffBracketMessages = defineMessages({
  en: {
    title: 'Playoff brackets',
    championship: 'Championship bracket',
    consolation: 'Consolation bracket',
    championshipNote: (teams: number) => `Top ${teams} teams play for the title.`,
    consolationNote: 'Everyone else plays on here.',
    projected: 'If the season ended today',
    round: EN_ROUND,
    titleGame: 'Championship',
    weeks: (w: readonly number[]) => (w.length > 1 ? `Weeks ${w[0]}–${w[w.length - 1]}` : `Week ${w[0] ?? ''}`),
    live: 'Live',
    final: 'Final',
    bye: 'Bye',
    byes: (n: number): string => (n === 1 ? 'First-round bye' : 'First-round byes'),
    you: 'You',
    winnerOf: (a: string, b: string) => `Winner of ${a} vs ${b}`,
    loserOf: (a: string, b: string) => `Loser of ${a} vs ${b}`,
    fromGame: (a: string, b: string) => `From ${a} vs ${b}`,
    open: 'To be decided',
    vs: 'vs',
    seed: (n: number) => `Seed ${n}`,
    place: (n: number) => `${enOrdinal(n)}-place game`,
    otherPlace: 'Placement game',
    placements: 'Also being played',
    champion: 'Champion',
    bracketWinner: 'Bracket winner',
    yours: 'Your game',
    pathAria: 'Where you stand',
    path: {
      champion: 'You won the championship.',
      consolationWon: 'You won the consolation bracket.',
      playing: (week: string, opponent: string, wins: number) =>
        wins === 1 ? `${week}: beat ${opponent} and you win the championship.` : `${week}: you play ${opponent}. You’re ${wins} wins from the title.`,
      waiting: (week: string, wins: number) => `You’re through. You play next in ${week}, ${wins === 1 ? 'one win' : `${wins} wins`} from the title.`,
      placement: (week: string, place: string) => `Out of the title race. ${week}: you play for ${place}.`,
      placementAny: (week: string) => `Out of the title race. You still have a game in ${week}.`,
      out: (name: string | null) => (name ? `Your season is over. ${name} knocked you out.` : 'Your season is over.'),
      missed: 'You missed the playoffs, and you have no games left.',
      consolation: (week: string, opponent: string) => `You missed the playoffs. ${week}: you play ${opponent} in the consolation bracket.`,
      consolationWaiting: (week: string) => `You missed the playoffs. Your next consolation game is in ${week}.`,
      projectedIn: (seed: number, bye: boolean) => `You’d be in as the ${enOrdinal(seed)} seed${bye ? ', with a first-round bye' : ''}.`,
      projectedOut: (seed: number, cut: number) => `You’re ${enOrdinal(seed)}. The top ${cut} make it.`,
      next: (names: string) => `Win and you get ${names}.`,
      or: ' or ',
    },
    placeWord: (n: number) => `${enOrdinal(n)} place`,
  },
  es: {
    title: 'Cuadros de playoffs',
    championship: 'Cuadro por el campeonato',
    consolation: 'Cuadro de consolación',
    championshipNote: (teams: number) => `Los ${teams} mejores equipos juegan por el título.`,
    consolationNote: 'Aquí siguen jugando los demás.',
    projected: 'Si la temporada terminara hoy',
    round: ES_ROUND,
    titleGame: 'Campeonato',
    weeks: (w: readonly number[]) => (w.length > 1 ? `Semanas ${w[0]}–${w[w.length - 1]}` : `Semana ${w[0] ?? ''}`),
    live: 'En vivo',
    final: 'Final',
    bye: 'Descansa',
    byes: (n: number) => (n === 1 ? 'Descansa en la primera ronda' : 'Descansan en la primera ronda'),
    you: 'Tú',
    winnerOf: (a: string, b: string) => `Ganador de ${a} vs ${b}`,
    loserOf: (a: string, b: string) => `Perdedor de ${a} vs ${b}`,
    fromGame: (a: string, b: string) => `Del ${a} vs ${b}`,
    open: 'Por definir',
    vs: 'vs',
    seed: (n: number) => `Puesto ${n}`,
    place: (n: number) => `Partido por el ${n}.º lugar`,
    otherPlace: 'Partido por puesto',
    placements: 'También se juega',
    champion: 'Campeón',
    bracketWinner: 'Ganador del cuadro',
    yours: 'Tu partido',
    pathAria: 'Cómo vas',
    path: {
      champion: 'Ganaste el campeonato.',
      consolationWon: 'Ganaste el cuadro de consolación.',
      playing: (week: string, opponent: string, wins: number) =>
        wins === 1 ? `${week}: si le ganas a ${opponent}, eres campeón.` : `${week}: juegas contra ${opponent}. Estás a ${wins} victorias del título.`,
      waiting: (week: string, wins: number) => `Ya avanzaste. Tu próximo partido es en la ${week.toLowerCase()}, a ${wins === 1 ? 'una victoria' : `${wins} victorias`} del título.`,
      placement: (week: string, place: string) => `Fuera de la pelea por el título. ${week}: juegas por el ${place}.`,
      placementAny: (week: string) => `Fuera de la pelea por el título. Aún tienes un partido en la ${week.toLowerCase()}.`,
      out: (name: string | null) => (name ? `Se acabó tu temporada. Te eliminó ${name}.` : 'Se acabó tu temporada.'),
      missed: 'No llegaste a los playoffs y no te quedan partidos.',
      consolation: (week: string, opponent: string) => `No llegaste a los playoffs. ${week}: juegas contra ${opponent} en el cuadro de consolación.`,
      consolationWaiting: (week: string) => `No llegaste a los playoffs. Tu próximo partido de consolación es en la ${week.toLowerCase()}.`,
      projectedIn: (seed: number, bye: boolean) => `Entrarías en el puesto ${seed}${bye ? ' y descansarías en la primera ronda' : ''}.`,
      projectedOut: (seed: number, cut: number) => `Vas en el puesto ${seed}. Entran los ${cut} mejores.`,
      next: (names: string) => `Si ganas, te toca ${names}.`,
      or: ' o ',
    },
    placeWord: (n: number) => `${n}.º lugar`,
  },
})
