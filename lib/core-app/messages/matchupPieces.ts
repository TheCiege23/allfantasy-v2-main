import { defineMessages } from '@/lib/i18n/messages'
import type { StatusCode } from '@/lib/core-app/matchupExtrasModel'

/**
 * The pieces the two Matchup screens share (components/matchup-shared/MatchupPieces.tsx): the preview at
 * /core/matchup and the league page at /league/<id>.
 */
const EN_STATUS: Record<StatusCode, { label: string; means: string }> = {
  IR: { label: 'IR', means: 'On injured reserve. He is out for several weeks, not just this one.' },
  OUT: { label: 'Out', means: 'Ruled out. He will not play this week.' },
  D: { label: 'Doubtful', means: 'Very unlikely to play this week.' },
  Q: { label: 'Questionable', means: 'May or may not play. Check again close to kickoff.' },
  GTD: { label: 'Game-time call', means: 'The team decides right before the game.' },
  DTD: { label: 'Day to day', means: 'Hurt, and being checked each day.' },
  PUP: { label: 'PUP', means: 'Not cleared to play yet. He is out for several weeks.' },
  NFI: { label: 'NFI', means: 'Out with an injury from outside football.' },
  SUS: { label: 'Suspended', means: 'Suspended. He cannot play this week.' },
  INJ: { label: 'Injury', means: 'On the injury report, with no decision yet.' },
}

const ES_STATUS: Record<StatusCode, { label: string; means: string }> = {
  IR: { label: 'IR', means: 'En la lista de lesionados. Estará fuera varias semanas, no solo esta.' },
  OUT: { label: 'Fuera', means: 'Descartado. No jugará esta semana.' },
  D: { label: 'Dudoso', means: 'Es muy poco probable que juegue esta semana.' },
  Q: { label: 'En duda', means: 'Puede que juegue o no. Vuelve a revisar cerca del inicio.' },
  GTD: { label: 'Se decide al inicio', means: 'El equipo decide justo antes del partido.' },
  DTD: { label: 'Día a día', means: 'Lesionado; lo revisan cada día.' },
  PUP: { label: 'PUP', means: 'Aún sin alta médica. Estará fuera varias semanas.' },
  NFI: { label: 'NFI', means: 'Fuera por una lesión ajena al fútbol.' },
  SUS: { label: 'Suspendido', means: 'Suspendido. No puede jugar esta semana.' },
  INJ: { label: 'Lesión', means: 'En el reporte de lesiones, sin decisión todavía.' },
}

function enOrdinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

