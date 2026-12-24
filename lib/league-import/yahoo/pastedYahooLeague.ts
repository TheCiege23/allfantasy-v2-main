/**
 * A PASTED Yahoo league, as the screens that show how fresh a league is need it.
 *
 * A pasted league is a copy of one day. Until somebody in it connects Yahoo there is nothing to read it with,
 * so it does not refresh, and that is not a failure. A screen that does not know the difference tells its
 * reader something false: the league never synced, or it is still syncing, or the sync failed.
 *
 * Pure, and safe in the browser.
 */
import { isPastedYahooLeagueSettings } from './snapshot/yahooSnapshotModel'
import { parseYahooLeagueKey } from './yahooLeagueIdentity'

export type PastedYahooLeague = {
  /** Yahoo's own number for the league: what its links carry. */
  yahooLeagueId: string
  /** When its last page was read, as an ISO time. Null when the paste did not record one. */
  pastedAt: string | null
}

/**
 * Null for every league that is not still only a paste, whatever its platform.
 *
 * A paste is saved with `lastSyncedAt` set to when its pages were read. A later time means Yahoo itself has been
 * read since. The quick roster sync does that without touching the league's settings, so the stamp in them
 * outlives the paste by up to one full sync, and the time is what settles it.
 */
export function pastedYahooLeague(league: {
  platformLeagueId?: string | null
  settings?: unknown
  lastSyncedAt?: Date | string | null
}): PastedYahooLeague | null {
  if (!isPastedYahooLeagueSettings(league.settings)) return null
  // A league moved to AllFantasy keeps the paste's settings and gives up its Yahoo key.
  const key = parseYahooLeagueKey(league.platformLeagueId)
  if (!key) return null
  const pastedAt = pastedPagesReadAt((league.settings as { yahoo_settings?: unknown }).yahoo_settings)
  const readAt = league.lastSyncedAt ? new Date(league.lastSyncedAt).getTime() : Number.NaN
  if (pastedAt && readAt > pastedAt.getTime()) return null
  return { yahooLeagueId: key.number, pastedAt: pastedAt?.toISOString() ?? null }
}

/** When the pages behind a paste were last read, from the stamp the paste leaves in its Yahoo settings. */
export function pastedPagesReadAt(yahooSettings: unknown): Date | null {
  const stamp = (yahooSettings as { snapshot_updated_at?: unknown } | null | undefined)?.snapshot_updated_at
  const time = typeof stamp === 'string' ? Date.parse(stamp) : Number.NaN
  return Number.isFinite(time) ? new Date(time) : null
}

/** Part of the recorded sync error when Yahoo's league under a pasted number is not the league that was pasted. */
export const ANOTHER_YAHOO_LEAGUE = 'has different teams from the ones that were pasted'

/** The same thing, for the person who pressed the button. */
export const ANOTHER_YAHOO_LEAGUE_MESSAGE =
  'Yahoo’s league with this number has different teams from the ones you pasted, so nothing was changed. Check ' +
  'the number in your league’s address. If your league renamed its teams, paste its standings page again first.'
