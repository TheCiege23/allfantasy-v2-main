'use client'

import Link from 'next/link'
import type { ChopAuctionCard } from '@/lib/guillotine/chopAuctionRun'

/**
 * The chop-night auction on the Chop page (lib/guillotine/chopAuction.ts): a link to the room while it is scheduled or
 * live, and the result for a day after it ends. Drawn only when the league has the auction on and one has opened.
 */
export function GuillotineChopAuctionCard({ card }: { card: ChopAuctionCard | null | undefined }) {
  if (!card) return null
  const live = card.status === 'live'
  const scheduled = card.status === 'scheduled'
  const startsAt = new Date(card.startsAt)
  return (
    <div className="gsb">
    <section className="gsb-card" aria-label="Chop-night auction" data-testid="guillotine-chop-auction">
      <h3 className="gsb-card-head">
        <span>Chop-night auction</span>
        <span>Week {card.week}</span>
      </h3>
      <p className="gsb-detail" style={{ margin: 0, padding: '12px 18px 0', maxWidth: 'none' }} data-testid="guillotine-chop-auction-status">
        {live ? (
          <>
            <b>Live now.</b> {card.currentPlayer ? <>Up for bids: <b>{card.currentPlayer}</b>. </> : null}
            {card.sold} of {card.lots} sold so far.
          </>
        ) : scheduled ? (
          <>
            {card.lots} chopped player{card.lots === 1 ? '' : 's'} go up for live FAAB bids at{' '}
            <b>{startsAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</b>.
          </>
        ) : (
          <>
            The auction is over: {card.sold} of {card.lots} sold; the rest went to waivers.
          </>
        )}
      </p>
      <Link href={card.href} className="gsb-btn gsb-card-btn" data-primary={live || undefined} data-testid="guillotine-chop-auction-link">
        {live ? 'Join the auction' : scheduled ? 'Open the auction room' : 'See the results'}
      </Link>
    </section>
    </div>
  )
}
