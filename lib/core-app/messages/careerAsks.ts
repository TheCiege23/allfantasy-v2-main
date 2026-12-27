import { countIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The "Ask Chimmy" chips on Career and League career (lib/core-app/careerChimmy.ts). A `…Label` is
 * the chip; the matching `…Ask` is the question it sends, written in the reader's own voice.
 */
const es = countIn('es')
const times = (n: number) => `${n} ${n === 1 ? 'time' : 'times'}`
const weeks = (n: number) => `${n} ${n === 1 ? 'week' : 'weeks'}`

export const careerAskMessages = defineMessages({
  en: {
    title: 'Ask Chimmy about your career',
    importLabel: 'Backfill my history',
    importAsk:
      'Which of my past leagues can I import from Sleeper, ESPN, Yahoo, Fantrax, MFL or Fleaflicker to build my career?',
    firstSeasonLabel: 'Plan my first season',
    firstSeasonAsk: 'This is my first season on AllFantasy. What should I focus on to win my league?',
    bestShotLabel: 'Best title shot this year',
    bestShotAsk:
      'Which of my live leagues gives me the best shot at a title this season, and what should I do in it this week?',
    convertLabel: 'Turn playoffs into titles',
    convertAsk: (playoffs: number, titles: number) =>
      `I've made the playoffs ${playoffs} times but won ${titles} ${titles === 1 ? 'title' : 'titles'}. What should I change to convert more playoff runs into championships?`,
    repeatLabel: (season: number) => `Repeat my ${season}`,
    repeatAsk: (season: number, league: string, record: string) =>
      `What made my ${season} ${league} season (${record}) work, and how do I repeat it?`,
    platformsLabel: 'Where am I strongest?',
    platformsAsk: (a: string, b: string, more: boolean) =>
      `Compare my results on ${a} and ${b}${more ? ' and my other platforms' : ''}. Where am I strongest, and why?`,
    weaknessLabel: 'My biggest weakness',
    weaknessAsk: 'Looking at my whole fantasy career, what is my biggest weakness as a manager?',

    winHereLabel: (league: string) => `How do I win ${league}?`,
    winHereAsk: (league: string) => `Based on my history in ${league}, what do I need to do differently to win it?`,
    rivalLabel: (rival: string) => `Beat ${rival}`,
    rivalAsk: (rival: string, losses: number, meetings: number, league: string) =>
      `${rival} has beaten me ${times(losses)} in ${meetings} meetings in ${league}. How do I beat them next time?`,
    gradeLabel: (letter: string) => `Why a ${letter} trade grade?`,
    gradeAsk: (league: string, letter: string, sample: string) =>
      `My career trade grade in ${league} is ${letter} (${sample}). What is dragging it down, and how do I trade better here?`,
    leagueRepeatAsk: (league: string, season: number, wins: number, losses: number) =>
      `My best season in ${league} was ${season} (${wins}-${losses}). What worked that year?`,

    surviveLabel: 'How do I avoid the chop?',
    surviveAsk: (league: string, survived: number, finish: string, field: number) =>
      `In ${league} (a Guilly league) I have survived ${weeks(survived)} this season, finishing ${finish} of ${field} on average. How do I stay out of the bottom spot this week?`,
    winScoresAsk: (league: string) =>
      `Based on my weekly scores in ${league}, what do I need to do differently to finish at the top?`,
    finishLabel: 'Why am I finishing here?',
    finishAsk: (league: string, finish: string, field: number, played: number, topScores: number) =>
      `In ${league} my average weekly finish is ${finish} of ${field} across ${weeks(played)}, with ${topScores} top ${topScores === 1 ? 'score' : 'scores'}. What is holding my weekly score back?`,
  },
  es: {
    title: 'Pregúntale a Chimmy sobre tu trayectoria',
    importLabel: 'Completar mi historial',
    importAsk:
      '¿Cuáles de mis ligas pasadas puedo importar de Sleeper, ESPN, Yahoo, Fantrax, MFL o Fleaflicker para armar mi trayectoria?',
    firstSeasonLabel: 'Planear mi primera temporada',
    firstSeasonAsk: 'Esta es mi primera temporada en AllFantasy. ¿En qué debería enfocarme para ganar mi liga?',
    bestShotLabel: 'Mi mejor opción de título este año',
    bestShotAsk:
      '¿Cuál de mis ligas activas me da la mejor opción de ganar un título esta temporada, y qué debería hacer en ella esta semana?',
    convertLabel: 'Convertir playoffs en títulos',
    convertAsk: (playoffs, titles) =>
      `He llegado a los playoffs ${es(playoffs, 'vez', 'veces')}, pero gané ${es(titles, 'título', 'títulos')}. ¿Qué debería cambiar para convertir más playoffs en campeonatos?`,
    repeatLabel: (season) => `Repetir mi ${season}`,
    repeatAsk: (season, league, record) =>
      `¿Qué hizo que funcionara mi temporada ${season} en ${league} (${record}), y cómo la repito?`,
    platformsLabel: '¿Dónde soy más fuerte?',
    platformsAsk: (a, b, more) =>
      `Compara mis resultados en ${a} y ${b}${more ? ' y mis otras plataformas' : ''}. ¿Dónde soy más fuerte y por qué?`,
    weaknessLabel: 'Mi mayor debilidad',
    weaknessAsk: 'Mirando toda mi trayectoria en fantasy, ¿cuál es mi mayor debilidad como mánager?',

    winHereLabel: (league) => `¿Cómo gano ${league}?`,
    winHereAsk: (league) => `Según mi historial en ${league}, ¿qué tengo que hacer distinto para ganarla?`,
    rivalLabel: (rival) => `Ganarle a ${rival}`,
    rivalAsk: (rival, losses, meetings, league) =>
      `${rival} me ha ganado ${es(losses, 'vez', 'veces')} en ${es(meetings, 'partido', 'partidos')} en ${league}. ¿Cómo le gano la próxima vez?`,
    gradeLabel: (letter) => `¿Por qué una ${letter} en intercambios?`,
    gradeAsk: (league, letter, sample) =>
      `Mi nota de intercambios en ${league} es ${letter} (${sample}). ¿Qué la está bajando y cómo hago mejores intercambios aquí?`,
    leagueRepeatAsk: (league, season, wins, losses) =>
      `Mi mejor temporada en ${league} fue ${season} (${wins}-${losses}). ¿Qué funcionó ese año?`,

    surviveLabel: '¿Cómo evito que me eliminen?',
    surviveAsk: (league, survived, finish, field) =>
      `En ${league} (una liga Guilly) he sobrevivido ${es(survived, 'semana', 'semanas')} esta temporada, con un puesto promedio de ${finish} de ${field}. ¿Cómo evito quedar en último lugar esta semana?`,
    winScoresAsk: (league) =>
      `Según mis puntos semanales en ${league}, ¿qué tengo que hacer distinto para terminar arriba?`,
    finishLabel: '¿Por qué termino en este puesto?',
    finishAsk: (league, finish, field, played, topScores) =>
      `En ${league} mi puesto semanal promedio es ${finish} de ${field} en ${es(played, 'semana', 'semanas')}, y ${topScores === 1 ? 'una vez hice' : `${topScores} veces hice`} la puntuación más alta. ¿Qué está frenando mi puntuación semanal?`,
  },
})
