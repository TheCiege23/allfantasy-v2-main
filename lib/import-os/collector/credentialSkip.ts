/**
 * Fantasy OS — a league that cannot be read because no importing user has stored a credential
 * for its provider (ESPN, Yahoo, MFL).
 *
 * The credential pre-flight in `syncConnectedSleeperLeague` records this as `skipped` and leaves
 * `lastAttemptedSyncAt` NULL on purpose, so a credential stored a minute later is picked up on the
 * next tick (see `recordSkippedConnection`).
 *
 * 🛑 BUT BOTH BOUNDED SELECTORS ORDER A NULL ATTEMPT TIME FIRST, AS "NEVER SYNCED". So a league
 * waiting for a credential took a per-provider slot at the head of EVERY tick, for ever, only to
 * be skipped by a database read. With more such leagues than the slice holds, the leagues behind
 * them would never be reached. Measured 2026-12-04: one Yahoo league (two run keys) had sat at the
 * head of every Yahoo slice since import.
 *
 * So the selectors put these LAST, not first, and do not exclude them: they still re-check every
 * tick whenever a slot is free, which is what keeps "store a credential, see it sync" immediate.
 *
 * ⚠ THE PREFIX IS THE DISCRIMINATOR, NOT `syncStatus` ALONE, for the same reason as `./leagueGone`:
 * a gone league is also `skipped`. And a gone league carries an attempt time; this one never does.
 */
export const CREDENTIAL_SKIP_REASON_PREFIX = 'no importing user has stored '

export function credentialSkipReason(provider: string): string {
  return `${CREDENTIAL_SKIP_REASON_PREFIX}${provider} credentials for this league`
}

type CredentialSkipStateRow = {
  syncStatus?: string | null
  lastError?: string | null
  lastAttemptedSyncAt?: Date | null
}

/** The last tick declined this league before any provider read because nobody has a credential. */
export function isAwaitingCredentialState(row: CredentialSkipStateRow | null | undefined): boolean {
  return Boolean(
    row &&
      row.syncStatus === 'skipped' &&
      !row.lastAttemptedSyncAt &&
      typeof row.lastError === 'string' &&
      row.lastError.startsWith(CREDENTIAL_SKIP_REASON_PREFIX),
  )
}
