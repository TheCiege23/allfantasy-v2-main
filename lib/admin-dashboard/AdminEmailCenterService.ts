import "server-only"

import crypto from "crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { isUndeliverableEmailDomain } from "@/lib/email/undeliverableDomains"
import { maskAdminEmail } from "@/lib/admin-dashboard/format"
import { sendMarketingEmail } from "@/lib/email/marketing-email"
import { isPlausibleEmail } from "@/lib/admin-dashboard/parseManualRecipients"
import { isInternalAccount } from "@/lib/analytics/realPeople"
import { activationEmailEligible } from "@/lib/onboarding-retention/activationReminder"
import { loadNeverImportedAudience } from "@/lib/onboarding-retention/neverImportedAudience"

const ACTIVE_SUBSCRIPTION_STATUSES = ["active", "trialing", "past_due"]
const MAX_BROADCAST_RECIPIENTS = 500
const MAX_SENDS_PER_HOUR = 3
/*
 * ⚠ DELIBERATELY SMALLER THAN MAX_BROADCAST_RECIPIENTS. Manual entry exists for
 * "a handful of specific people" — every other need is already a rule-based
 * audience above. A generous cap here would make manual entry a second,
 * unreviewed bulk-send path that happens to skip the "does this audience
 * definition make sense" scrutiny a segment gets. 50 is comfortably above any
 * real "handful" and still nowhere near a broadcast.
 */
const MAX_MANUAL_RECIPIENTS = 50

export type AdminEmailAudience =
  | "all"
  | "free"
  | "pro"
  | "paying"
  | "token_buyers"
  | "world_cup_users"
  | "world_cup_pool_creators"
  | "world_cup_unfinalized"
  | "win_back"
  | "never_imported"
  | "waitlist_confirmed"
  | "waitlist_all"
  | "manual"

/** A curated audience with a live-computed recipient count, for the segments panel. */
export type AdminEmailSegmentCount = {
  id: AdminEmailAudience
  label: string
  description: string
  count: number
}

export type AdminEmailStatus = {
  configured: boolean
  missingEnv: string[]
  senderConfigured: boolean
  totalUsersWithEmail: number
  productUpdateOptOuts: number
  unsubscribed: number
  pendingEmailOutbox: number
  recentBroadcasts: number
  recentProviderFailures: number
  lastSendAt: string | null
  lastError: string | null
  audiences: Array<{ id: AdminEmailAudience; label: string; description: string }>
  /**
   * 29a — live-computed counts for the headline segments so an operator sees who a
   * campaign would actually reach before composing anything, not just a static
   * audience list. Kept to a curated subset (not all ten audiences) so this stays a
   * handful of cheap `count()` queries, not a query per audience on every page load.
   */
  segments: AdminEmailSegmentCount[]
}

export type AdminEmailRecipient = {
  /*
   * Null for waitlist recipients: they asked to hear from us but never created
   * an account, so there is no AppUser to point at. NotificationOutbox.userId is
   * nullable, so the send still logs -- it just logs without an owner.
   */
  userId: string | null
  email: string
  username: string | null
}

export type AdminEmailAudiencePreview = {
  audience: AdminEmailAudience
  recipientCount: number
  cappedAt: number
  sample: Array<{ username: string | null; emailMasked: string }>
  excludedOptOuts: number
  /** Account audiences only: test and company accounts, and emails that were never confirmed. */
  excludedAccounts?: number
  /** Manual mode only: entries dropped for not looking like an email at all. */
  invalidEntries?: number
}

export type AdminEmailSendResult = {
  ok: boolean
  mode: "preview" | "test" | "send"
  message: string
  preview: AdminEmailAudiencePreview
  sent: number
  failed: number
  broadcastId?: string
}

