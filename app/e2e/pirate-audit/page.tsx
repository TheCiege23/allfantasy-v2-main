import { notFound } from 'next/navigation'
import PirateAuditPreviewClient from './PirateAuditPreviewClient'

/**
 * DB-free preview of the screens the Pirate League audit changed (2026-12-23), for visual review: the real
 * components, fed sample data in the browser by ./PirateAuditPreviewClient.tsx. Production is refused by
 * app/e2e/layout.tsx (and here).
 *
 *   /e2e/pirate-audit?part=renew&state=keeper
 *   part: renew      state: keeper | redraft | best_ball      the renew screen names the Pirate format
 *         rules      state: keeper | best_ball | redraft      League Setup's Pirate Rules card
 *         standings                                           the finished bracket and the Champion row
 *         crown                                               the Pirate home card's champion line
 *         missed     state: commissioner | manager | reopened  the Pirate Deck's missed steals
 *         playoffs   state: before | saved | none-left        the rules screen's playoff steals
 *                    state: deck | deck-manager | deck-open   the Deck waiting for its first round, then open
 *         picks      state: hub | hub-off | hub-keeper        Trade Rules' switch for picks traded in the draft room
 *                    state: room | room-off                   the same switch in the draft room's settings
 *                    state: trade | trade-off                 the draft room's trade window, on and turned off
 *                    state: trades-tab                        League Settings → Trades, where picks are explained
 *         grades     state: loading | failed | graded | none  the post-draft Team Grades card
 */
export default async function PirateAuditPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const sp = await searchParams
  return <PirateAuditPreviewClient part={sp.part ?? 'renew'} state={sp.state ?? ''} />
}
