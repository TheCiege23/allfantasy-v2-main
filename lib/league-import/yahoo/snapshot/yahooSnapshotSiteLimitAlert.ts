import 'server-only'

import { consumeDailyLimit } from '@/lib/rate-limit-daily'
import { YAHOO_SNAPSHOT_IMPORT_OPEN_ENV, YAHOO_SNAPSHOT_SITE_DAILY_PAGES_ENV } from '@/lib/yahoo/yahooAvailability'

/*
 * Tell the owner the day the site-wide page limit is reached.
 *
 * Reaching it closes copy-paste import to every account until midnight UTC. The managers who try
 * are told. Without this, nobody running the site is: the only trace is a log line, and the choice
 * it calls for is the owner's (raise the limit when the demand is real, close the feature when it
 * is abuse).
 *
 * ONE EMAIL PER UTC DAY, counted in Postgres like the limit itself, so a deploy in the middle of the
 * day does not send a second one. The module also remembers the day it last asked, so the refusals
 * that follow the first one cost no database call.
 *
 * It never throws and never delays the answer for the email: an alert must not change what the
 * manager is told. Email is the channel for the reason lib/ai-orchestration/providerOutageAlert.ts
 * records: it is the one that reaches the owner today.
 */

type AlertSender = (subject: string, body: string) => Promise<unknown>

/** Its own counter key, so the once-a-day marker is never added to the page count it reports on. */
const ALERT_COUNTER = { provider: 'yahoo_snapshot_alert', endpoint: 'site_daily_limit' } as const

let testSender: AlertSender | null = null
/** The UTC day this process last settled, whether it sent the email or found it already sent. */
let settledDay: string | null = null

async function sendToOwner(subject: string, body: string): Promise<unknown> {
  // Loaded only when an email is really sent, so the import route does not carry the mail client.
  const [{ sendNotificationEmail }, { OWNER_EMAIL }] = await Promise.all([
    import('@/lib/resend-client'),
    import('@/lib/notifications/notifyOwnerOfNewSignup'),
  ])
  return sendNotificationEmail({ to: OWNER_EMAIL, subject, bodyHtml: body })
}

function warn(err: unknown): void {
  console.warn('[YahooSnapshot] site limit alert failed:', err instanceof Error ? err.message.slice(0, 200) : 'unknown error')
}

/**
 * Call when a page was refused because the site-wide daily limit is used up.
 * `reopensIn` is the phrase the manager was given, e.g. "about 6 hours".
 */
export async function alertOwnerYahooSnapshotSiteLimitReached(args: { limit: number; reopensIn: string }): Promise<void> {
  try {
    const day = new Date().toISOString().slice(0, 10)
    if (settledDay === day) return
    /*
     * NEVER FROM A TEST RUN. Importing `@prisma/client` loads `.env`, which in this repo is
     * production, so a suite that reaches the limit would otherwise write the marker there and email
     * the owner. A test that wants to see the email installs a sender.
     */
    if (!testSender && process.env.VITEST) return

    const first = await consumeDailyLimit({ ...ALERT_COUNTER, callsLimit: 1 })
    settledDay = day
    if (!first.success) return

    const send = testSender ?? sendToOwner
    const subject = 'AllFantasy: Yahoo copy-paste import reached its daily limit'
    const body = [
      `Copy-paste import has read ${args.limit} pasted Yahoo pages today, which is the site-wide daily limit.`,
      `It is closed to every account until midnight UTC, ${args.reopensIn} from now.`,
      'Managers who try are told when it reopens, that the pages they already pasted are saved, and that they can connect their Yahoo account instead.',
      `If this is real demand, raise ${YAHOO_SNAPSHOT_SITE_DAILY_PAGES_ENV} on the web service in Railway. Saving a variable there redeploys the site.`,
      `If it looks like abuse, set ${YAHOO_SNAPSHOT_IMPORT_OPEN_ENV} to 0 there, which closes copy-paste back to your preview list.`,
      'You will not get another email about this today.',
    ].join(' ')
    // Not awaited: the manager's answer does not wait for the mail provider.
    void send(subject, body).catch(warn)
  } catch (err) {
    // The marker could not be read or written, so `settledDay` is unset and the next refusal tries again.
    warn(err)
  }
}

/** Test seam: the remembered day is module state, and the sender is how a test sees an email without one being sent. */
export function __resetYahooSnapshotSiteLimitAlertForTests(sender: AlertSender | null = null): void {
  settledDay = null
  testSender = sender
}
