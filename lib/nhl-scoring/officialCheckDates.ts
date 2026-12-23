import { recentDates } from '@/lib/sports-data/rollingInsightsGameLogs'

/** How far back the second look is. An outage shorter than this heals without a manual run. */
export const NHL_SECOND_CHECK_DAYS = 14

/**
 * The dates one daily run asks the NHL about: the two freshest, plus the one that is 14 days old.
 *
 * The distance is fixed on purpose. The window moves a day per run, so a fixed distance gives every date
 * one second look. An index that also moves a day per run cancels that out and picks the same date for
 * eleven days, which is how the dates missed from 2026-12-19 were left without a retry.
 */
export function officialNhlCheckDates(freshDates: readonly string[], now = new Date()): string[] {
  return [...freshDates.slice(0, 2), recentDates(NHL_SECOND_CHECK_DAYS, now).at(-1)!]
}
