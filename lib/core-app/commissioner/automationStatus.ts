import 'server-only'

/** The scheduled jobs that act on a commissioner's behalf: the alert sweep says when one stops running. */
export const COMMISSIONER_JOBS = {
  parity: 'cron-commissioner-rule-settlement',
  storylines: 'cron-storyline-autopost',
  integrity: 'cron-commissioner-transaction-patterns',
} as const
