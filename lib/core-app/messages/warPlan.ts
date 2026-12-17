import { defineMessages } from '@/lib/i18n/messages'
import type { WarHorizon } from '@/lib/core-app/warRoomFront'
import type { WarSituation, WarStep, WarTrackStop } from '@/lib/core-app/warPlanModel'

/** The War Room's one plan (components/core-app/screens/WarPlanCard.tsx). */
type Step<K extends WarStep['kind']> = Extract<WarStep, { kind: K }>
const list = (names: readonly string[], or: string) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} ${or} ${names[names.length - 1]}`)
const pct = (n: number) => `${Math.round(n)}%`

export const warPlanMessages = defineMessages({
  en: {
    heading: 'Your plan',
    purpose: 'Where you stand in this league, and what to do next.',
    situation: {
      title_run: 'Playing for the title',
      bye: 'On a bye',
      placement: 'Out of the title race',
      consolation: 'Missed the playoffs',
      season_over: 'Season over',
      won: 'Winner',
      bubble: 'On the bubble',
      contender: 'On track for the playoffs',
      clinched: 'Playoffs clinched',
      long_shot: 'Long shot',
      eliminated: 'Out of the race',
    } as Record<WarSituation, string>,
    focus: (s: WarSituation, h: WarHorizon): string => {
      const keeps = h === 'carries_over'
      switch (s) {
        case 'title_run':
          return 'Put everything into this week. Next year can wait.'
        case 'bye':
          return 'No game this week. Get your lineup ready for the next one.'
        case 'placement':
        case 'consolation':
          return keeps ? 'The title is gone, but your roster isn’t. Finish the year, then build next year’s team.' : 'Play out your last games. Rosters start over next year.'
        case 'season_over':
        case 'eliminated':
          return keeps ? 'This year is done. Everything now is about next year’s team.' : 'This year is done, and rosters start over next year.'
        case 'won':
          return keeps ? 'Enjoy it. Then decide how to keep this team on top.' : 'Enjoy it. Rosters start over next year.'
        case 'bubble':
          return 'Every game counts. Win now and worry about next year later.'
        case 'contender':
          return 'You’re likely in. Protect your spot and get stronger for the playoffs.'
        case 'clinched':
          return 'You’re in. Now build the best lineup for the playoffs.'
        case 'long_shot':
          return keeps ? 'You’d need a run to get in, so start on next year’s team now.' : 'You’d need a run to get in. Win this week and see.'
      }
    },
    odds: (playoff: number, title: number) => `${pct(playoff)} to make the playoffs · ${pct(title)} to win it all`,
    trackAria: 'Your playoff weeks',
    track: { won: 'Won', lost: 'Lost', now: 'Now', bye: 'Bye', ahead: 'Next', closed: 'Out' } as Record<WarTrackStop['state'], string>,
    win_game: {
      title: (s: Step<'win_game'>) => `Beat ${s.opponent}${s.week ? ` in week ${s.week}` : ''}`,
      detail: (s: Step<'win_game'>) =>
        s.forTitle
          ? 'Win and you’re the champion.'
          : s.next.length
            ? `Win and you get ${list(s.next, 'or')}.`
            : s.odds
              ? `A win puts your playoff chance at ${pct(s.odds.ifWin)}. A loss, ${pct(s.odds.ifLose)}.`
              : 'See how your lineups compare, player by player.',
      cta: 'See the matchup',
    },
    get_healthy: {
      title: (s: Step<'get_healthy'>) => `Get ready for week ${s.week}`,
      detail: () => 'Check who’s hurt and fill any hole before your next game.',
      cta: 'Open your team',
    },
    best_lineup: {
      title: () => 'Set your best lineup',
      detail: () => 'One loss ends it. Make sure nobody you start is hurt or sitting out.',
      cta: 'Open your team',
    },
    play_it_out: {
      title: (s: Step<'play_it_out'>) => `Play ${s.opponent}${s.week ? ` in week ${s.week}` : ''}`,
      detail: () => 'It can’t win the title, but it still counts in your history with them.',
      cta: 'See the matchup',
    },
    trade_now: {
      title: (s: Step<'trade_now'>) =>
        ({ buy: 'Trade for a starter', consolidate: 'Turn depth into one better starter', sell: 'Trade veterans for youth and picks' })[s.intent],
      detail: (s: Step<'trade_now'>) =>
        s.weeksLeft === 0 ? 'This is the last week to trade.' : `Trades close after week ${s.deadlineWeek}. ${s.weeksLeft === 1 ? 'One week' : `${s.weeksLeft} weeks`} left.`,
      cta: 'Open trades',
    },
    roster_direction: {
      title: (s: Step<'roster_direction'>) =>
        ({ buy_win_now: 'Go for it next year', sell_for_youth: 'Get younger', balanced: 'Keep your core together' })[s.posture],
      detail: (s: Step<'roster_direction'>) =>
        `${{
          buy_win_now: 'Your roster is ready to win. Use picks to add starters.',
          sell_for_youth: 'Move aging starters for young players and picks.',
          balanced: 'You don’t need a rebuild. Make small upgrades.',
        }[s.posture]}${s.tradesClosed ? ' Trades are closed for now, so pick your targets.' : ''}`,
      cta: 'Plan trades',
    },
    rookie_pick: {
      title: () => 'Check your rookie pick',
      detail: (s: Step<'rookie_pick'>) => (s.early > 0 ? `You hold ${s.early} early ${s.early === 1 ? 'pick' : 'picks'}. See the draft order.` : 'See where you’d pick in the draft order.'),
      cta: 'See the draft order',
    },
    keepers: {
      title: (s: Step<'keepers'>) => (s.max === 1 ? 'Choose your keeper' : `Choose your ${s.max} keepers`),
      detail: (s: Step<'keepers'>) => `Best value right now: ${list(s.names, 'and')}.`,
      cta: 'Open your team',
    },
    fresh_start: {
      title: () => 'See how you finished',
      detail: () => 'Nobody on this roster carries over.',
      cta: 'Open standings',
    },
    managersHint: 'records, form, trades and picks',
    more: 'your record against this opponent, the race, FAAB, how this league is won',
  },
  es: {
    heading: 'Tu plan',
    purpose: 'Cómo vas en esta liga y qué hacer ahora.',
    situation: {
      title_run: 'Juegas por el título',
      bye: 'Descansas esta semana',
      placement: 'Fuera de la pelea por el título',
      consolation: 'Fuera de los playoffs',
      season_over: 'Temporada terminada',
      won: 'Ganador',
      bubble: 'En el límite',
      contender: 'Camino a los playoffs',
      clinched: 'Clasificado a los playoffs',
      long_shot: 'Con pocas opciones',
      eliminated: 'Eliminado',
    },
    focus: (s, h) => {
      const keeps = h === 'carries_over'
      switch (s) {
        case 'title_run':
          return 'Pon todo en esta semana. El próximo año puede esperar.'
        case 'bye':
          return 'No juegas esta semana. Prepara tu alineación para el próximo partido.'
        case 'placement':
        case 'consolation':
          return keeps ? 'El título ya no, pero tu plantilla sigue. Termina el año y arma el equipo del próximo.' : 'Juega tus últimos partidos. El próximo año se empieza de cero.'
        case 'season_over':
        case 'eliminated':
          return keeps ? 'Este año se acabó. Ahora todo es para el equipo del próximo año.' : 'Este año se acabó y el próximo se empieza de cero.'
        case 'won':
          return keeps ? 'Disfrútalo. Después decide cómo mantener arriba a este equipo.' : 'Disfrútalo. El próximo año se empieza de cero.'
        case 'bubble':
          return 'Cada partido cuenta. Gana ahora y piensa luego en el próximo año.'
        case 'contender':
          return 'Es probable que entres. Cuida tu lugar y llega más fuerte a los playoffs.'
        case 'clinched':
          return 'Ya estás dentro. Ahora arma la mejor alineación para los playoffs.'
        case 'long_shot':
          return keeps ? 'Necesitas una buena racha para entrar, así que empieza ya con el equipo del próximo año.' : 'Necesitas una buena racha para entrar. Gana esta semana y ya verás.'
      }
    },
    odds: (playoff, title) => `${pct(playoff)} de llegar a los playoffs · ${pct(title)} de ganar el título`,
    trackAria: 'Tus semanas de playoffs',
    track: { won: 'Ganaste', lost: 'Perdiste', now: 'Ahora', bye: 'Descansas', ahead: 'Sigue', closed: 'Fuera' },
    win_game: {
      title: (s) => `Gánale a ${s.opponent}${s.week ? ` en la semana ${s.week}` : ''}`,
      detail: (s) =>
        s.forTitle
          ? 'Si ganas, eres campeón.'
          : s.next.length
            ? `Si ganas, te toca ${list(s.next, 'o')}.`
            : s.odds
              ? `Si ganas, tu opción de playoffs queda en ${pct(s.odds.ifWin)}. Si pierdes, en ${pct(s.odds.ifLose)}.`
              : 'Compara las alineaciones, jugador por jugador.',
      cta: 'Ver el enfrentamiento',
    },
    get_healthy: {
      title: (s) => `Prepárate para la semana ${s.week}`,
      detail: () => 'Revisa quién está lesionado y cubre los huecos antes de tu próximo partido.',
      cta: 'Abrir tu equipo',
    },
    best_lineup: {
      title: () => 'Arma tu mejor alineación',
      detail: () => 'Una derrota y se acabó. Asegúrate de que ningún titular esté lesionado o sin jugar.',
      cta: 'Abrir tu equipo',
    },
    play_it_out: {
      title: (s) => `Juega contra ${s.opponent}${s.week ? ` en la semana ${s.week}` : ''}`,
      detail: () => 'No da el título, pero sí cuenta en tu historial contra ese equipo.',
      cta: 'Ver el enfrentamiento',
    },
    trade_now: {
      title: (s) => ({ buy: 'Consigue un titular', consolidate: 'Cambia profundidad por un titular mejor', sell: 'Cambia veteranos por jóvenes y selecciones' })[s.intent],
      detail: (s) =>
        s.weeksLeft === 0
          ? 'Esta es la última semana para intercambiar.'
          : `Los intercambios cierran después de la semana ${s.deadlineWeek}. ${s.weeksLeft === 1 ? 'Queda una semana' : `Quedan ${s.weeksLeft} semanas`}.`,
      cta: 'Abrir intercambios',
    },
    roster_direction: {
      title: (s) => ({ buy_win_now: 'Ve por el título el próximo año', sell_for_youth: 'Rejuvenece tu equipo', balanced: 'Mantén tu base' })[s.posture],
      detail: (s) =>
        `${{
          buy_win_now: 'Tu plantilla está lista para ganar. Usa selecciones para sumar titulares.',
          sell_for_youth: 'Cambia titulares veteranos por jugadores jóvenes y selecciones.',
          balanced: 'No necesitas reconstruir. Haz mejoras pequeñas.',
        }[s.posture]}${s.tradesClosed ? ' Los intercambios están cerrados por ahora: elige tus objetivos.' : ''}`,
      cta: 'Planear intercambios',
    },
    rookie_pick: {
      title: () => 'Revisa tu selección de novatos',
      detail: (s) => (s.early > 0 ? `Tienes ${s.early} ${s.early === 1 ? 'selección temprana' : 'selecciones tempranas'}. Mira el orden del draft.` : 'Mira en qué puesto elegirías en el draft.'),
      cta: 'Ver el orden del draft',
    },
    keepers: {
      title: (s) => (s.max === 1 ? 'Elige tu keeper' : `Elige tus ${s.max} keepers`),
      detail: (s) => `Los de mejor valor ahora: ${list(s.names, 'y')}.`,
      cta: 'Abrir tu equipo',
    },
    fresh_start: {
      title: () => 'Mira cómo terminaste',
      detail: () => 'Nadie de esta plantilla continúa.',
      cta: 'Abrir la tabla',
    },
    managersHint: 'récords, racha, intercambios y selecciones',
    more: 'tu historial contra este rival, la carrera, el FAAB, cómo se gana esta liga',
  },
})
