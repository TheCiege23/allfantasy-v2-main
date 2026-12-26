/**
 * WHO COUNTS AS A PERSON in the admin funnels: not a robot, not one of our own accounts, not a test account.
 *
 * One rule for every report, so two admin screens cannot disagree about how many people signed up. New
 * robot rows are refused when they arrive (`app/api/analytics/track`, `/app-open`); the SQL here is for the rows stored
 * before that.
 */
import { Prisma } from '@prisma/client'

import { hasAllFantasyTestAccess } from '@/lib/auth/admin'
import { isUndeliverableEmailDomain } from '@/lib/email/undeliverableDomains'
import { BOT_USER_AGENT_PATTERN } from '@/lib/observability/requestContext'

/** For a `WHERE` on "AnalyticsEvent". A row with no user agent was written by our own server, so it stays. */
export const NOT_A_BOT_SQL = Prisma.sql`("userAgent" IS NULL OR "userAgent" !~* ${BOT_USER_AGENT_PATTERN})`

/** Our companies' own addresses, including the App Store reviewer's. */
const OWN_DOMAINS: ReadonlySet<string> = new Set(['allfantasy.ai', 'brownpigllc.online', 'brownpigllc.com'])
const TEST_DOMAINS: ReadonlySet<string> = new Set(['test.com'])
/** Accounts our test runs create. */
const TEST_USERNAME = /^(?:afqa|e2e)[_-]/i
/** `app/api/user/delete` renames a closed account to this. They were real, and they did sign up. */
const CLOSED_ACCOUNT_DOMAIN = 'deleted.invalid'

/** Emails or usernames to leave out of the numbers. Grants nothing, unlike ADMIN_EMAILS. */
function excludedByName(): ReadonlySet<string> {
  return new Set((process.env.ANALYTICS_EXCLUDED_ACCOUNTS ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean))
}

export function isInternalAccount(account: { email?: string | null; username?: string | null }): boolean {
  const email = (account.email ?? '').trim().toLowerCase()
  const username = (account.username ?? '').trim().toLowerCase()
  const [local = '', domain = ''] = email.split('@')
  // `name+anything@` is the same mailbox as `name@`.
  const mailbox = email ? `${local.split('+')[0]}@${domain}` : null

  const excluded = excludedByName()
  if (excluded.has(email) || excluded.has(username)) return true
  if (hasAllFantasyTestAccess({ email: mailbox, username })) return true
  if (TEST_USERNAME.test(username)) return true
  // No email is not a test: someone can sign up by phone.
  if (!email || domain === CLOSED_ACCOUNT_DOMAIN) return false
  return (
    OWN_DOMAINS.has(domain) ||
    TEST_DOMAINS.has(domain) ||
    domain.endsWith('.local') ||
    local.startsWith('allfantasy') ||
    isUndeliverableEmailDomain(email)
  )
}

type UsersDb = {
  appUser: { findMany(args: { select: { id: true; email: true; username: true } }): Promise<Array<{ id: string; email: string | null; username: string | null }>> }
}

/** Ids of every account the reports leave out. */
export async function loadInternalUserIds(db: UsersDb): Promise<string[]> {
  const users = await db.appUser.findMany({ select: { id: true, email: true, username: true } })
  return users.filter(isInternalAccount).map((u) => u.id)
}
