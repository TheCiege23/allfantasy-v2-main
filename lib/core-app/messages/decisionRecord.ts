import { defineMessages } from '@/lib/i18n/messages'

/**
 * Career → "Your decision record" (components/core-app/career/DecisionRecordCard.tsx). `ask…` build the
 * question the card's button sends to Chimmy, in the reader's own voice.
 */
const c = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const decisionRecordMessages = defineMessages({
  en: {
    title: 'Your decision record',
    emptyLede:
      'Ask Chimmy who to start, or let AutoCoach suggest a swap — every call lands here once its week is final, with what it gained you.',
    emptyAsk: 'Who should I start this week? Give me your closest call.',
    emptyButton: 'Ask Chimmy a start/sit',

    points: (signed: string) => `${signed} pts`,
    fromCalls: (n: number) => `from ${c(n, 'call', 'calls')} you followed, against the player each one benched`,
    startSit: 'Start/sit calls',
    passedOn: 'Passed on',
    calls: (n: number) => c(n, 'call', 'calls'),
    wouldHaveBeen: (signed: string) => `taking them would have been ${signed} pts`,
    ownPickWon: (points: string) => `your own pick won by ${points} pts`,
    cameOutEven: 'it came out even',
    chimmyAdds: 'Chimmy’s adds',
    tookAdds: (took: number, of: number) => `took ${took} of ${of}`,
    onRoster: (points: string) => `${points} pts on your roster`,
    bestCall: 'Best call',
    over: (a: string, b: string) => `${a} over ${b}`,
    leagueWeek: (league: string, week: number) => `${league}, week ${week}`,

    yourMoves: 'Your moves',
    trades: 'Trades',
    tradeSplit: (n: number, ahead: number, behind: number, even: number) =>
      `${c(n, 'trade', 'trades')} · ${ahead} ahead, ${behind} behind, ${even} even`,
    net: 'net',
    tradesTooEarly: (n: number) => `${c(n, 'trade', 'trades')} too early to call`,
    bestTrade: 'Best trade',
    got: (players: string) => `got ${players}`,
    adds: 'Waiver adds',
    addSplit: (n: number, points: string, starts: number) =>
      `${c(n, 'add', 'adds')} · ${points} pts on your roster · ${c(starts, 'start', 'starts')}`,
    addsTooRecent: (n: number) => `${c(n, 'add', 'adds')} too recent`,
    addsUnscored: (n: number) => `${n} not scored yet`,
    bestAdd: 'Best add',

    foot: 'Counts Chimmy and AutoCoach advice once its week is final, graded on the platform’s own scores. My Team’s suggestions are not recorded yet, so they are not in this.',
    footMoves:
      ' Your trades are net points since each one, and your adds what they scored while yours — Sleeper leagues only for now.',
    button: 'Where am I leaving points?',

    askTrades: (signed: string, ahead: number, behind: number) =>
      `my trades are ${signed} pts net (${ahead} ahead, ${behind} behind)`,
    askAdds: (points: string) => `my waiver adds have scored ${points} pts for me`,
    askJoin: ' and ',
    askTooRecent: 'my moves are too recent to call',
    askFollowed: (n: number, signed: string, passed: number, moves: string | null) =>
      `This season I followed ${c(n, 'call', 'calls')} from Chimmy and AutoCoach (${signed} pts vs the players they benched) and passed on ${passed}.${moves ? ` Also, ${moves}.` : ''} Where am I leaving points?`,
    askMoves: (moves: string) => `This season ${moves}. Where am I leaving points?`,
  },
  es: {
    title: 'Tu historial de decisiones',
    emptyLede:
      'Pregúntale a Chimmy a quién alinear, o deja que AutoCoach te sugiera un cambio: cada consejo llega aquí cuando termina su semana, con lo que te hizo ganar.',
    emptyAsk: '¿A quién debería alinear esta semana? Dame la decisión más reñida.',
    emptyButton: 'Pregúntale a Chimmy a quién alinear',

    points: (signed) => `${signed} pts`,
    fromCalls: (n) => `con ${c(n, 'consejo', 'consejos')} que seguiste, frente al jugador que cada uno dejó en la banca`,
    startSit: 'Consejos',
    passedOn: 'No seguiste',
    calls: (n) => c(n, 'consejo', 'consejos'),
    wouldHaveBeen: (signed) => `seguirlos habría sido ${signed} pts`,
    ownPickWon: (points) => `tu propia elección ganó por ${points} pts`,
    cameOutEven: 'salió parejo',
    chimmyAdds: 'Sugeridos',
    tookAdds: (took, of) => `agregaste ${took} de ${of}`,
    onRoster: (points) => `${points} pts en tu plantilla`,
    bestCall: 'Mejor consejo',
    over: (a, b) => `${a} en vez de ${b}`,
    leagueWeek: (league, week) => `${league}, semana ${week}`,

    yourMoves: 'Tus movimientos',
    trades: 'Intercambios',
    tradeSplit: (n, ahead, behind, even) =>
      `${c(n, 'intercambio', 'intercambios')} · ${ahead} a favor, ${behind} en contra, ${c(even, 'parejo', 'parejos')}`,
    net: 'netos',
    tradesTooEarly: (n) =>
      `${c(n, 'intercambio demasiado reciente', 'intercambios demasiado recientes')} para juzgar`,
    bestTrade: 'Mejor intercambio',
    got: (players) => `recibiste ${players}`,
    adds: 'Agregados',
    addSplit: (n, points, starts) =>
      `${c(n, 'jugador', 'jugadores')} · ${points} pts en tu plantilla · ${c(starts, 'vez titular', 'veces titular')}`,
    addsTooRecent: (n) => c(n, 'demasiado reciente', 'demasiado recientes'),
    addsUnscored: (n) => `${n} sin puntuar todavía`,
    bestAdd: 'Mejor agregado',

    foot: 'Cuenta los consejos de Chimmy y AutoCoach cuando termina su semana, evaluados con los puntos de la propia plataforma. Las sugerencias de Mi equipo todavía no se registran, así que no están aquí.',
    footMoves:
      ' Tus intercambios son los puntos netos desde cada uno, y tus agregados lo que anotaron mientras fueron tuyos. Por ahora, solo en ligas de Sleeper.',
    button: '¿Dónde estoy dejando puntos?',

    askTrades: (signed, ahead, behind) =>
      `mis intercambios van ${signed} pts netos (${ahead} a favor, ${behind} en contra)`,
    askAdds: (points) => `los jugadores que agregué me han dado ${points} pts`,
    askJoin: ' y ',
    askTooRecent: 'mis movimientos son demasiado recientes para juzgarlos',
    askFollowed: (n, signed, passed, moves) =>
      `Esta temporada seguí ${c(n, 'consejo', 'consejos')} de Chimmy y AutoCoach (${signed} pts frente a los jugadores que dejaron en la banca) y no seguí ${passed}.${moves ? ` Además, ${moves}.` : ''} ¿Dónde estoy dejando puntos?`,
    askMoves: (moves) => `Esta temporada ${moves}. ¿Dónde estoy dejando puntos?`,
  },
})
