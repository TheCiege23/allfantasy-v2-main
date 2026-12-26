/**
 * `/core/season-outlook` — the third surface on the Sports OS foundation, and by a wide margin the
 * most expensive thing this app computes inside a request.
 *
 * `getSeasonOutlook` plays each league's remaining schedule out ten thousand times. Its own header
 * states the arithmetic: one production account carries 63 connected leagues at ~78 remaining games
 * each, which is **≈49 million simulated games on a single page load** — and the route is
 * `force-dynamic`, so every visit pays it in full. `TOTAL_GAME_BUDGET` exists to stop that reaching
 * the platform's ~300s edge kill, and it does so by CUTTING ITERATIONS: a heavy account silently
 * drops from 10,000 simulations per league toward the 1,500 floor, and `basis` reports the reduced
 * number. So the cost is not only latency. It is answer quality.
 *
 * That makes this the one screen where a summary buys something the other two do not: a cache hit
 * serves the FULL-ITERATION board that a cold load might not have been able to afford.
 *
 * ── 🛑 CACHING CANNOT CHANGE WHAT THIS PAGE SAYS, ONLY HOW LONG IT TAKES TO SAY IT ──
 *
 * The simulation is seeded, not random: `createRng` is a mulberry32 fed from a hash of the platform
 * league id, with no clock and no `Math.random()` anywhere in the model. Identical rows therefore
 * produce a byte-identical board. That is worth stating because it is the property that makes this
 * summary boring — there is no "the cached numbers differ from a fresh run" failure mode to reason
 * about, and a reader who assumes Monte Carlo means jitter would look for one.
 *
 * ── 🛑 `focusLeagueId` IS PART OF THE KEY, AND OMITTING IT WOULD DROP A CARD SILENTLY ──
 *
 * `getSeasonOutlook`'s third argument is additive: it guarantees the focused league gets its branch
 * simulations even when it is not among the eight most contested. So a board built WITH a focus is a
 * superset of one built without it, and the two are not interchangeable in the direction that
 * matters — serving a focused read a board built cross-league leaves that league's swing card
 * missing, which is exactly the "hole with no explanation" its own comment warns about.
 *
 * Keying on `{ userId, leagueId: focusLeagueId }` keeps them separate scopes. The cost is one extra
 * entry per focused league, which is bounded by how many leagues the user actually opens.
 *
 * ── THE INPUTS ARE IN THE KEY, SO AN EVENT IS A COLD BUILD AND NOTHING ELSE IS ──
 *
 * `seasonOutlookFingerprint` digests the content of everything the build reads: scores, imported history,
 * team rows, the leagues' rules, NFL game states and live lineups; and for the league on screen, its
 * rosters, injuries, projections and recent moves. Any of those changing changes the key, and the next read
 * is a miss that rebuilds — nothing has to emit an event and no writer has to remember to invalidate.
 *
 * Until 2026-12-25 it digested `updatedAt` stamps, which the league syncs move every few minutes whether or
 * not anything changed, so every visit was a miss and no saved board was ever served. See
 * `seasonOutlookFingerprint.ts` for the measurement, and for the rule that a new input must be added there.
 *
 * A rebuild is cheap in the common case: each league's simulation is stored and reused until its own inputs
 * change (`seasonOutlookSims.ts`), so a board rebuilt because ONE league scored re-runs one league.
 *
 * ── ⚠ `invalidatedBy` IS DELIBERATELY EMPTY, FOR A SHARPER REASON THAN `weekAllSummary`'s ──
 *
 * The week board's key carries no league id at all, so a league-prefix sweep could not match it.
 * Here HALF the keys carry one — every focused scope — so a sweep WOULD fire, and that is the
 * problem. It would drop the focused board and leave the cross-league board standing, so
 * `/core/standings` with a league held and `/core/standings` with none would print different
 * playoff percentages for the same team until the TTL caught up.
 *
 * `seasonOutlook.ts` names that precise failure at its own head — the reason the cross-league board
 * and the per-league screen share ONE run is so "two surfaces" cannot "give two different answers to
 * 'where do I sit'". A partial sweep would reintroduce it through the cache instead of through the
 * model. Both scopes digest the same scores and rules and expire on the same TTL, which is the
 * consistent behaviour.
 */

import 'server-only'

import { getSeasonOutlook, ITERATIONS, type LeagueInput, type SeasonOutlook } from './seasonOutlook'
import { toPlayedLeagues } from './playedLeagues'
import { getDashboardLeagueListForUser } from '@/lib/dashboard/get-dashboard-league-list'
import { readScreenSummary, registerScreenSummary } from '@/lib/sports-os/summaries'
import { sportsDataCacheTier } from '@/lib/sports-os/durableTier'
import type { Fresh } from '@/lib/sports-os/freshness'

export const SEASON_OUTLOOK_SCREEN = 'season-outlook'

/**
 * Thirty minutes. With the inputs in the key, the TTL does not decide whether a changed input is seen — the
 * fingerprint does. It bounds what the fingerprint leaves out on purpose (a player's club or age, byes, the
 * learned projection factors), and how old "last updated" can read.
 */
