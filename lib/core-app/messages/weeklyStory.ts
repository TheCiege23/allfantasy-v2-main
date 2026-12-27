import { countIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The Weekly Career Story (components/core-app/career/WeeklyStory.tsx, built by
 * lib/core-app/weeklyStoryModel.ts). `head…` is the cover line used when Chimmy has not written one;
 * `…Ask` is the question the last card sends to Chimmy.
 */
const es = countIn('es')
const leagues = (n: number) => `${n} ${n === 1 ? 'league' : 'leagues'}`

export const weeklyStoryMessages = defineMessages({
  en: {
    /** Added to the cover-line prompt (English for the model) when Chimmy must WRITE in another language. */
    writeIn: '',
    headOnlyWin: (league: string, by: number) => `A win in ${league}, by ${by}.`,
    headOnlyLoss: (league: string, by: number) => `A loss in ${league}, by ${by}. Next week.`,
    headOnlyTie: 'A tie. Nobody blinked.',
    headPerfect: (record: string, league: string, by: number) =>
      `A perfect ${record} week. ${league} led the way, by ${by}.`,
    headWinless: (record: string, league: string, by: number) => `A ${record} week. ${league} came closest, by ${by}.`,
    headWinning: (league: string, by: number) => `${league} set the tone, by ${by}.`,
    headLosing: (league: string, by: number) => `${league} got away, by just ${by}.`,
    headEven: 'Dead even.',
    headHighPoint: (league: string) => `${league} was the high point.`,

    actionLineups: 'Set this week’s lineups',
    actionFreeAgents: 'Work the waiver wire',
    closestAsk: (record: string, league: string, by: number) =>
      `Last week I went ${record} and lost ${league} by ${by}. What should I change this week?`,
    weekAsk: (record: string) =>
      `Last week I went ${record} across my leagues. What should I focus on this week?`,

    // The tile and the viewer
    openStory: (week: number) => `Open your week ${week} story`,
    weekShort: 'WK',
    yourStory: (week: number) => `Your week ${week} story`,
    cardCount: (n: number) => `${n} cards · with Chimmy`,
    storyLabel: (week: number) => `Week ${week} story`,
    weekSeason: (week: number, season: number) => `Week ${week} · ${season}`,
    close: 'Close story',
    previous: 'Previous card',
    next: 'Next card',
    tapToContinue: 'Tap to continue',
    paused: 'Paused',
    yourWeek: (week: number) => `Your week ${week}`,
    acrossLeagues: (n: number) => `across ${leagues(n)}`,
    stillPlaying: (n: number) => `${n} still being played`,
    win: 'Win',
    tie: 'Tie',
    loss: 'Loss',
    by: (margin: number) => `by ${margin}`,
    deadLevel: 'dead level',
    thisMatchup: 'This week’s matchup →',
    theRest: 'And the rest',
    moreResults: (n: number, won: number, lost: number) =>
      `more ${n === 1 ? 'result' : 'results'} · ${won} won, ${lost} lost`,
    everyResult: 'Every result →',
    topStarter: 'Your top starter',
    inLeague: (league: string) => `in ${league}`,
    upset: 'Upset',
    upsetNote: 'your chance before kickoff — and you won',
    weeklyAward: 'Weekly award',
    marginWord: 'margin',
    thisWeek: 'This week',
    makeItCount: 'Make it count',
    askLastWeek: 'Ask Chimmy about last week',
  },
  es: {
    writeIn:
      'Write the headline in Spanish, addressing the manager as "tú". Keep every number exactly as written, with a decimal POINT.',
    headOnlyWin: (league, by) => `Una victoria en ${league}, por ${by}.`,
    headOnlyLoss: (league, by) => `Una derrota en ${league}, por ${by}. A la próxima.`,
    headOnlyTie: 'Un empate. Nadie parpadeó.',
    headPerfect: (record, league, by) => `Semana perfecta: ${record}. La mejor fue ${league}, por ${by}.`,
    headWinless: (record, league, by) => `Semana de ${record}. La más cerrada fue ${league}, por ${by}.`,
    headWinning: (league, by) => `${league} marcó la pauta, por ${by}.`,
    headLosing: (league, by) => `${league} se te escapó por solo ${by}.`,
    headEven: 'Todo parejo.',
    headHighPoint: (league) => `Lo mejor fue ${league}.`,

    actionLineups: 'Arma tus alineaciones de esta semana',
    actionFreeAgents: 'Revisa los agentes libres',
    closestAsk: (record, league, by) =>
      `La semana pasada quedé ${record} y perdí ${league} por ${by}. ¿Qué debería cambiar esta semana?`,
    weekAsk: (record) =>
      `La semana pasada quedé ${record} entre todas mis ligas. ¿En qué debería enfocarme esta semana?`,

    openStory: (week) => `Abrir tu historia de la semana ${week}`,
    weekShort: 'SEM',
    yourStory: (week) => `Tu historia de la semana ${week}`,
    cardCount: (n) => `${es(n, 'tarjeta', 'tarjetas')} · con Chimmy`,
    storyLabel: (week) => `Historia de la semana ${week}`,
    weekSeason: (week, season) => `Semana ${week} · ${season}`,
    close: 'Cerrar historia',
    previous: 'Tarjeta anterior',
    next: 'Tarjeta siguiente',
    tapToContinue: 'Toca para continuar',
    paused: 'En pausa',
    yourWeek: (week) => `Tu semana ${week}`,
    acrossLeagues: (n) => `en ${es(n, 'liga', 'ligas')}`,
    stillPlaying: (n) => `${n} ${n === 1 ? 'sigue' : 'siguen'} en juego`,
    win: 'Victoria',
    tie: 'Empate',
    loss: 'Derrota',
    by: (margin) => `por ${margin}`,
    deadLevel: 'igualados',
    thisMatchup: 'El partido de esta semana →',
    theRest: 'Y el resto',
    moreResults: (n, won, lost) =>
      `${n === 1 ? 'resultado' : 'resultados'} más · ${won} ${won === 1 ? 'ganado' : 'ganados'}, ${lost} ${lost === 1 ? 'perdido' : 'perdidos'}`,
    everyResult: 'Todos los resultados →',
    topStarter: 'Tu mejor titular',
    inLeague: (league) => `en ${league}`,
    upset: 'Sorpresa',
    upsetNote: 'tu probabilidad antes de empezar, y ganaste',
    weeklyAward: 'Premio de la semana',
    marginWord: 'de margen',
    thisWeek: 'Esta semana',
    makeItCount: 'Que cuente',
    askLastWeek: 'Repasa la semana con Chimmy',
  },
})
