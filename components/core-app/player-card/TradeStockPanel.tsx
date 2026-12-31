import { tradeStockButton, tradeStockWords } from '@/lib/core-app/tradeStockCopy'
import type { PlayerTradeStock } from '@/lib/trade-market/tradeStockRead'

const ICON: Record<string, string> = {
  up: 'M4 16l6-6 4 4 7-8M15 6h6v6',
  down: 'M4 8l6 6 4-4 7 8M15 18h6v-6',
  steady: 'M4 12h16M15 7l5 5-5 5',
}

/**
 * Which way his trade price is going, from trades finished on AllFantasy (owner, 2026-12-30). The colour never carries
 * the meaning alone: the word and the arrow say it too. With nothing to say, the card draws no panel at all.
 */
export function TradeStockPanel({
  stock,
  language,
  inLeague,
  onSeeTrades,
}: {
  stock: PlayerTradeStock
  language: string
  inLeague: boolean
  /** Only when this reader has trades to open: their own leagues', never anyone else's. */
  onSeeTrades?: () => void
}) {
  const w = tradeStockWords(stock, language)
  return (
    <section className="af-pc-stock" aria-label={w.title} data-move={stock.move ?? 'none'} data-testid="player-card-trade-stock">
      <div className="af-pc-stock-top">
        <div className="af-pc-stock-call">
          <span className="af-pc-stock-t">{w.title}</span>
          <span className="af-pc-stock-h">
            {stock.move ? (
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d={ICON[stock.move]} />
              </svg>
            ) : null}
            <span>{w.headline}</span>
          </span>
        </div>
        {onSeeTrades ? (
          <button type="button" className="af-pc-stock-btn" onClick={onSeeTrades} data-testid="player-card-trade-stock-see">
            {tradeStockButton(inLeague, language)}
          </button>
        ) : null}
      </div>
      {w.line ? <p className="af-pc-stock-line">{w.line}</p> : null}
      <p className="af-pc-stock-basis">{w.basis}</p>
    </section>
  )
}
