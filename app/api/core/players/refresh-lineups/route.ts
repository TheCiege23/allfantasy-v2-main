/**
 * POST /api/core/players/refresh-lineups — one batch of the game-day list's "Refresh my lineups".
 *
 * Brings the caller's own connected leagues' rosters current through the durable collector
 * (lib/import-os/collector/lineupRefresh.ts), so a lineup fixed on Sleeper a minute ago stops being
 * flagged here. The candidate set is recomputed server-side from the caller's claimed teams.
 *
 * An optional JSON body `{ "leagueId": "<AllFantasy league id>" }` narrows it to that one league —
 * Chimmy's "Refresh" under a stale answer. It can only NARROW: the filter runs inside the query over
 * the caller's own claimed teams, so naming a league they hold no team in refreshes nothing.
 *
 * The client loops while `remaining > 0`, then reloads the page. An account-wide run checks each Sleeper league
 * with one request and syncs only the ones that moved; those are `refreshed`, the rest `unchanged`. Rate limited per user: a loop is a handful of posts, a stuck button is not.
 *
 * Also run automatically by the /core shell (components/core-app/useLineupAutoSync.ts) on opening the
 * app, returning to it, and opening a league.
 */
import { NextResponse } from 'next/server'
import { requireAgeConfirmedUser } from '@/lib/auth-guard'
import { buildRateLimit429, consumeRateLimit } from '@/lib/rate-limit'
import { refreshLineupsNow } from '@/lib/import-os/collector/lineupRefresh'
import { invalidateHomePortfolio } from '@/lib/core-app/homePortfolioSummary'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** The optional single-league filter. Anything but a short plain id string is ignored, not an error. */
async function readLeagueId(request: Request): Promise<string | null> {
  const body = (await request.json().catch(() => null)) as { leagueId?: unknown } | null
  const id = body?.leagueId
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null
}

export async function POST(request: Request) {
  const auth = await requireAgeConfirmedUser()
  if (!auth.ok) return auth.response

  const rl = consumeRateLimit({ scope: 'players', action: 'refresh_lineups', sleeperUsername: auth.userId, maxRequests: 8, windowMs: 60_000 })
  if (!rl.success) {
    return NextResponse.json(buildRateLimit429({ message: 'Your lineups were just refreshed. Try again in a moment.', rl }), {
      status: 429,
      headers: { 'Retry-After': String(rl.retryAfterSec) },
    })
  }

  const result = await refreshLineupsNow({ userId: auth.userId, leagueId: await readLeagueId(request) })
  const count = (s: string) => result.attempted.filter((a) => a.status === s).length
  /*
   * The home's portfolio summary is cached per user for minutes, and its fingerprint cannot see a
   * lineup move made on the platform. A refreshed roster is exactly that write, so drop the record
   * and let the reload that follows rebuild from the new rows. Never throws.
   */
  if (count('refreshed') > 0) await invalidateHomePortfolio(auth.userId)
  // Said in a header so the tab cache does not take this automatic check for a change the reader made, and load the
  // next screen twice for it (RouterCacheFreshness.tsx). `busy` is another run still writing, so that one may change.
  const unchanged = count('refreshed') === 0 && count('busy') === 0
  return NextResponse.json({
    total: result.total,
    remaining: result.remaining,
    refreshed: count('refreshed'),
    unchanged: count('unchanged'),
    busy: count('busy'),
    skipped: count('skipped'),
    failed: count('failed'),
  }, unchanged ? { headers: { 'x-af-unchanged': '1' } } : undefined)
}
