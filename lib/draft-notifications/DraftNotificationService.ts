/**
 * Draft notifications — deterministic, event-driven. No AI required for content.
 * Uses unified dispatcher for in-app + email + SMS per user preferences.
 */

import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { rosterManagerKey, teamScopedKey } from '@/lib/league/rosterManager'
import { prisma } from '@/lib/prisma'
import { resolveAppUserIds } from '@/lib/notifications/resolveAppUserIds'
import { isSystemLeagueOwner } from '@/lib/league-import/systemLeagueOwner'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { buildDraftStartingEmail } from './draftEmails'
import { loadDraftQueueForUser } from '@/lib/draft-room/loadDraftQueueForUser'
import { getBaseUrl } from '@/lib/get-base-url'
import type { DraftNotificationEventType, DraftNotificationPayload } from './types'
import { resolvePickOwner } from '@/lib/live-draft-engine/PickOwnershipResolver'
import type { TradedPickRecord } from '@/lib/live-draft-engine/types'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { formatSlot, groupByTimeZone } from '@/lib/draft-schedule/draftSchedule'

const DRAFT_ROOM_PATH = (leagueId: string) => `/league/${leagueId}/draft`

async function getLeagueName(leagueId: string): Promise<string | undefined> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true } })
  return league?.name ?? undefined
}

/**
 * Resolve app user id for a roster owner. Orphan rosters (platformUserId starting with "orphan-") have no user.
 */
export async function getAppUserIdForRoster(rosterId: string): Promise<string | null> {
  const roster = await prisma.roster.findUnique({
    where: { id: rosterId },
    select: { platformUserId: true, managerUserId: true },
  })
  // A manager's further team has a key of its own and names them (lib/league/rosterManager.ts).
  const managerId = roster ? rosterManagerKey(roster) : null
  if (!managerId || isSeatPlaceholderUserId(managerId)) return null
  return (await resolveAppUserIds([managerId]))[0] ?? null
}

/**
 * All league member AllFantasy user ids (roster owners). Excludes orphans.
 *
 * ⚠ IT NOW RETURNS WHAT ITS NAME PROMISES. `Roster.platformUserId` is our user
 * id on a native league and the SLEEPER user id on an imported one, and this
 * used to hand the raw column straight to callers — every one of which feeds a
 * notification dispatch that looks profiles up by our id and silently skips
 * what it does not recognise. Every member of every imported league was
 * dropped without an error. `resolveRecipients` translates through
 * `UserProfile.sleeperUserId`; see lib/notifications/resolveAppUserIds.ts.
 */
export async function getLeagueMemberAppUserIds(leagueId: string): Promise<string[]> {
  const rosters = await prisma.roster.findMany({
    where: { leagueId },
    select: { platformUserId: true, managerUserId: true },
  })
  const ids = new Set<string>()
  for (const r of rosters) {
    const managerId = rosterManagerKey(r)
    if (managerId && !isSeatPlaceholderUserId(managerId)) ids.add(managerId)
  }
  const resolved = await resolveAppUserIds(Array.from(ids))
  /*
   * ⚠ PLUS EVERY CLAIMED TEAM. `Roster.platformUserId` is the PROVIDER's id on an imported league —
   * an ESPN SWID, a Yahoo guid — and `resolveAppUserIds` only translates AF and Sleeper ids, so a
   * member of an ESPN league was never reached. `LeagueTeam.claimedByUserId` is always an AF id, and
   * for a public ESPN league joined by picking a team (owned by the system account) it is the ONLY
   * place the members are recorded. Read through `.then` so a narrow test double without the
   * delegate degrades to the old behaviour rather than throwing.
   */
  const claimed = await Promise.resolve()
    .then(() =>
      prisma.leagueTeam.findMany({
        where: { leagueId, claimedByUserId: { not: null } },
        select: { claimedByUserId: true },
      }),
    )
    .catch(() => [] as Array<{ claimedByUserId: string | null }>)
  const out = new Set(resolved)
  for (const t of claimed ?? []) if (t.claimedByUserId) out.add(t.claimedByUserId)
  for (const id of Array.from(out)) if (isSystemLeagueOwner(id)) out.delete(id)
  return Array.from(out)
}