const TTL_MS = 30 * 60_000

/**
 * Two hours. Past the TTL the saved board is still shown at once, labelled with its age, while a new one is
 * built behind it. Its scores and lineups are current either way, or the key would have changed.
 *
 * ⚠ IT WAS SIX HOURS WHILE THE KEY MOVED EVERY FEW MINUTES, so it never came into play. Now it does, and two
 * hours is the longest anything outside the fingerprint can go unnoticed on the first load after a break.
 */
const STALE_WHILE_REVALIDATE_MS = 2 * 60 * 60_000

/**
 * A heavy load gives some leagues fewer simulations than the full count and promises to top them up on a later
 * visit. A reused board would never get there, so one with short runs is rebuilt behind the visit that read it
 * — at most this often, which is as often as an open page reloads itself.
 */
const TOP_UP_AFTER_MS = 5 * 60_000

const hasShortRuns = (board: SeasonOutlook | null) =>
  Boolean(board?.leagues?.some((l) => (l.assumptions?.iterations ?? ITERATIONS) < ITERATIONS))

/** The leagues to build from when no caller had them loaded. The same set and shape the page passes. */
async function readOutlookLeagues(userId: string): Promise<LeagueInput[] | null> {
  const payload = await getDashboardLeagueListForUser(userId).catch(() => null)
  return payload ? outlookLeagueInputs(toPlayedLeagues(payload.leagues)) : null
}

/**
 * Played leagues in the shape the outlook reads. One mapping for the page and for a rebuild with no page
 * behind it, so the two can never hand the model different leagues.
 *
 * ⚠ THE LIST SETS THE ITERATION COUNT, it is not merely a filter. `chooseIterations` divides the game budget
 * across every league passed in, so a different set moves the `basis` line and the precision of every number.
 *
 * ⚠ `DashboardLeagueListPayload.leagues` is typed `unknown[]`, so the shape is asserted here.
 */
export function outlookLeagueInputs(played: readonly unknown[]): Array<
  LeagueInput & { name: string; sport: string; platform: string; platformLeagueId: string | null; guillotineMode: boolean | null }
> {
  return (played as ReadonlyArray<Record<string, unknown>>).map((l) => ({
    id: String(l.id ?? ''),
    name: String(l.name ?? ''),
    sport: String(l.sport ?? ''),
    leagueType: (l.leagueType as string | null | undefined) ?? null,
    guillotineMode: (l.guillotineMode as boolean | null | undefined) ?? null,
    platform: String(l.platform ?? ''),
    platformLeagueId: (l.platformLeagueId as string | null | undefined) ?? null,
    settings: l.settings ?? null,
  }))
}

registerScreenSummary<SeasonOutlook | null>({
  screen: SEASON_OUTLOOK_SCREEN,
  /** ⚠ Bump whenever `SeasonOutlook` changes shape — the version is part of the cache key. */
  version: 10,
  ttlMs: TTL_MS,
  staleWhileRevalidateMs: STALE_WHILE_REVALIDATE_MS,
  // See the header: a partial league sweep would desynchronize the focused and cross-league boards.
  invalidatedBy: [],
  build: async (scope, input) => {
    const userId = scope.userId ?? ''
    if (!userId) return null
    // The page has just loaded this list for the rail and for the fingerprint; loading it again cost over a second.
    const leagues = (input as LeagueInput[] | undefined) ?? (await readOutlookLeagues(userId))
    if (!leagues) return null
    // ⚠ `null`, not `undefined`: `scopeKey` omits both, and one spelling keeps the key and its payload together.
    return getSeasonOutlook(userId, leagues, scope.leagueId ?? null)
  },
})

/**
 * Read the season outlook through the summary cache.
 *
 * `focusLeagueId` is the league being rendered, or null for the cross-league board — it is part of
 * the scope, so the two are separate entries. See the header for why that is not an optimisation to
 * remove.
 */
export async function readSeasonOutlookSummary(
  userId: string,
  focusLeagueId: string | null,
  /** From `seasonOutlookFingerprint`. Null leaves only the TTL to notice a change. */
  fingerprint: string | null = null,
  /** The leagues the fingerprint was taken from (`outlookLeagueInputs`), so a build does not load them again. */
  leagues?: LeagueInput[],
): Promise<Fresh<SeasonOutlook | null> | null> {
  if (!userId) return null
  const read = (forceRefresh: boolean) =>
    readScreenSummary<SeasonOutlook | null>(
      SEASON_OUTLOOK_SCREEN,
      { userId, leagueId: focusLeagueId ?? null, fingerprint },
      { durable: sportsDataCacheTier(), input: leagues, forceRefresh },
    )
  const entry = await read(false)
  if (entry.source === 'cache' && Date.now() - entry.fetchedAt > TOP_UP_AFTER_MS && hasShortRuns(entry.data)) {
    void read(true).catch(() => undefined)
  }
  return entry
}
