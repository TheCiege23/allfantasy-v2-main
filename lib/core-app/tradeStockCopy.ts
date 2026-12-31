import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { PlayerTradeStock } from '@/lib/trade-market/tradeStockRead'

/**
 * The words on the player card's trade stock panel (components/core-app/player-card/TradeStockPanel.tsx), English and
 * Spanish. They say what the numbers can carry and no more: a direction without a size, because the size is not
 * reliable (lib/trade-market/tradeStock.ts), and "too few to say" instead of a guess.
 */
export type TradeStockWords = {
  title: string
  headline: string
  /** What the headline means. Null when the headline is only a count in a kind of league we never call. */
  line: string | null
  /** The trades behind it, and the kind of league they were made in. */
  basis: string
}

/** Football kinds of league that get a direction once there are enough trades (`runTradeStock`). */
const isCalled = (s: PlayerTradeStock) => s.sport === 'NFL' && s.book.startsWith('DYNASTY:')

export const tradeStockMessages = defineMessages({
  en: {
    title: 'Trade stock',
    up: 'Rising',
    down: 'Falling',
    steady: 'No big move',
    upLine: 'Managers pay more than they did two months ago.',
    downLine: 'Managers pay less than they did two months ago.',
    steadyLine: 'Managers pay about what they did two months ago.',
    tooFew: 'Too few yet to say if the price is rising or falling.',
    count: (n: number) => `${n} trades`,
    counted: (n: number, kind: string) => `${n} trades in the last 12 weeks, in ${kind}.`,
    finished: (kind: string) => `Finished in the last 12 weeks, in ${kind}.`,
    'DYNASTY:SUPERFLEX': 'dynasty superflex leagues',
    'DYNASTY:ONE_QB': 'dynasty 1QB leagues',
    'REDRAFT:SUPERFLEX': 'redraft superflex leagues',
    'REDRAFT:ONE_QB': 'redraft 1QB leagues',
    anyKind: (sport: string) => `${sport} leagues`,
    seeThisLeague: "See this league's trades",
    seeYourLeagues: "See your leagues' trades",
  },
  es: {
    title: 'Tendencia en intercambios',
    up: 'Al alza',
    down: 'A la baja',
    steady: 'Sin gran cambio',
    upLine: 'Los mánagers pagan más que hace dos meses.',
    downLine: 'Los mánagers pagan menos que hace dos meses.',
    steadyLine: 'Los mánagers pagan casi lo mismo que hace dos meses.',
    tooFew: 'Todavía son pocos para saber si sube o baja.',
    count: (n) => `${n} intercambios`,
    counted: (n, kind) => `${n} intercambios en las últimas 12 semanas, en ${kind}.`,
    finished: (kind) => `Cerrados en las últimas 12 semanas, en ${kind}.`,
    'DYNASTY:SUPERFLEX': 'ligas dinastía superflex',
    'DYNASTY:ONE_QB': 'ligas dinastía 1QB',
    'REDRAFT:SUPERFLEX': 'ligas redraft superflex',
    'REDRAFT:ONE_QB': 'ligas redraft 1QB',
    anyKind: (sport) => `ligas de ${sport}`,
    seeThisLeague: 'Ver los de esta liga',
    seeYourLeagues: 'Ver los de tus ligas',
  },
})

const KINDS = ['DYNASTY:SUPERFLEX', 'DYNASTY:ONE_QB', 'REDRAFT:SUPERFLEX', 'REDRAFT:ONE_QB'] as const

/** "es-MX" reads the Spanish words. */
const wordsFor = (language: string | null | undefined) => messagesFor(tradeStockMessages, String(language ?? '').toLowerCase().split('-')[0])

export function tradeStockWords(s: PlayerTradeStock, language: string | null | undefined): TradeStockWords {
  const m = wordsFor(language)
  const known = KINDS.find((k) => k === s.book)
  const kind = known ? m[known] : m.anyKind(s.sport)
  if (!s.move) return { title: m.title, headline: m.count(s.trades), line: isCalled(s) ? m.tooFew : null, basis: m.finished(kind) }
  return { title: m.title, headline: m[s.move], line: m[`${s.move}Line`], basis: m.counted(s.trades, kind) }
}

/** The button to the trades the reader may see: this league's on a league card, their own leagues' otherwise. */
export function tradeStockButton(inLeague: boolean, language: string | null | undefined): string {
  const m = wordsFor(language)
  return inLeague ? m.seeThisLeague : m.seeYourLeagues
}
