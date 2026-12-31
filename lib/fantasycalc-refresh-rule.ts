/**
 * HOW OFTEN WE MAY ASK FANTASYCALC THE SAME QUESTION. Constants only, so anything can import them.
 *
 * FantasyCalc's Terms of Use (effective 2026-10-10), "Use of Data":
 *   e. responses must be cached and shared, and each unique set of query parameters may be refreshed
 *      no more than once every three hours;
 *   f. only GET /values/current may be called without separate written permission.
 *
 * `lib/fantasycalc-db.ts` enforces (e) for every reader: the saved copy in `sportsDataCache` is shared
 * by the website and the worker, and no caller can ask for a chart younger than the first constant.
 */
const HOUR_MS = 60 * 60 * 1000

/** The vendor's limit. A saved board younger than this is never fetched again. */
export const FANTASYCALC_MIN_REFRESH_MS = 3 * HOUR_MS

/**
 * The oldest saved chart a trade screen uses before asking again: the limit above, plus one run of the
 * hourly `/api/cron/fantasycalc-warm`, plus half an hour for a late run. So the scheduled job pays for
 * the refresh and a person never waits for it, unless that job has stopped.
 */
export const FANTASYCALC_CHART_MAX_AGE_MS = 4.5 * HOUR_MS