export const matchupPiecesMessages = defineMessages({
  en: {
    status: EN_STATUS,
    ordinal: enOrdinal,
    winTitle: 'Who’s likely to win',
    winYou: 'You',
    winAria: (you: number, name: string, them: number) => `Your chance to win is ${you}%. ${name}: ${them}%.`,
    winWhy: {
      upcoming: 'From both lineups’ projected points. It moves as players score.',
      live: 'From the score now, plus what both sides still have to play.',
      final: 'The week is final.',
    },
    rankTitle: (club: string, rank: string, of: number, pos: string, pts: number) =>
      `${club} ranks ${rank} of ${of} against ${pos}: ${pts} fantasy points allowed per game. 1st is the toughest.`,
    rankTone: { hard: 'Tough', even: 'Average', easy: 'Easy' },
    rankKey: 'Opponent vs his position',
    indoors: 'Dome',
    indoorsTitle: 'Indoors. Weather is not a factor.',
    wind: (mph: number) => `${mph} mph wind`,
    rain: (pct: number) => `${pct}% rain`,
    weatherTitle: 'Forecast',
    reserveTitle: 'Injured reserve',
    reserveNote: 'On the roster, not in the score.',
    taxiTitle: 'Taxi squad',
    slotsUsed: (used: number, of: number) => `${used} of ${of} used`,
    noneOnIr: 'No one on IR',
    noneOnTaxi: 'No one on taxi',
    unknownPlayer: 'Unknown player',
    historyTitle: 'All-time against them',
    historySpan: (from: number, to: number) => (from === to ? `${to} season, every game` : `${from}–${to}, every game in this league`),
    historyTeams: 'Counted by team slot. A slot that changed managers keeps its games.',
    historyLead: { up: 'You lead the series', down: 'They lead the series', even: 'The series is even' },
    historyNone: 'You two have not played before this week.',
    thisSeason: 'This season',
    averageScore: 'Average score',
    streak: { W: (n: number) => (n === 1 ? 'You won the last one' : `You’ve won ${n} in a row`), L: (n: number) => (n === 1 ? 'They won the last one' : `They’ve won ${n} in a row`), T: () => 'The last one was a tie' },
    week: (n: number) => `Week ${n}`,
    playoff: 'Playoffs',
    result: { W: 'Won', L: 'Lost', T: 'Tied' },
    olderSeasons: (n: number) => (n === 1 ? 'Show 1 earlier season' : `Show ${n} earlier seasons`),
  },
  es: {
    status: ES_STATUS,
    ordinal: (n: number) => `${n}.º`,
    winTitle: 'Quién tiene más opciones',
    winYou: 'Tú',
    winAria: (you: number, name: string, them: number) => `Tu probabilidad de ganar es ${you}%. ${name}: ${them}%.`,
    winWhy: {
      upcoming: 'Según los puntos proyectados de las dos alineaciones. Cambia a medida que anotan.',
      live: 'Según el marcador actual y lo que les queda por jugar a los dos.',
      final: 'La semana terminó.',
    },
    rankTitle: (club: string, rank: string, of: number, pos: string, pts: number) =>
      `${club} es ${rank} de ${of} contra ${pos}: permite ${pts} puntos de fantasy por partido. El 1.º es el más difícil.`,
    rankTone: { hard: 'Difícil', even: 'Normal', easy: 'Fácil' },
    rankKey: 'Rival contra su posición',
    indoors: 'Techado',
    indoorsTitle: 'Bajo techo. El clima no influye.',
    wind: (mph: number) => `viento ${mph} mph`,
    rain: (pct: number) => `${pct}% lluvia`,
    weatherTitle: 'Pronóstico',
    reserveTitle: 'Lista de lesionados (IR)',
    reserveNote: 'Están en la plantilla, pero no suman puntos.',
    taxiTitle: 'Taxi squad',
    slotsUsed: (used: number, of: number) => `${used} de ${of} en uso`,
    noneOnIr: 'Nadie en IR',
    noneOnTaxi: 'Nadie en taxi',
    unknownPlayer: 'Jugador desconocido',
    historyTitle: 'Historial completo contra ellos',
    historySpan: (from: number, to: number) => (from === to ? `Temporada ${to}, todos los partidos` : `${from}–${to}, todos los partidos en esta liga`),
    historyTeams: 'Se cuenta por equipo. Si cambió de mánager, conserva sus partidos.',
    historyLead: { up: 'Vas arriba en la serie', down: 'Ellos van arriba en la serie', even: 'La serie está empatada' },
    historyNone: 'No se habían enfrentado antes de esta semana.',
    thisSeason: 'Esta temporada',
    averageScore: 'Puntaje promedio',
    streak: { W: (n: number) => (n === 1 ? 'Ganaste el último' : `Llevas ${n} victorias seguidas`), L: (n: number) => (n === 1 ? 'Ellos ganaron el último' : `Ellos llevan ${n} victorias seguidas`), T: () => 'El último fue empate' },
    week: (n: number) => `Semana ${n}`,
    playoff: 'Playoffs',
    result: { W: 'Ganaste', L: 'Perdiste', T: 'Empate' },
    olderSeasons: (n: number) => (n === 1 ? 'Ver 1 temporada anterior' : `Ver ${n} temporadas anteriores`),
  },
})