async function getDraftAudience(leagueId: string): Promise<string[]> {
  const [members, league] = await Promise.all([
    getLeagueMemberAppUserIds(leagueId),
    prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } }),
  ])
  // The system account owns leagues nobody proved they run; it is not a person to notify.
  const owner = league?.userId && !isSystemLeagueOwner(league.userId) ? [league.userId] : []
  return [...new Set([...members, ...owner])]
}

/**
 * Deterministic title/body for each event type.
 */
function getTitleAndBody(
  eventType: DraftNotificationEventType,
  payload: DraftNotificationPayload
): { title: string; body: string | null; severity: 'low' | 'medium' | 'high' } {
  const league = payload.leagueName ? ` — ${payload.leagueName}` : ''
  switch (eventType) {
    case 'draft_time_set':
      // In the recipient's own zone, named ("8:00 PM PDT"), never a blanket "ET".
      return { title: `Draft time set${league}`, body: payload.draftTime ? `The draft is scheduled for ${formatSlot(payload.draftTime, payload.timeZone ?? 'America/New_York')}.` : 'The commissioner set the draft time.', severity: 'high' }
    case 'draft_started':
      return { title: `Draft started${league}`, body: 'The draft is live. Open the draft room.', severity: 'high' }
    case 'draft_ended':
      return { title: `Draft ended${league}`, body: 'The draft is complete. View your team and results.', severity: 'high' }
    case 'draft_three_picks_away':
      return { title: `You're on the clock in 3 picks${league}`, body: `Get your queue ready${payload.pickLabel ? ` for pick ${payload.pickLabel}` : ''}.`, severity: 'high' }
    case 'draft_two_picks_away':
      return { title: `You're on the clock in 2 picks${league}`, body: `Get your queue ready${payload.pickLabel ? ` for pick ${payload.pickLabel}` : ''}.`, severity: 'high' }
    case 'draft_next_pick':
      return { title: `You're on the clock next${league}`, body: payload.pickLabel ? `Pick ${payload.pickLabel} is next.` : 'Your pick is next.', severity: 'high' }
    case 'draft_on_the_clock':
      return {
        title: `You're on the clock${league}`,
        body: payload.pickLabel ? `Pick ${payload.pickLabel}. Make your selection.` : 'Make your draft pick.',
        severity: 'high',
      }
    case 'draft_approaching_timeout':
      return {
        title: `Draft timer almost up${league}`,
        body: payload.pickLabel ? `Pick ${payload.pickLabel} — time running out.` : 'Your pick is due soon.',
        severity: 'high',
      }
    case 'draft_auto_pick_fired':
      return {
        title: `Auto-pick made${league}`,
        body: payload.playerName ? `${payload.playerName} was selected for you.` : 'An auto-pick was used for your slot.',
        severity: 'medium',
      }
    case 'draft_queue_player_unavailable':
      return {
        title: `Queue player taken${league}`,
        body: 'A player in your queue was drafted by another team. Choose a new pick.',
        severity: 'medium',
      }
    case 'draft_paused':
      return {
        title: `Draft paused${league}`,
        body: 'The commissioner has paused the draft.',
        severity: 'low',
      }
    case 'draft_resumed':
      return {
        title: `Draft resumed${league}`,
        body: 'The draft has resumed.',
        severity: 'low',
      }
    case 'draft_trade_offer_received':
      return {
        title: `Draft trade offer${league}`,
        body: 'You have a new draft pick trade proposal.',
        severity: 'medium',
      }
    case 'draft_ai_trade_review_available':
      return {
        title: `Chimmy trade review ready${league}`,
        body: 'a Chimmy review is available for a draft pick trade.',
        severity: 'low',
      }
    case 'draft_orphan_ai_assigned':
      return {
        title: `Orphan/Chimmy manager updated${league}`,
        body: 'Commissioner has updated Chimmy manager settings for empty teams.',
        severity: 'low',
      }
    case 'draft_auction_outbid':
      return {
        title: `You were outbid${league}`,
        body: payload.previousBid != null ? `Your bid of $${payload.previousBid} was outbid.` : 'Another manager placed a higher bid.',
        severity: 'medium',
      }
    case 'draft_slow_reminder':
      return {
        title: `Slow draft reminder${league}`,
        body: payload.minutesRemaining != null ? `Your pick is due in about ${payload.minutesRemaining} minutes.` : 'Your draft pick is due soon.',
        severity: 'medium',
      }
    case 'draft_starting_soon':
      return {
        title: `Draft starting soon${league}`,
        body:
          payload.draftTime && typeof payload.minutesUntilStart === 'number'
            ? `Your league draft starts in ${payload.minutesUntilStart >= 120 ? `about ${Math.round(payload.minutesUntilStart / 60)} hours` : payload.minutesUntilStart >= 60 ? 'about an hour' : `${payload.minutesUntilStart} minutes`} — ${formatSlot(payload.draftTime, payload.timeZone ?? 'America/New_York')}.`
            : 'Your league draft is about to start.',
        severity: 'high',
      }
    case 'draft_intel_queue_ready':
      return {
        title: `Chimmy queue ready${league}`,
        body: payload.playerName
          ? `${payload.playerName} leads your Chimmy queue.`
          : 'Chimmy built your 5-pick queue.',
        severity: 'medium',
      }
    case 'draft_intel_player_taken':
      return {
        title: `Queued player taken${league}`,
        body: payload.playerName
          ? `${payload.playerName} just left the board. Chimmy refreshed your queue.`
          : 'A queued player was taken. Chimmy refreshed your board.',
        severity: 'high',
      }
    case 'draft_intel_on_clock_urgent':
      return {
        title: `You're on the clock${league}`,
        body: payload.playerName
          ? `Chimmy says take ${payload.playerName} now.`
          : 'Chimmy pushed an urgent on-clock recommendation.',
        severity: 'high',
      }
    case 'draft_intel_pick_confirmation':
      return {
        title: `Pick confirmed${league}`,
        body: payload.playerName ? `${payload.playerName} is locked in.` : 'Your draft pick was confirmed.',
        severity: 'medium',
      }
    case 'draft_intel_tier_break':
      return {
        title: `Tier break alert${league}`,
        body: payload.playerNames?.length
          ? `Tier shifting around ${payload.playerNames.slice(0, 2).join(', ')}.`
          : 'A board tier is breaking faster than expected.',
        severity: 'high',
      }
    case 'draft_intel_orphan_team_pick':
      return {
        title: `Orphan team pick${league}`,
        body: payload.playerName
          ? `An orphan roster auto-selected ${payload.playerName}.`
          : 'An orphan roster made an automated pick.',
        severity: 'low',
      }
    case 'draft_intel_post_draft_recap':
      return {
        title: `Draft recap ready${league}`,
        body: payload.recap ?? 'Chimmy posted your post-draft recap.',
        severity: 'medium',
      }
    default:
      return {
        title: `Draft update${league}`,
        body: null,
        severity: 'low',
      }
  }
}

