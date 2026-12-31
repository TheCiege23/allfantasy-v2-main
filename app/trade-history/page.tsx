import { redirect } from 'next/navigation';

/**
 * The old Trade History page. It listed only trades someone had shared by link, and nobody ever has (0 rows on
 * 2026-12-30), so every manager who opened it read "No trades yet" with real trades on file. The Trades page has them.
 */
export default function TradeHistoryPage() {
  redirect('/core/trades');
}