export const EMAIL_AUDIENCES: AdminEmailStatus["audiences"] = [
  { id: "all", label: "All signed-up users", description: "Everyone with an account and a confirmed email. Test accounts and opt-outs are left out." },
  /*
   * The waitlist lives in EarlyAccessSignup, NOT AppUser -- these are people who
   * asked to hear from us and never became users, so "all" never reached them.
   * 164 real addresses as of 2026-08-18.
   *
   * CONFIRMED AND EVERYONE ARE SEPARATE AUDIENCES ON PURPOSE, and it is not a
   * nicety. Only 20 of the 164 ever confirmed. Mailing the other 144 is a
   * months-old, unconfirmed list -- the exact pattern that gets a sending domain
   * blocked, which would take down password resets and league invites with it.
   * Anyone picking the wider option should have to pick it deliberately.
   */
  { id: "waitlist_confirmed", label: "Waitlist - confirmed only", description: "Early-access signups who confirmed. The safe list: strongest consent signal." },
  { id: "waitlist_all", label: "Waitlist - everyone (incl. unconfirmed)", description: "All early-access signups. Mostly never confirmed - higher bounce and complaint risk." },
  { id: "free", label: "Free users", description: "Users without an active subscription." },
  { id: "pro", label: "AF Pro / subscribed users", description: "Users with an active/trialing/past-due subscription row." },
  { id: "paying", label: "Paying users", description: "Users with subscription or completed payment records." },
  { id: "token_buyers", label: "Token buyers", description: "Users with positive token purchase ledger activity." },
  { id: "world_cup_users", label: "World Cup users", description: "Users with World Cup entries, participants, or owned pools." },
  { id: "world_cup_pool_creators", label: "World Cup pool creators", description: "Users who created World Cup pools." },
  { id: "world_cup_unfinalized", label: "Unfinalized World Cup brackets", description: "Users with incomplete World Cup entries." },
  {
    id: "win_back",
    label: "Win-back — lapsed free users",
    description:
      "Free users whose account is 30+ days old with no login signal in the last 30 days. No active subscription, so a win-back offer costs nothing to send.",
  },
  {
    id: "never_imported",
    label: "Never brought a league in",
    description:
      "Signed up, confirmed their email, got both automatic reminders, and still has no league. Test accounts and opt-outs are left out. Each person gets this once, ever.",
  },
  {
    id: "manual",
    label: "Manual recipient list",
    description: `Specific email addresses you paste in, up to ${MAX_MANUAL_RECIPIENTS}. Still checked against opt-outs and undeliverable domains.`,
  },
]

/** The subset of audiences worth a live count on every admin page load. */
const SEGMENT_PANEL_AUDIENCES: AdminEmailAudience[] = [
  "never_imported",
  "world_cup_unfinalized",
  "world_cup_pool_creators",
  "paying",
  "win_back",
]

function hasEnv(name: string): boolean {
  return Boolean(process.env[name]?.trim())
}

function sanitizeSubject(value: string): string {
  return value.trim().replace(/\s+/g, " ").slice(0, 140)
}

function sanitizeBody(value: string): string {
  return value.replace(/\r\n/g, "\n").trim().slice(0, 8000)
}

function broadcastIdFor(input: { audience: string; subject: string; body: string }): string {
  return crypto
    .createHash("sha256")
    .update(`${input.audience}\n${input.subject}\n${input.body}`)
    .digest("hex")
    .slice(0, 24)
}

function audienceWhere(audience: AdminEmailAudience): Prisma.AppUserWhereInput {
  switch (audience) {
    case "free":
      return {
        userSubscriptions: { none: { status: { in: ACTIVE_SUBSCRIPTION_STATUSES } } },
      }
    case "pro":
      return {
        userSubscriptions: { some: { status: { in: ACTIVE_SUBSCRIPTION_STATUSES } } },
      }
    case "paying":
      return {
        OR: [
          { userSubscriptions: { some: { status: { in: ACTIVE_SUBSCRIPTION_STATUSES } } } },
          { bracketPayments: { some: { status: { in: ["completed", "paid", "succeeded"] } } } },
        ],
      }
    case "token_buyers":
      return {
        tokenLedgerEntries: { some: { tokenDelta: { gt: 0 }, entryType: { contains: "purchase", mode: "insensitive" } } },
      }
    case "world_cup_users":
      return {
        OR: [
          { worldCupBracketEntries: { some: {} } },
          { worldCupBracketParticipants: { some: {} } },
          { worldCupBracketChallengesOwned: { some: {} } },
        ],
      }
    case "world_cup_pool_creators":
      return { worldCupBracketChallengesOwned: { some: {} } }
    case "world_cup_unfinalized":
      return {
        worldCupBracketEntries: {
          some: {
            isComplete: false,
            submittedAt: null,
          },
        },
      }
    case "win_back": {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      return {
        userSubscriptions: { none: { status: { in: ACTIVE_SUBSCRIPTION_STATUSES } } },
        createdAt: { lt: thirtyDaysAgo },
        identitySignals: { none: { context: "login", createdAt: { gte: thirtyDaysAgo } } },
      }
    }
    case "all":
    default:
      return {}
  }
}