function resolveCategoryForEvent(eventType: DraftNotificationEventType) {
  return eventType.startsWith('draft_intel_') ? 'draft_intel_alerts' : 'draft_alerts'
}

const PUSH_IN_APP_SMS_EVENTS = new Set<DraftNotificationEventType>([
  'draft_time_set', 'draft_started', 'draft_paused', 'draft_three_picks_away',
  'draft_two_picks_away', 'draft_next_pick', 'draft_on_the_clock', 'draft_ended',
])

const DRAFT_SMS_COPY: Partial<Record<DraftNotificationEventType, string>> = {
  draft_time_set: 'Your AllFantasy draft time was set. Open the app for details.',
  draft_started: 'Your AllFantasy draft has started. Open the draft room.',
  draft_paused: 'Your AllFantasy draft is paused. Open the app for details.',
  draft_three_picks_away: 'You are on the clock in 3 picks. Open your AllFantasy draft room.',
  draft_two_picks_away: 'You are on the clock in 2 picks. Open your AllFantasy draft room.',
  draft_next_pick: 'You are on the clock next. Open your AllFantasy draft room.',
  draft_on_the_clock: 'You are on the clock now. Make your AllFantasy draft pick.',
  draft_ended: 'Your AllFantasy draft has ended. Open the app for results.',
  // Sent as a text only to managers who ticked "Text me a reminder for the draft" (NotificationDispatcher).
  draft_starting_soon: 'Your AllFantasy draft starts soon. Open the app to get ready.',
}

/**
 * Create a single draft notification (in-app + email/SMS per preferences).
 * `emailOverride` swaps the plain email body for a designed template
 * (draftEmails renderer output) behind exactly the same category gates.
 */
