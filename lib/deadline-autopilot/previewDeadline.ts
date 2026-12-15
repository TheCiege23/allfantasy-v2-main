import 'server-only'
import { prisma } from '@/lib/prisma'
import { leagueCommissionerAccountId } from '@/lib/commissioner/leagueCommissionerAccount'
import { getDeliveryMethodAvailability } from '@/lib/notification-settings/DeliveryMethodResolver'
import { resolveNotificationPreferences, resolvePushDevices } from '@/lib/notification-settings/NotificationPreferenceResolver'
import type { NotificationPreferences } from '@/lib/notification-settings/types'
import { hasSmsConsent } from '@/lib/sms/smsConsent'
import { emailsByDefaultForEvent, allowsLeagueEventSms } from '@/lib/notifications/channelPolicy'
import { emailWithheldByUnsubscribe } from '@/lib/email/emailSubscription'
import { isUndeliverableEmailDomain } from '@/lib/email/undeliverableDomains'
import { isCategoryAllowedForLeague } from '@/lib/notifications/leagueOverrides'
import { quietHoursSuppression } from '@/lib/notifications/quietHours'
import { decidePush } from '@/lib/notifications/pushGate'
import { pushDevice } from '@/lib/push-notifications/push-service'
import { manualReminderAllowed, nextReminderWindow, readAutopilotSettings } from './autopilot'
import { autopilotEntitled, autopilotSendEnabled, readLeagueDeadlines } from './autopilotService'

const category = 'league_announcements'
const event = { type: 'league_deadline_reminder', severity: 'medium' } as const

// Do not bootstrap profiles, reserve a transport slot or call the dispatcher.
// Only coarse eligibility, never contact data or channel choices, leaves this module.
async function audienceAccounts(ids: string[]) {
  const users = await prisma.appUser.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, displayName: true, username: true, email: true,
      profile: { select: { displayName: true, timezone: true, notificationPreferences: true, phone: true, phoneVerifiedAt: true } },
      webPushSubscriptions: { select: { endpoint: true, userAgent: true } },
    },
  })
  const emails = users.flatMap(u => u.email ? [u.email] : [])
  const suppressed = emails.length ? await prisma.emailPreference.findMany({
    where: { email: { in: emails, mode: 'insensitive' }, unsubscribedAt: { not: null } },
    select: { email: true, unsubscribedAt: true },
  }) : []
  const unsubscribed = new Set(suppressed.filter(s => emailWithheldByUnsubscribe(s, category)).map(s => s.email.toLowerCase()))
  return new Map(users.map(u => [u.id, { ...u, unsubscribed: !!u.email && unsubscribed.has(u.email.toLowerCase()) }]))
}

type Account = Awaited<ReturnType<typeof audienceAccounts>> extends Map<string, infer T> ? T : never
type Reason = 'keeper' | 'custom' | 'submitted' | 'unavailable' | 'preferences'

function eligibility(user: Account | undefined, leagueId: string, at: Date, targeted: boolean, submitted: boolean): Reason {
  if (submitted) return 'submitted'
  if (!user) return 'unavailable'
  const profile = user.profile
  const saved = profile?.notificationPreferences as NotificationPreferences | null
  const prefs = resolveNotificationPreferences(saved)
  const channels = prefs.categories?.[category]
  if (!prefs.globalEnabled || !channels?.enabled || !isCategoryAllowedForLeague(prefs, category, leagueId)) return 'preferences'
  const allowed = targeted ? 'keeper' : 'custom'
  if (channels.inApp) return allowed
  const quiet = quietHoursSuppression(prefs.quietHours, at, event.severity, profile?.timezone)
  const availability = getDeliveryMethodAvailability({
    hasEmail: !!user.email, phoneVerified: !!profile?.phoneVerifiedAt, smsConsented: hasSmsConsent(saved, profile?.phone),
  })
  const emailOn = channels.email || (saved?.categories?.[category]?.email === undefined && emailsByDefaultForEvent(category, event))
  if (emailOn && !quiet.push && availability.email && !user.unsubscribed && !isUndeliverableEmailDomain(user.email)) return allowed
  if (channels.sms && !quiet.sms && availability.sms && allowsLeagueEventSms(category, leagueId, event)) return allowed
  const devices = resolvePushDevices(saved)
  if (decidePush(saved, { category, leagueId, severity: event.severity, fallbackTimezone: profile?.timezone, now: at }).allowed &&
    user.webPushSubscriptions.some(s => devices[pushDevice(s)])) return allowed
  return 'preferences'
}

/** Rebuild the selected deadline from league data for every preview, including retries. */
export async function previewDeadline(leagueId: string, key: string, expectedAt: string, now = new Date()) {
  const league = await prisma.league.findUnique({
    where: { id: leagueId }, select: { id: true, userId: true, settings: true },
  })
  if (!league) return null
  const deadlines = (await readLeagueDeadlines(league, now)).filter(d => d.key === key)
  const d = deadlines[0]
  if (deadlines.length !== 1 || d.at.toISOString() !== expectedAt || d.at <= now) return null
  const settings = readAutopilotSettings(league.settings)
  const next = nextReminderWindow(d, settings.sent, now)
  const pending = new Set(d.recipientUserIds)
  const ids = [...new Set([...pending, ...(d.submittedUserIds ?? [])])]
  const [people, entitled] = await Promise.all([
    audienceAccounts(ids),
    leagueCommissionerAccountId(leagueId, league.userId).then(id => id ? autopilotEntitled(id) : false),
  ])
  const audience = ids.map(id => {
    const user = people.get(id)
    const label = [user?.profile?.displayName, user?.displayName, user?.username].find(s => s?.trim() && !s.includes('@'))
    return {
      name: label?.trim() ?? null,
      now: eligibility(user, leagueId, now, d.targeted, !pending.has(id)),
      next: next ? eligibility(user, leagueId, new Date(next.at), d.targeted, !pending.has(id)) : null,
    }
  })
  return {
    key: d.key, at: d.at.toISOString(), label: d.label, kind: d.kind, checkedAt: now.toISOString(),
    enabled: settings.enabled, entitled, sendEnabled: autopilotSendEnabled(),
    manualAllowed: manualReminderAllowed(settings.sent, d.key, now),
    next, audience, targeted: d.targeted, hasPending: pending.size > 0,
  }
}

export type DeadlinePreview = NonNullable<Awaited<ReturnType<typeof previewDeadline>>>
