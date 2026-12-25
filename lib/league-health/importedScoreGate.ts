import { leagueInSeason } from '@/lib/commissioner-hub/activityRules'
import { staleActivityReason } from '@/lib/core-app/commissioner/activity'

/**
 * May an imported league's health be scored now? (2026-12-25) Pure, and the one answer behind the league page's meter,
 * the weekly score the daily job saves and the My Leagues badge, so the badge shows exactly when the meter does.
 *
 *   out_of_season  the host says the season is not on: there are no moves to judge, and every league scored the same 65
 *   unread         never synced, so nothing has been read
 *   stale          the last sync is too old: every manager would look idle (`staleActivityReason`, /core's own rule)
 */
export type ImportedScoreGate = 'ok' | 'out_of_season' | 'unread' | 'stale'

export function importedScoreGate(
  league: { platform?: string | null; status?: string | null; lifecycleState?: string | null; lastSyncedAt: Date | null },
  now: Date,
): ImportedScoreGate {
  if (!leagueInSeason(league)) return 'out_of_season'
  if (!league.lastSyncedAt) return 'unread'
  return staleActivityReason({ native: false, lastSyncedAt: league.lastSyncedAt, now }) ? 'stale' : 'ok'
}