export async function createDraftNotification(
  appUserId: string,
  eventType: DraftNotificationEventType,
  payload: DraftNotificationPayload,
  emailOverride?: { subject: string; html: string }
): Promise<boolean> {
  const { title, body, severity } = getTitleAndBody(eventType, payload)
  const href = DRAFT_ROOM_PATH(payload.leagueId)
  await dispatchNotification({
    userIds: [appUserId],
    category: resolveCategoryForEvent(eventType),
    productType: 'app',
    type: eventType,
    title,
    body: body ?? undefined,
    actionHref: href,
    actionLabel: 'Open draft',
    meta: { ...payload, leagueId: payload.leagueId },
    severity,
    emailOverride,
    leagueId: payload.leagueId,
    skipChannels: PUSH_IN_APP_SMS_EVENTS.has(eventType) ? { email: true } : undefined,
    smsBody: DRAFT_SMS_COPY[eventType],
    dedupePrefix: payload.eventKey ? `${eventType}:${payload.leagueId}:${payload.eventKey}` : undefined,
  })
  return true
}

/**
 * Notify multiple users (e.g. draft paused/resumed) via unified dispatcher.
 */
export async function createDraftNotificationForUsers(
  appUserIds: string[],
  eventType: DraftNotificationEventType,
  payload: DraftNotificationPayload
): Promise<number> {
  if (appUserIds.length === 0) return 0
  // The reminder cron reports recipients with a stored or accepted notification.
  // An audience member can opt out, or succeed on several channels at once.
  const reached = eventType === 'draft_starting_soon' ? new Set<string>() : null
  const { title, body, severity } = getTitleAndBody(eventType, payload)
  const href = DRAFT_ROOM_PATH(payload.leagueId)
  await dispatchNotification({
    userIds: appUserIds,
    onDeliveryReceipt: reached ? async ({ userId, channels }) => {
      if (Object.values(channels).some(({ status }) =>
        status === 'stored' || status === 'accepted' || status === 'partial' || status === 'delivered'
      )) reached.add(userId)
    } : undefined,
    category: resolveCategoryForEvent(eventType),
    productType: 'app',
    type: eventType,
    title,
    body: body ?? undefined,
    actionHref: href,
    actionLabel: 'Open draft',
    meta: { ...payload, leagueId: payload.leagueId },
    severity,
    leagueId: payload.leagueId,
    skipChannels: PUSH_IN_APP_SMS_EVENTS.has(eventType) ? { email: true } : undefined,
    smsBody: DRAFT_SMS_COPY[eventType],
    dedupePrefix: payload.eventKey ? `${eventType}:${payload.leagueId}:${payload.eventKey}` : undefined,
  })
  return reached?.size ?? appUserIds.length
}

/**
 * Event trigger: after a pick is submitted, notify the next manager they're on the clock.
 */
