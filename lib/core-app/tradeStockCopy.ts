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

const EN_KIND: Record<string, string> = {
  'DYNASTY:SUPERFLEX': 'dynasty superflex leagues',
  'DYNASTY:ONE_QB': 'dynasty 1QB leagues',
  'REDRAFT:SUPERFLEX': 'redraft superflex leagues',
  'REDRAFT:ONE_QB': 'redraft 1QB leagues',
}
const ES_KIND: Record<string, string> = {
  'DYNASTY:SUPERFLEX': 'ligas dinastía superflex',
  'DYNASTY:ONE_QB': 'ligas dinastía 1QB',
  'REDRAFT:SUPERFLEX': 'ligas redraft superflex',
  'REDRAFT:ONE_QB': 'ligas redraft 1QB',
}

export function tradeStockWords(s: PlayerTradeStock, language: string | null | undefined): TradeStockWords {
  const es = String(language ?? '').toLowerCase().startsWith('es')
  const n = s.trades
  const kind = es ? (ES_KIND[s.book] ?? `ligas de ${s.sport}`) : (EN_KIND[s.book] ?? `${s.sport} leagues`)
  if (es) {
    const count = `${n} intercambios`
    const when = `en las últimas 12 semanas, en ${kind}`
    return {
      title: 'Tendencia en intercambios',
      headline: s.move === 'up' ? 'Al alza' : s.move === 'down' ? 'A la baja' : s.move === 'steady' ? 'Sin gran cambio' : count,
      line:
        s.move === 'up' ? 'Los mánagers pagan más que hace dos meses.'
        : s.move === 'down' ? 'Los mánagers pagan menos que hace dos meses.'
        : s.move === 'steady' ? 'Los mánagers pagan casi lo mismo que hace dos meses.'
        : isCalled(s) ? 'Todavía son pocos para saber si sube o baja.'
        : null,
      basis: s.move ? `${count} ${when}.` : `Cerrados ${when}.`,
    }
  }
  const count = `${n} trades`
  const when = `in the last 12 weeks, in ${kind}`
  return {
    title: 'Trade stock',
    headline: s.move === 'up' ? 'Rising' : s.move === 'down' ? 'Falling' : s.move === 'steady' ? 'No big move' : count,
    line:
      s.move === 'up' ? 'Managers pay more than they did two months ago.'
      : s.move === 'down' ? 'Managers pay less than they did two months ago.'
      : s.move === 'steady' ? 'Managers pay about what they did two months ago.'
      : isCalled(s) ? 'Too few yet to say if the price is rising or falling.'
      : null,
    basis: s.move ? `${count} ${when}.` : `Finished ${when}.`,
  }
}

/** The button to the trades the reader may see: this league's on a league card, their own leagues' otherwise. */
export function tradeStockButton(inLeague: boolean, language: string | null | undefined): string {
  if (String(language ?? '').toLowerCase().startsWith('es')) return inLeague ? 'Ver los de esta liga' : 'Ver los de tus ligas'
  return inLeague ? "See this league's trades" : "See your leagues' trades"
}
