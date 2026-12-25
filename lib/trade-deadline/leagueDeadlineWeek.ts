import { parseSettingsSnapshot } from '@/lib/league-contract/types'
import { isNativePlatform } from '@/lib/league/isNativeLeague'

/**
 * The league's trade deadline week: one rule for the engine and for every page that prints it. Pure, client-safe.
 *
 * 🛑 THREE PAGES, THREE ANSWERS (2026-12-24). A league whose deadline is Week 12 read "Week 12" on its Trades page and
 * "Deadline · none" on its league page, which never passed the column on. A league with NO deadline read "Week 99, 84
 * weeks left": 99 is how the platforms store "trades stay open" (187 leagues), and only some readers knew it.
 */

/** The platforms' stored value for "trades never close". Not a week. */
const NO_DEADLINE_WEEK = 99

/** A configured deadline week, or null when none is set. Zero, negatives and 99 mean "no deadline". */
export function normalizeDeadlineWeek(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  const week = Math.floor(n)
  return week > 0 && week < NO_DEADLINE_WEEK ? week : null
}

/**
 * AN IMPORTED LEAGUE FOLLOWS ITS PLATFORM. Every sync writes the platform's deadline to the column; the copy under
 * `commissionerSettings` is from the import and is never refreshed. 25 Sleeper leagues had moved their deadline since,
 * and were still read at the old week. A league AllFantasy runs keeps its commissioner's saved choice first.
 */
export function leagueDeadlineWeek(league: {
  platform?: string | null
  settings?: unknown
  tradeDeadlineWeek?: number | null
}): number | null {
  const saved = (parseSettingsSnapshot(league.settings ?? null)?.commissionerSettings as { tradeDeadlineWeek?: unknown } | undefined)?.tradeDeadlineWeek
  const synced = league.tradeDeadlineWeek != null && Boolean(league.platform) && !isNativePlatform(league.platform)
  return normalizeDeadlineWeek(!synced && typeof saved === 'number' ? saved : league.tradeDeadlineWeek ?? null)
}