export async function notifyOnTheClockAfterPick(leagueId: string): Promise<void> {
  try {
    const session = await prisma.draftSession.findFirst({
      where: { leagueId },
      orderBy: CURRENT_DRAFT_SESSION_ORDER,
      include: { picks: { orderBy: { overall: 'asc' } } },
    })
    if (!session || session.status !== 'in_progress') return
    const { resolveCurrentOnTheClock } = await import('@/lib/live-draft-engine/CurrentOnTheClockResolver')
    const slotOrder = (session.slotOrder as { slot: number; rosterId: string; displayName: string }[]) ?? []
    const totalPicks = session.teamCount * session.rounds
    const progressPicks = session.picks.map((p) => ({
      overall: p.overall,
      playerName: p.playerName,
      position: p.position,
      pickMetadata: (p as { pickMetadata?: unknown | null }).pickMetadata ?? null,
    }))
    const current = resolveCurrentOnTheClock({
      totalPicks,
      picks: progressPicks,
      teamCount: session.teamCount,
      draftType: session.draftType as 'snake' | 'linear' | 'auction',
      thirdRoundReversal: session.thirdRoundReversal, reversalRound: session.reversalRound ?? null,
      slotOrder,
    })
    if (!current) return
    const tradedPicks = Array.isArray(session.tradedPicks) ? session.tradedPicks as unknown as TradedPickRecord[] : []
    const currentOwner = resolvePickOwner(current.round, current.slot, slotOrder, tradedPicks)
    const appUserId = await getAppUserIdForRoster(currentOwner?.rosterId ?? current.rosterId)
    const leagueName = await getLeagueName(leagueId)
    if (appUserId) await createDraftNotification(appUserId, 'draft_on_the_clock', {
      leagueId,
      leagueName,
      pickLabel: current.pickLabel,
      round: current.round,
      slot: current.slot,
      rosterId: current.rosterId,
      displayName: currentOwner?.displayName ?? current.displayName,
      eventKey: `${session.id}:${current.overall}`,
    })
    if (session.draftType !== 'auction') for (const [distance, eventType] of [
      [1, 'draft_next_pick'], [2, 'draft_two_picks_away'], [3, 'draft_three_picks_away'],
    ] as const) {
      if (current.overall + distance > totalPicks) continue
      const upcoming = resolveCurrentOnTheClock({ totalPicks, picksCount: current.overall + distance - 1,
        teamCount: session.teamCount, draftType: session.draftType as 'snake' | 'linear',
        thirdRoundReversal: session.thirdRoundReversal, reversalRound: session.reversalRound ?? null, slotOrder })
      if (upcoming) {
        const upcomingOwner = resolvePickOwner(upcoming.round, upcoming.slot, slotOrder, tradedPicks)
        const upcomingUser = await getAppUserIdForRoster(upcomingOwner?.rosterId ?? upcoming.rosterId)
        if (upcomingUser) await createDraftNotification(upcomingUser, eventType, {
          leagueId, leagueName, pickLabel: upcoming.pickLabel,
          rosterId: upcomingOwner?.rosterId ?? upcoming.rosterId, eventKey: `${session.id}:${upcoming.overall}`,
        })
      }
    }

  } catch (error) {
    console.error('[draft] pick notification failed', { leagueId, error })
  }
}

/**
 * Event trigger: draft paused — notify all league members.
 */
export async function notifyDraftPaused(leagueId: string): Promise<void> {
  const userIds = await getDraftAudience(leagueId)
  if (userIds.length === 0) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotificationForUsers(userIds, 'draft_paused', {
    leagueId,
    leagueName,
    eventKey: await currentDraftEventKey(leagueId),
  })
}

/**
 * Event trigger: draft resumed — notify all league members.
 */
export async function notifyDraftResumed(leagueId: string): Promise<void> {
  const userIds = await getDraftAudience(leagueId)
  if (userIds.length === 0) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotificationForUsers(userIds, 'draft_resumed', {
    leagueId,
    leagueName,
    eventKey: await currentDraftEventKey(leagueId),
  })
}

async function currentDraftEventKey(leagueId: string): Promise<string | undefined> {
  const session = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, select: { id: true, version: true } })
  return session ? `${session.id}:${session.version}` : undefined
}

export async function notifyDraftLifecycle(leagueId: string, eventType: 'draft_started' | 'draft_ended', sessionId?: string): Promise<void> {
  const userIds = await getDraftAudience(leagueId)
  if (!userIds.length) return
  await createDraftNotificationForUsers(userIds, eventType, {
    leagueId, leagueName: await getLeagueName(leagueId), eventKey: sessionId ?? await currentDraftEventKey(leagueId),
  })
}

/**
 * Members grouped by the zone their message is written in: their profile's zone, else the league's.
 * One dispatch per zone, so every member reads the time in their own clock.
 */
async function audienceByTimeZone(leagueId: string, userIds: string[]): Promise<Map<string, string[]>> {
  const [profiles, settings] = await Promise.all([
    prisma.userProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, timezone: true } }).catch(() => [] as Array<{ userId: string; timezone: string | null }>),
    prisma.leagueSettings.findUnique({ where: { leagueId }, select: { timezone: true } }).catch(() => null),
  ])
  const tzById = new Map(profiles.map((p) => [p.userId, p.timezone]))
  return groupByTimeZone(userIds.map((userId) => ({ userId, timeZone: tzById.get(userId) ?? null })), settings?.timezone ?? 'America/New_York')
}

export async function notifyDraftTimeSet(leagueId: string, draftTime: Date): Promise<void> {
  const userIds = await getDraftAudience(leagueId)
  if (!userIds.length) return
  const leagueName = await getLeagueName(leagueId)
  for (const [timeZone, ids] of await audienceByTimeZone(leagueId, userIds)) {
    await createDraftNotificationForUsers(ids, 'draft_time_set', {
      leagueId, leagueName, draftTime: draftTime.toISOString(), timeZone, eventKey: draftTime.toISOString(),
    })
  }
}