async function optOutEmailSet(emails: string[]): Promise<Set<string>> {
  if (emails.length === 0) return new Set()
  const rows = await prisma.emailPreference.findMany({
    where: {
      // A bounce is saved under the address as it was typed, capitals included, so match any case.
      email: { in: emails, mode: "insensitive" },
      OR: [{ productUpdates: false }, { unsubscribedAt: { not: null } }],
    },
    select: { email: true },
  })
  return new Set(rows.map((row) => row.email.trim().toLowerCase()))
}

/**
 * The people with an account in one audience, minus everyone a broadcast must not reach: test and company
 * accounts, emails that were never confirmed, placeholder addresses, and opt-outs.
 *
 * Mailing those is what bounces, and bounces are what send password resets to spam. About one in five
 * copies of the first email to "all" bounced, nearly all of them from accounts this leaves out.
 */
async function accountRecipients(
  audience: AdminEmailAudience,
  limit: number
): Promise<{ recipients: AdminEmailRecipient[]; excludedOptOuts: number; excludedAccounts: number }> {
  const rows = await prisma.appUser.findMany({
    where: { email: { contains: "@" }, ...audienceWhere(audience) },
    select: { id: true, email: true, username: true, emailVerified: true },
    orderBy: { createdAt: "desc" },
  })
  const reachable = rows.flatMap(({ id, email, username, emailVerified }) =>
    emailVerified && activationEmailEligible(email) && !isInternalAccount({ email, username })
      ? [{ userId: id, email, username }]
      : []
  )
  const optOuts = await optOutEmailSet(reachable.map((row) => row.email.trim().toLowerCase()))
  const allowed = reachable.filter((row) => !optOuts.has(row.email.trim().toLowerCase()))
  return {
    recipients: allowed.slice(0, limit),
    excludedOptOuts: reachable.length - allowed.length,
    excludedAccounts: rows.length - reachable.length,
  }
}

/**
 * Live recipient counts for the curated segments a win-back or bracket-nudge
 * campaign would actually target. Each count comes from the same loader the
 * send path uses, so a number shown here can never disagree with what a
 * broadcast to that audience would actually reach.
 */
async function getEmailSegmentCounts(): Promise<AdminEmailSegmentCount[]> {
  return Promise.all(
    SEGMENT_PANEL_AUDIENCES.map(async (id) => {
      const meta = EMAIL_AUDIENCES.find((audience) => audience.id === id)!
      const found = id === "never_imported" ? loadNeverImportedAudience(prisma) : accountRecipients(id, MAX_BROADCAST_RECIPIENTS)
      const count = await found.then((result) => result.recipients.length, () => 0)
      return { id, label: meta.label, description: meta.description, count }
    })
  )
}

