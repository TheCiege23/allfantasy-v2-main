import { importedPlatformLabel } from '@/lib/dashboard/platform-label'

/**
 * "Not updated since Dec 15" for a league that lives on another platform.
 *
 * WHY. A league page said "Synced from Fantrax" whether the last sync was five minutes or eight days ago.
 * Measured 2026-12-23: Fantrax had refused every read since December 15, and 13 leagues, 10 of them in season,
 * showed that day's rosters and scores as current. Three Sleeper leagues were stuck the same way.
 *
 * The rule is the league's own last good sync, never the reason it stopped: a host that refuses us, a league
 * deleted there and a paused connection all leave the reader looking at old numbers.
 */

/** Every imported league that syncs at all is read within a day, so past this something has stopped. */
export const IMPORT_STALE_AFTER_MS = 24 * 60 * 60 * 1000

export type StaleImport = {
  /** The host's name, "Fantrax". */
  host: string
  /** The day of the last good sync, in the reader's language: "Dec 15", "15 dic". */
  day: string
}

/** Null for a league hosted here, one read within the day, and one never synced (there is no day to name). */
export function staleImport(
  league: { platform: string | null | undefined; lastSyncedAt: Date | string | null | undefined },
  now: Date,
  language = 'en',
): StaleImport | null {
  const host = importedPlatformLabel(league.platform)
  if (!host || league.lastSyncedAt == null) return null
  const last = new Date(league.lastSyncedAt)
  const age = now.getTime() - last.getTime()
  if (!Number.isFinite(age) || age <= IMPORT_STALE_AFTER_MS) return null
  // One fixed time zone, so the server and the browser print the same day.
  const timeZone = 'America/New_York'
  const yearOf = (date: Date) => new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(date)
  const day = new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(yearOf(last) === yearOf(now) ? {} : { year: 'numeric' as const }),
  }).format(last)
  return { host, day }
}

/** The one sentence both headers show. */
export function staleImportNote(stale: StaleImport, language = 'en'): string {
  return language === 'es'
    ? `Sin actualizar desde el ${stale.day}. Las plantillas, los puntos y la clasificación pueden haber cambiado en ${stale.host}.`
    : `Not updated since ${stale.day}. Rosters, scores and standings may have changed on ${stale.host}.`
}