/**
 * The scheduled pre-draft reminders (lib/draft-schedule/draftStartReminders.ts): the day before and
 * the hour before, each in the member's own zone. Keyed on the draft time and the window, so moving the
 * draft sends a fresh pair and re-running the job sends nothing new.
 */
export async function notifyDraftStartsIn(leagueId: string, draftTime: Date, window: '24h' | '1h', now: Date = new Date()): Promise<number> {
  const userIds = await getDraftAudience(leagueId)
  if (!userIds.length) return 0
  const leagueName = await getLeagueName(leagueId)
  const minutesUntilStart = Math.max(1, Math.round((draftTime.getTime() - now.getTime()) / 60_000))
  let sent = 0
  for (const [timeZone, ids] of await audienceByTimeZone(leagueId, userIds)) {
    sent += await createDraftNotificationForUsers(ids, 'draft_starting_soon', {
      leagueId, leagueName, draftTime: draftTime.toISOString(), timeZone, minutesUntilStart, eventKey: `${draftTime.toISOString()}:${window}`,
    })
  }
  return sent
}

/**
 * Event trigger: auto-pick was used for this roster.
 */
export async function notifyAutoPickFired(
  leagueId: string,
  rosterId: string,
  playerName: string
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_auto_pick_fired', {
    leagueId,
    leagueName,
    rosterId,
    playerName,
  })
}

/**
 * Event trigger: queue player was unavailable (already drafted).
 */
export async function notifyQueuePlayerUnavailable(leagueId: string, rosterId: string): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_queue_player_unavailable', {
    leagueId,
    leagueName,
    rosterId,
  })
}

/**
 * Event trigger: on-clock manager is nearing timeout.
 */
export async function notifyApproachingTimeout(
  leagueId: string,
  rosterId: string,
  options?: { pickLabel?: string; round?: number; slot?: number }
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_approaching_timeout', {
    leagueId,
    leagueName,
    rosterId,
    pickLabel: options?.pickLabel,
    round: options?.round,
    slot: options?.slot,
  })
}

/**
 * Event trigger: draft start transition.
 *
 * Email goes out as the designed 22b "draft starting" template
 * (`buildDraftStartingEmail`) when it can be built from REAL data — the
 * member's round-1 slot from `slotOrder` and their actual queue count.
 * Availability is deliberately empty until a league-history loader exists;
 * the renderer prints the honest absence rather than a national-ADP guess.
 * Auction sessions have no pick slot, and a member without a slot entry, a
 * failed queue read, or an unnamed league keeps the plain dispatcher email.
 * In-app/SMS behaviour is unchanged; the `draft_alerts` category preference
 * still gates every channel.
 */
export async function notifyDraftStartingSoon(leagueId: string): Promise<void> {
  const userIds = await getLeagueMemberAppUserIds(leagueId)
  if (userIds.length === 0) return
  const leagueName = await getLeagueName(leagueId)
  const designed = leagueName
    ? await buildDraftStartingEmailsByUser(leagueId, leagueName).catch(
        () => new Map<string, { subject: string; html: string }>(),
      )
    : new Map<string, { subject: string; html: string }>()
  for (const userId of userIds) {
    await createDraftNotification(
      userId,
      'draft_starting_soon',
      { leagueId, leagueName },
      designed.get(userId),
    )
  }
}

