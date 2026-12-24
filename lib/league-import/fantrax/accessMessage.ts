// Integration-wide denial, distinct from a missing league or an individual user's permissions.
export const FANTRAX_ACCESS_REQUIRED = 'Fantrax requires API access for AllFantasy to read live leagues. You can still upload a Fantrax CSV export for past seasons.'

/**
 * Is this failure Fantrax refusing the whole integration? The scheduled jobs record that as a known gap
 * (`SyncJobOutcome.knownGaps`), not a failure: owner's decision, 2026-12-24. It has been true since
 * 2026-12-15 and no retry changes it, so it kept the cron alert red and hid real failures. Every other
 * Fantrax failure still counts.
 */
export function isFantraxAccessRefusal(message: string | null | undefined): boolean {
  return typeof message === 'string' && message.includes(FANTRAX_ACCESS_REQUIRED)
}
