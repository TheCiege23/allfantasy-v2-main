/**
 * When a stored betting line is old enough to be worth another provider call. Pure.
 *
 * API-Sports sells odds one game per request, and the account's plan allows about 100 requests a DAY. Asking for every
 * game every hour spent that by 06:25 UTC, so each line then sat untouched for 17 hours, kickoff included (measured
 * 2026-12-16 from `api_rate_limits` and the run receipts). A line moves slowly until the day of the game, so spend
 * the calls near kickoff instead: a 14-game Sunday costs roughly 80.
 */
const HOUR = 60 * 60_000
/** The hourly job runs up to half an hour late, so "due" is judged a little early rather than skipping a whole run. */
const RUN_JITTER = 10 * 60_000

/** More than this many calls left today means a plan that can afford the old hourly sweep. */
export const ODDS_HOURLY_SWEEP_CALLS = 1_000
/** Calls that college odds and headshot searches must leave for the NFL slate. */
export const ODDS_NFL_RESERVE_CALLS = 60

export function oddsRefreshIntervalMs(msToKickoff: number): number {
  if (msToKickoff > 24 * HOUR) return 12 * HOUR
  if (msToKickoff > 3 * HOUR) return 6 * HOUR
  return HOUR
}

export function isOddsRefreshDue(input: { startTime: Date | null; lastFetchedAt: Date | null; now: Date; hourly?: boolean }): boolean {
  const { startTime, lastFetchedAt, now } = input
  if (!lastFetchedAt) return true
  const msToKickoff = startTime ? startTime.getTime() - now.getTime() : Infinity
  // After kickoff the vendor only repeats the closing line. One call collects it, if we do not hold it already.
  if (startTime && msToKickoff <= 0) return lastFetchedAt.getTime() < startTime.getTime() - HOUR
  const interval = input.hourly ? HOUR : oddsRefreshIntervalMs(msToKickoff)
  return now.getTime() - lastFetchedAt.getTime() >= interval - RUN_JITTER
}