/** Real-data inputs for the designed draft-starting email, keyed by app user id. */
async function buildDraftStartingEmailsByUser(
  leagueId: string,
  leagueName: string,
): Promise<Map<string, { subject: string; html: string }>> {
  const out = new Map<string, { subject: string; html: string }>()
  const session = await prisma.draftSession.findFirst({
    where: { leagueId },
    orderBy: CURRENT_DRAFT_SESSION_ORDER,
    select: { draftType: true, slotOrder: true },
  })
  if (!session || session.draftType === 'auction') return out
  const slotOrder = (session.slotOrder as { slot: number; rosterId: string }[] | null) ?? []
  if (slotOrder.length === 0) return out
  const slotByRosterId = new Map(slotOrder.map((entry) => [entry.rosterId, entry.slot]))
  const rosters = await prisma.roster.findMany({
    where: { leagueId },
    select: { id: true, platformUserId: true, managerUserId: true },
  })
  const baseUrl = getBaseUrl()
  for (const roster of rosters) {
    const userId = rosterManagerKey(roster)
    if (!userId || isSeatPlaceholderUserId(String(userId))) continue
    const slot = slotByRosterId.get(roster.id)
    if (slot == null) continue
    // A failed queue read must not render the "your queue is empty" warning
    // for a queue we simply could not see — that member keeps the plain email.
    const loaded = await loadDraftQueueForUser(leagueId, userId, { queueKey: teamScopedKey(roster) }).catch(() => null)
    if (!loaded) continue
    out.set(
      userId,
      buildDraftStartingEmail({
        leagueName,
        leagueId,
        pickSlot: `1.${String(slot).padStart(2, '0')}`,
        // The hook fires at the start transition itself; the renderer says
        // "starting now" for zero rather than claiming a countdown we lack.
        minutesUntilStart: 0,
        queueSize: loaded.queue.length,
        rosterHoles: [],
        availability: [],
        draftsSampled: 0,
        queueUrl: `${baseUrl}${DRAFT_ROOM_PATH(leagueId)}`,
        baseUrl,
      }),
    )
  }
  return out
}

/**
 * Event trigger: orphan AI manager mode/assignment changed.
 */
export async function notifyOrphanAiManagerAssigned(leagueId: string): Promise<void> {
  const userIds = await getLeagueMemberAppUserIds(leagueId)
  if (userIds.length === 0) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotificationForUsers(userIds, 'draft_orphan_ai_assigned', {
    leagueId,
    leagueName,
  })
}

export async function notifyDraftIntelQueueReady(
  leagueId: string,
  rosterId: string,
  options?: { playerName?: string }
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_intel_queue_ready', {
    leagueId,
    leagueName,
    rosterId,
    playerName: options?.playerName,
  })
}

export async function notifyDraftIntelPlayerTaken(
  leagueId: string,
  rosterId: string,
  playerName: string
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_intel_player_taken', {
    leagueId,
    leagueName,
    rosterId,
    playerName,
  })
}

export async function notifyDraftIntelOnClockUrgent(
  leagueId: string,
  rosterId: string,
  options?: { playerName?: string; pickLabel?: string }
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_intel_on_clock_urgent', {
    leagueId,
    leagueName,
    rosterId,
    playerName: options?.playerName,
    pickLabel: options?.pickLabel,
  })
}

export async function notifyDraftIntelPickConfirmation(
  leagueId: string,
  rosterId: string,
  playerName: string
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_intel_pick_confirmation', {
    leagueId,
    leagueName,
    rosterId,
    playerName,
  })
}

export async function notifyDraftIntelTierBreak(
  leagueId: string,
  rosterId: string,
  playerNames: string[]
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_intel_tier_break', {
    leagueId,
    leagueName,
    rosterId,
    playerNames,
  })
}

export async function notifyDraftIntelOrphanTeamPick(
  leagueId: string,
  playerName?: string
): Promise<void> {
  const userIds = await getLeagueMemberAppUserIds(leagueId)
  if (userIds.length === 0) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotificationForUsers(userIds, 'draft_intel_orphan_team_pick', {
    leagueId,
    leagueName,
    playerName,
  })
}

export async function notifyDraftIntelPostDraftRecap(
  leagueId: string,
  rosterId: string,
  recap: string
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_intel_post_draft_recap', {
    leagueId,
    leagueName,
    rosterId,
    recap,
  })
}

/**
 * Event trigger: auction bid was outbid.
 */
export async function notifyAuctionOutbid(
  leagueId: string,
  rosterId: string,
  previousBid?: number
): Promise<void> {
  const appUserId = await getAppUserIdForRoster(rosterId)
  if (!appUserId) return
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_auction_outbid', {
    leagueId,
    leagueName,
    rosterId,
    previousBid,
  })
}

/**
 * Event trigger: private draft trade AI review has been prepared.
 */
export async function notifyDraftAiTradeReviewAvailable(
  leagueId: string,
  appUserId: string,
  tradeProposalId: string
): Promise<void> {
  const leagueName = await getLeagueName(leagueId)
  await createDraftNotification(appUserId, 'draft_ai_trade_review_available', {
    leagueId,
    leagueName,
    tradeProposalId,
  })
}