export async function getEmailCenterStatus(): Promise<AdminEmailStatus> {
  const [totalUsersWithEmail, productUpdateOptOuts, unsubscribed, pendingEmailOutbox, recentBroadcasts, failures, lastEmail, segments] =
    await Promise.all([
      prisma.appUser.count({ where: { email: { contains: "@" } } }),
      prisma.emailPreference.count({ where: { productUpdates: false } }),
      prisma.emailPreference.count({ where: { unsubscribedAt: { not: null } } }),
      prisma.notificationOutbox.count({ where: { channel: "email", status: "pending" } }),
      prisma.notificationOutbox.count({
        where: {
          channel: "email",
          eventType: "admin_marketing_broadcast",
          createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
        },
      }),
      prisma.resendEmailEvent.findMany({
        where: { eventType: { in: ["email.bounced", "email.complained", "email.failed", "email.delivery_delayed"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
      }),
      prisma.notificationOutbox.findFirst({
        where: { channel: "email" },
        orderBy: [{ sentAt: "desc" }, { updatedAt: "desc" }],
        select: { sentAt: true, updatedAt: true, lastError: true },
      }),
      getEmailSegmentCounts(),
    ])

  const missingEnv = [
    !hasEnv("RESEND_API_KEY") ? "RESEND_API_KEY" : null,
    !(hasEnv("RESEND_FROM") || hasEnv("RESEND_FROM_EMAIL") || hasEnv("EMAIL_FROM")) ? "RESEND_FROM or RESEND_FROM_EMAIL" : null,
  ].filter((item): item is string => Boolean(item))

  return {
    configured: missingEnv.length === 0,
    missingEnv,
    senderConfigured: hasEnv("RESEND_FROM") || hasEnv("RESEND_FROM_EMAIL") || hasEnv("EMAIL_FROM"),
    totalUsersWithEmail,
    productUpdateOptOuts,
    unsubscribed,
    pendingEmailOutbox,
    recentBroadcasts,
    recentProviderFailures: failures.length,
    lastSendAt: (lastEmail?.sentAt ?? lastEmail?.updatedAt)?.toISOString() ?? null,
    lastError: lastEmail?.lastError?.slice(0, 180) ?? null,
    audiences: EMAIL_AUDIENCES,
    segments,
  }
}

/**
 * Waitlist audiences resolve against EarlyAccessSignup instead of AppUser.
 *
 * These people have no account, so there is no `userId` to attach -- the
 * recipient carries a null id and the signup name as its display name.
 *
 * Reserved-domain addresses are excluded here as well as at write time. The 114
 * test rows were purged on 2026-08-18 and all three writers are now guarded, but
 * a send is irreversible and this costs one predicate.
 */
async function waitlistRecipients(
  audience: "waitlist_all" | "waitlist_confirmed",
  limit: number
): Promise<AdminEmailRecipient[]> {
  const rows = await prisma.earlyAccessSignup.findMany({
    where: {
      email: { contains: "@" },
      ...(audience === "waitlist_confirmed" ? { confirmedAt: { not: null } } : {}),
    },
    select: { email: true, name: true },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit * 2, 50), MAX_BROADCAST_RECIPIENTS * 2),
  })
  const deliverable = rows.filter((row) => !isUndeliverableEmailDomain(row.email))
  const optOuts = await optOutEmailSet(deliverable.map((row) => row.email.toLowerCase()))
  return deliverable
    .filter((row) => !optOuts.has(row.email.toLowerCase()))
    .slice(0, limit)
    .map((row) => ({ userId: null, email: row.email, username: row.name ?? null }))
}

/**
 * Manual entry gets the SAME safety chain as every rule-based audience —
 * undeliverable-domain filtering, then opt-out filtering by email — plus one
 * step neither of them needs: the raw text has to be parsed and validated
 * first, since a human typed or pasted it rather than a query producing it.
 *
 * ⚠ AN EMAIL THAT MATCHES AN EXISTING AppUser GETS THAT USER'S id ATTACHED, so
 * its NotificationOutbox row is attributed like every other user-directed send
 * rather than landing in the null-userId bucket waitlist recipients use. An
 * address with no matching account still sends — manual entry is not
 * restricted to known users — it just logs without an owner, the same as a
 * waitlist recipient today.
 */
async function manualRecipients(
  rawEntries: string[],
  limit: number
): Promise<{ recipients: AdminEmailRecipient[]; invalidEntries: number; excludedOptOuts: number }> {
  const deduped = Array.from(new Set(rawEntries.map((value) => value.trim().toLowerCase()).filter(Boolean)))
  const valid = deduped.filter(isPlausibleEmail)
  const invalidEntries = deduped.length - valid.length

  const deliverable = valid.filter((email) => !isUndeliverableEmailDomain(email))
  const optOuts = await optOutEmailSet(deliverable)
  const allowed = deliverable.filter((email) => !optOuts.has(email)).slice(0, limit)

  if (allowed.length === 0) return { recipients: [], invalidEntries, excludedOptOuts: optOuts.size }

  const knownUsers = await prisma.appUser.findMany({
    where: { email: { in: allowed, mode: "insensitive" } },
    select: { id: true, email: true, username: true },
  })
  // Phone-only accounts carry no email; the `in` filter already excludes them, the guard keeps the key a string.
  const knownByEmail = new Map(
    knownUsers.flatMap((user) => (user.email ? [[user.email.toLowerCase(), user] as const] : [])),
  )

  const recipients = allowed.map((email) => {
    const known = knownByEmail.get(email)
    return { userId: known?.id ?? null, email: known?.email ?? email, username: known?.username ?? null }
  })
  return { recipients, invalidEntries, excludedOptOuts: optOuts.size }
}

export async function previewEmailAudience(
  audience: AdminEmailAudience,
  limit = MAX_BROADCAST_RECIPIENTS,
  manualEmails: string[] = []
): Promise<{ preview: AdminEmailAudiencePreview; recipients: AdminEmailRecipient[] }> {
  if (audience === "manual") {
    const manualLimit = Math.min(limit, MAX_MANUAL_RECIPIENTS)
    const { recipients, invalidEntries, excludedOptOuts } = await manualRecipients(manualEmails, manualLimit)
    return {
      recipients,
      preview: {
        audience,
        recipientCount: recipients.length,
        cappedAt: manualLimit,
        sample: recipients.slice(0, 8).map((row) => ({
          username: row.username,
          emailMasked: maskAdminEmail(row.email),
        })),
        excludedOptOuts,
        invalidEntries,
      },
    }
  }

  if (audience === "never_imported") {
    const found = await loadNeverImportedAudience(prisma)
    const recipients = found.recipients.slice(0, limit)
    return {
      recipients,
      preview: {
        audience,
        recipientCount: recipients.length,
        cappedAt: limit,
        sample: recipients.slice(0, 8).map((row) => ({
          username: row.username,
          emailMasked: maskAdminEmail(row.email),
        })),
        excludedOptOuts: found.excludedOptOuts,
      },
    }
  }

  if (audience === "waitlist_all" || audience === "waitlist_confirmed") {
    const recipients = await waitlistRecipients(audience, limit)
    return {
      recipients,
      preview: {
        audience,
        recipientCount: recipients.length,
        cappedAt: limit,
        sample: recipients.slice(0, 8).map((row) => ({
          username: row.username,
          emailMasked: maskAdminEmail(row.email),
        })),
        excludedOptOuts: 0,
      },
    }
  }

  const { recipients, excludedOptOuts, excludedAccounts } = await accountRecipients(audience, limit)
  return {
    recipients,
    preview: {
      audience,
      recipientCount: recipients.length,
      cappedAt: limit,
      sample: recipients.slice(0, 8).map((row) => ({
        username: row.username,
        emailMasked: maskAdminEmail(row.email),
      })),
      excludedOptOuts,
      excludedAccounts,
    },
  }
}

export async function runAdminEmailAction(input: {
  mode: "preview" | "test" | "send"
  audience: AdminEmailAudience
  subject: string
  body: string
  adminEmail?: string | null
  confirm?: boolean
  /** Raw pasted/typed entries. Only read when audience === "manual". */
  manualEmails?: string[]
}): Promise<AdminEmailSendResult> {
  const subject = sanitizeSubject(input.subject)
  const body = sanitizeBody(input.body)
  if (!subject || subject.length < 4) {
    throw new Error("Subject is required.")
  }
  if (!body || body.length < 10) {
    throw new Error("Body is required.")
  }

  /*
   * ⚠ NO EARLY THROW FOR AN EMPTY manualEmails LIST, DELIBERATELY. `preview`
   * should show "0 recipients" rather than error — that is more informative
   * for an operator who has not typed anyone in yet. `test` ignores the
   * audience/recipients entirely; it always mails input.adminEmail, so an
   * empty manual list has no bearing on it. Only `send` can meaningfully fail
   * on zero recipients, and that is the recipients.length === 0 check below.
   */
  const { preview, recipients } = await previewEmailAudience(input.audience, MAX_BROADCAST_RECIPIENTS, input.manualEmails)
  if (input.mode === "preview") {
    return { ok: true, mode: "preview", message: "Preview only. No emails sent.", preview, sent: 0, failed: 0 }
  }

  /*
   * ⚠ A ZERO-RECIPIENT SEND WAS PREVIOUSLY "SUCCESSFUL" AND SILENT. It cost a
   * rate-limit slot and left a 24h duplicate-guard entry behind for nothing —
   * survivable for a rule-based audience that is rarely empty, but manual entry
   * makes an empty result routine (every pasted address opted out, every domain
   * typo'd). Refusing before the rate-limit/duplicate checks means an operator
   * who fixes the list can retry immediately rather than waiting out a slot they
   * never used.
   */
  if (input.mode === "send" && recipients.length === 0) {
    return {
      ok: false,
      mode: "send",
      message: "No recipients after filtering opt-outs/invalid entries. Nothing was sent.",
      preview,
      sent: 0,
      failed: 0,
    }
  }

  const status = await getEmailCenterStatus()
  if (!status.configured) {
    return {
      ok: false,
      mode: input.mode,
      message: `Email provider missing env: ${status.missingEnv.join(", ")}`,
      preview,
      sent: 0,
      failed: 0,
    }
  }

  if (input.mode === "test") {
    const to = input.adminEmail?.trim()
    if (!to || !to.includes("@")) {
      throw new Error("Admin email is required for test send.")
    }
    const result = await sendMarketingEmail({
      to,
      subject: `[TEST] ${subject}`,
      bodyText: body,
    })
    await prisma.notificationOutbox.create({
      data: {
        channel: "email",
        eventType: "admin_marketing_test",
        title: subject,
        body,
        status: result.ok ? "sent" : "failed",
        sentAt: result.ok ? new Date() : null,
        lastError: result.error?.slice(0, 180) ?? null,
        metadata: {
          adminEmailMasked: maskAdminEmail(to),
          providerMessageId: result.id ?? null,
        },
      },
    })
    return {
      ok: result.ok,
      mode: "test",
      message: result.ok ? "Test email sent to admin." : result.error ?? "Test email failed.",
      preview,
      sent: result.ok ? 1 : 0,
      failed: result.ok ? 0 : 1,
    }
  }

  if (!input.confirm) {
    return {
      ok: false,
      mode: "send",
      message: "Set confirm=true after previewing the recipient count.",
      preview,
      sent: 0,
      failed: 0,
    }
  }
  if (status.recentBroadcasts >= MAX_SENDS_PER_HOUR) {
    return {
      ok: false,
      mode: "send",
      message: "Broadcast rate limit reached. Try again later.",
      preview,
      sent: 0,
      failed: 0,
    }
  }

  const broadcastId = broadcastIdFor({ audience: input.audience, subject, body })
  const duplicate = await prisma.notificationOutbox.findFirst({
    where: {
      channel: "email",
      eventType: "admin_marketing_broadcast",
      title: subject,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true },
  })
  if (duplicate) {
    return {
      ok: false,
      mode: "send",
      message: "A similar broadcast was already created in the last 24 hours.",
      preview,
      sent: 0,
      failed: 0,
      broadcastId,
    }
  }

  let sent = 0
  let failed = 0
  const failures: string[] = []
  for (const recipient of recipients) {
    const message = { to: recipient.email, subject, bodyText: body }
    let result = await sendMarketingEmail(message)
    // The provider takes a couple of emails a second and refuses the rest. A refused one was not sent, so ask again.
    for (let retry = 0; retry < 3 && !result.ok && /too many requests|rate limit/i.test(result.error ?? ""); retry += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      result = await sendMarketingEmail(message)
    }
    if (result.ok) sent += 1
    else {
      failed += 1
      if (result.error && failures.length < 3) failures.push(result.error)
    }
    await prisma.notificationOutbox.create({
      data: {
        userId: recipient.userId,
        channel: "email",
        eventType: "admin_marketing_broadcast",
        title: subject,
        body,
        status: result.ok ? "sent" : "failed",
        sentAt: result.ok ? new Date() : null,
        lastError: result.error?.slice(0, 180) ?? null,
        metadata: {
          broadcastId,
          audience: input.audience,
          providerMessageId: result.id ?? null,
        },
      },
    })
  }

  return {
    ok: failed === 0,
    mode: "send",
    message: failed === 0 ? "Broadcast sent." : `Broadcast finished with ${failed} failures. ${failures.join(" ")}`.slice(0, 240),
    preview,
    sent,
    failed,
    broadcastId,
  }
}
