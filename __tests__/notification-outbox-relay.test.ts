/**
 * NOTIFICATION OUTBOX RELAY — regression guard.
 *
 * WHY THIS FILE EXISTS
 * `notification_outbox` was write-only for its whole life. `lib/automation/notifications.ts`
 * documented the consumer as future work ("Twilio / Resend dispatch reads from this table in a
 * later worker") and it was never written, so production sat at 4 rows, all `pending`, all
 * `attemptCount: 0`, newest 2026-06-21. Nothing failed — nothing had ever tried.
 *
 * That is not a bug a type checker or a build can catch: the producer compiles, the table exists,
 * and every enqueue succeeds. The only thing that catches an absent consumer is a test that
 * asserts a queued row actually leaves the queue. That is what this is.
 *
 * The `waiver results` case at the bottom is the one that matters for the season:
 * `processLeagueWaiversJob` is the largest producer and the waivers cron runs every 5 minutes.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const settingsProfile = vi.hoisted(() => vi.fn())
vi.mock('@/lib/user-settings', () => ({ getSettingsProfile: settingsProfile }))
const outboxFindMany = vi.fn()
const outboxUpdateMany = vi.fn()
const outboxUpdate = vi.fn()
const appUserFindUnique = vi.fn()
const leagueFindUnique = vi.fn()
const platformNotificationCreate = vi.fn()
const pirateClaimFind = vi.fn()
const pirateProtectionFind = vi.fn()
const leagueChatMessageCreate = vi.fn()

const sendNotificationEmail = vi.fn()
const sendPushToUser = vi.fn()

vi.mock('@/lib/prisma', () => ({
  prisma: {
    notificationOutbox: {
      findMany: (...a: unknown[]) => outboxFindMany(...a),
      updateMany: (...a: unknown[]) => outboxUpdateMany(...a),
      update: (...a: unknown[]) => outboxUpdate(...a),
    },
    appUser: { findUnique: (...a: unknown[]) => appUserFindUnique(...a) },
    league: { findUnique: (...a: unknown[]) => leagueFindUnique(...a) },
    platformNotification: { create: (...a: unknown[]) => platformNotificationCreate(...a) },
    pirateClaim: { findUnique: (...a: unknown[]) => pirateClaimFind(...a) },
    pirateProtectionSet: { findUnique: (...a: unknown[]) => pirateProtectionFind(...a) },
    leagueChatMessage: { create: (...a: unknown[]) => leagueChatMessageCreate(...a) },
  },
}))

vi.mock('@/lib/resend-client', () => ({
  sendNotificationEmail: (...a: unknown[]) => sendNotificationEmail(...a),
}))

vi.mock('@/lib/push-notifications/push-service', () => ({
  sendPushToUser: (...a: unknown[]) => sendPushToUser(...a),
}))

import { relayNotificationOutbox } from '@/lib/notifications/outboxRelay'

type Row = Record<string, unknown>

/** Wires the two-step read the relay does: ids to claim, then the claimed rows. */
function stageRows(rows: Row[]) {
  outboxFindMany
    .mockResolvedValueOnce(rows.map((r) => ({ id: r.id })))
    .mockResolvedValueOnce(rows)
  outboxUpdateMany.mockResolvedValue({ count: rows.length })
}

function row(over: Partial<Row> = {}): Row {
  return {
    id: 'row-1',
    leagueId: null,
    userId: 'user-1',
    channel: 'email',
    eventType: 'waiver_result',
    title: 'Claim won',
    body: 'You won Puka Nacua.',
    attemptCount: 0,
    maxAttempts: 3,
    metadata: null,
    ...over,
  }
}

/** The `data` of the single `update` the relay writes back for a row. */
function writeback(): Record<string, unknown> {
  expect(outboxUpdate).toHaveBeenCalledTimes(1)
  return (outboxUpdate.mock.calls[0]![0] as { data: Record<string, unknown> }).data
}

beforeEach(() => {
  /*
   * resetAllMocks, NOT clearAllMocks. `mockClear` leaves the `mockResolvedValueOnce` QUEUE intact,
   * and the dry-run case stages two queued reads but consumes only one — so a leftover value
   * carried into the next test and it read someone else's rows. Every default below is re-armed
   * immediately after, so resetting implementations costs nothing.
   */
  vi.resetAllMocks()
  outboxUpdate.mockResolvedValue({})
  appUserFindUnique.mockResolvedValue({ email: 'manager@example.com' })
  leagueFindUnique.mockResolvedValue({ userId: 'commish-1' })
  platformNotificationCreate.mockResolvedValue({})
  leagueChatMessageCreate.mockResolvedValue({})
  sendNotificationEmail.mockResolvedValue({ ok: true })
  sendPushToUser.mockResolvedValue([{ ok: true }])
  settingsProfile.mockResolvedValue({ notificationPreferences: null, timezone: 'UTC' })
})

describe('notification outbox relay', () => {
  it.each([
    [null, 2],
    [{ status: 'active', playerIds: [] }, 2],
    [{ status: 'active', playerIds: ['protected'] }, 0],
    [{ status: 'void', playerIds: [] }, 0],
  ] as const)('checks the exact protection period again before delivering either channel %j', async (saved, expected) => {
    const pirateProtection = { seasonId: 's', week: 3, rosterId: 'r' }
    pirateProtectionFind.mockResolvedValue(saved)
    stageRows(['push', 'in_app'].map(channel => row({
      id: channel, channel, leagueId: 'league', eventType: 'pirate_protection_reminder', metadata: { pirateProtection },
    })))
    const result = await relayNotificationOutbox()
    expect(pirateProtectionFind).toHaveBeenCalledWith(expect.objectContaining({
      where: { leagueId_seasonId_week_rosterId: { leagueId: 'league', ...pirateProtection } },
    }))
    expect(result.sent).toBe(expected)
    expect(sendPushToUser).toHaveBeenCalledTimes(expected / 2)
    expect(platformNotificationCreate).toHaveBeenCalledTimes(expected / 2)
  })

  it('keeps simultaneous Pirate actions separate and only retries the failed device', async () => {
    const metadata = { notificationCategory: 'league_announcements', actionHref: '/league/L1?tab=pirate' }
    const first = row({ id: 'protect-1', leagueId: 'L1', channel: 'push', eventType: 'pirate_protection_reminder', metadata })
    sendPushToUser.mockResolvedValueOnce([
      { ok: true, subscriptionId: 'desktop' },
      { ok: false, subscriptionId: 'expired', error: 'Subscription expired' },
      { ok: false, subscriptionId: 'phone', error: '503' },
    ])
    stageRows([first])
    expect((await relayNotificationOutbox()).retried).toBe(1)
    const retry = writeback()
    expect(retry).toMatchObject({
      status: 'pending', attemptCount: 1, lastError: '503', metadata: { ...metadata, retrySubscriptionIds: ['phone'] },
    })
    stageRows([{ ...first, ...retry }])
    expect((await relayNotificationOutbox()).sent).toBe(1)
    expect(sendPushToUser).toHaveBeenLastCalledWith('user-1',
      expect.objectContaining({ tag: 'protect-1', href: metadata.actionHref }), { retrySubscriptionIds: ['phone'] })
    stageRows([{ ...first, id: 'protect-2', leagueId: 'L2', metadata: { ...metadata, actionHref: '/league/L2?tab=pirate' } }])
    expect((await relayNotificationOutbox()).sent).toBe(1)
    expect(sendPushToUser.mock.calls.map(([, payload]) => payload.tag)).toEqual(['protect-1', 'protect-1', 'protect-2'])
    expect(sendPushToUser.mock.calls.map(([, payload]) => payload.href)).toEqual([
      '/league/L1?tab=pirate', '/league/L1?tab=pirate', '/league/L2?tab=pirate',
    ])
  })

  it('abandons an expired Pirate claim before retrying a device', async () => {
    pirateClaimFind.mockResolvedValue({ status: 'awaiting_selection' })
    stageRows([row({ channel: 'push', eventType: 'pirate_claim_created', attemptCount: 1,
      metadata: { pirateClaimId: 'claim', retrySubscriptionIds: ['phone'], expiresAt: new Date(Date.now() - 100).toISOString() },
    })])
    expect((await relayNotificationOutbox()).skipped).toBe(1)
    expect(sendPushToUser).not.toHaveBeenCalled()
  })

  it('honors muted Pirate push and in-app preferences', async () => {
    settingsProfile.mockResolvedValue({ notificationPreferences: {
      categories: { league_announcements: { enabled: true, inApp: false, push: false, email: true, sms: false } },
    }, timezone: 'UTC' })
    stageRows([row({ channel: 'push', eventType: 'pirate_claim_created',
      metadata: { notificationCategory: 'league_announcements' } })])
    const push = await relayNotificationOutbox()
    expect(push.skipped).toBe(1)
    expect(sendPushToUser).not.toHaveBeenCalled()

    vi.clearAllMocks()
    outboxUpdateMany.mockResolvedValue({ count: 1 })
    stageRows([row({ channel: 'in_app', eventType: 'pirate_protection_reminder',
      metadata: { notificationCategory: 'league_announcements' } })])
    const inApp = await relayNotificationOutbox()
    expect(inApp.skipped).toBe(1)
    expect(platformNotificationCreate).not.toHaveBeenCalled()
  })

  it.each([
    ['pirate_claim_response', 'countered', 0],
    ['pirate_claim_response_reminder', 'countered', 0],
    ['pirate_claim_counter', 'countered', 1],
    ['pirate_claim_counter_reminder', 'pending', 0],
    // A reopened steal: both notices hold until the winner picks, then neither is worth sending.
    ['pirate_claim_restored', 'awaiting_selection', 1],
    ['pirate_claim_restored', 'pending', 0],
    ['pirate_claim_restored_against', 'awaiting_selection', 1],
    ['pirate_claim_restored_against', 'transferred', 0],
  ])('relays %s only while the claim awaits that action', async (eventType, status, sent) => {
    pirateClaimFind.mockResolvedValue({ status })
    stageRows([row({ channel: 'in_app', eventType, metadata: { pirateClaimId: 'claim' } })])

    expect((await relayNotificationOutbox()).sent).toBe(sent)
    expect(platformNotificationCreate).toHaveBeenCalledTimes(sent)
  })

  it('drops a queued bracket alert after its pool opt-in is withdrawn', async () => {
    settingsProfile.mockResolvedValue({ notificationPreferences: { bracketCoach: { pool: { enabled: false } } } })
    stageRows([row({ channel: 'push', eventType: 'bracket_personal_update', metadata: { notificationCategory: 'bracket_updates', challengeId: 'pool', bracketAlertKinds: ['missing'], spoilerSafe: true } })])
    const result = await relayNotificationOutbox()
    expect(result.skipped).toBe(1)
    expect(sendPushToUser).not.toHaveBeenCalled()
    expect(writeback().lastError).toContain('bracket alerts muted')
  })

  it('drops a queued result when the user later hides spoilers', async () => {
    settingsProfile.mockResolvedValue({ notificationPreferences: { bracketCoach: { pool: { enabled: true, spoilerSafe: true } } } })
    stageRows([row({ eventType: 'bracket_personal_update', metadata: { notificationCategory: 'bracket_updates', challengeId: 'pool', bracketAlertKinds: ['result'], spoilerSafe: false } })])
    const result = await relayNotificationOutbox()
    expect(result.skipped).toBe(1)
    expect(sendNotificationEmail).not.toHaveBeenCalled()
    expect(writeback().lastError).toContain('spoiler preference changed')
  })

  it('keeps the global bracket channel gate after the pool opts in', async () => {
    settingsProfile.mockResolvedValue({ notificationPreferences: { globalEnabled: false, bracketCoach: { pool: { enabled: true } } } })
    stageRows([row({ channel: 'push', eventType: 'bracket_personal_update', metadata: { notificationCategory: 'bracket_updates', challengeId: 'pool', bracketAlertKinds: ['rank'], spoilerSafe: true } })])
    const result = await relayNotificationOutbox()
    expect(result.skipped).toBe(1)
    expect(sendPushToUser).not.toHaveBeenCalled()
    expect(writeback().lastError).toContain('notifications muted')
  })

  it('retries a partial device failure instead of losing the failed phone', async () => {
    stageRows([row({ channel: 'push' })])
    sendPushToUser.mockResolvedValue([{ ok: true }, { ok: false, error: '503' }])
    const result = await relayNotificationOutbox()
    expect(result.retried).toBe(1)
    expect(writeback().status).toBe('pending')
  })

  it('expires a live alert after an outage instead of replaying it late', async () => {
    stageRows([row({ channel: 'push', metadata: { expiresAt: new Date(Date.now() - 1000).toISOString() } })])
    const result = await relayNotificationOutbox()
    expect(sendPushToUser).not.toHaveBeenCalled()
    expect(result.skipped).toBe(1)
    expect(writeback().lastError).toContain('expired')
  })

  it('claims pending rows conditionally so two concurrent runs cannot double-send', async () => {
    stageRows([row()])
    await relayNotificationOutbox()

    const claim = outboxUpdateMany.mock.calls.find(call => call[0].where.status === 'pending')![0] as {
      where: Record<string, unknown>
      data: Record<string, unknown>
    }
    // `status: 'pending'` in the WHERE is the entire concurrency story — without it, a second
    // overlapping run re-reads the same row and sends it again. The fast tier can be superseded
    // mid-window, so overlap is a real state, not a theoretical one.
    expect(claim.where.status).toBe('pending')
    expect(claim.data.status).toBe('sending')
  })

  it('sends an email row and marks it sent with a sentAt', async () => {
    stageRows([row({ metadata: { actionHref: '/league/1', actionLabel: 'View' } })])

    const result = await relayNotificationOutbox()

    expect(sendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'manager@example.com',
        subject: 'Claim won',
        actionHref: '/league/1',
        actionLabel: 'View',
      }),
    )
    const data = writeback()
    expect(data.status).toBe('sent')
    // `sentAt` is what scripts/cron-freshness-check.mjs probes. If this stops being written the
    // monitor goes blind to exactly the failure it was added for.
    expect(data.sentAt).toBeInstanceOf(Date)
    expect(result.sent).toBe(1)
  })

  it('returns a transient send failure to pending for retry, not to failed', async () => {
    sendNotificationEmail.mockResolvedValue({ ok: false, error: 'rate limited' })
    stageRows([row({ attemptCount: 0, maxAttempts: 3 })])

    const result = await relayNotificationOutbox()

    const data = writeback()
    expect(data.status).toBe('pending')
    expect(data.attemptCount).toBe(1)
    expect(data.lastError).toContain('rate limited')
    expect(result.retried).toBe(1)
  })

  it('gives up once maxAttempts is spent instead of retrying forever', async () => {
    sendNotificationEmail.mockResolvedValue({ ok: false, error: 'mailbox full' })
    stageRows([row({ attemptCount: 2, maxAttempts: 3 })])

    const result = await relayNotificationOutbox()

    expect(writeback().status).toBe('failed')
    expect(result.failed).toBe(1)
  })

  it('records a thrown dispatch error rather than losing the row', async () => {
    sendNotificationEmail.mockRejectedValue(new Error('socket hang up'))
    stageRows([row()])

    const result = await relayNotificationOutbox()

    const data = writeback()
    expect(data.status).toBe('pending')
    expect(data.lastError).toContain('socket hang up')
    expect(result.retried).toBe(1)
  })

  it('does not retry a push row forever when the user has no subscriptions', async () => {
    // Zero subscriptions is a legitimate end state, not a transient fault — the user never granted
    // push. Retrying every 5 minutes to maxAttempts would spend the queue on users who can never
    // receive it. Production had 0 rows in web_push_subscriptions when this was written.
    sendPushToUser.mockResolvedValue([])
    stageRows([row({ channel: 'push' })])

    const result = await relayNotificationOutbox()

    expect(writeback().status).toBe('failed')
    expect(result.skipped).toBe(1)
  })

  it('writes an in_app row to platform_notifications', async () => {
    stageRows([row({ channel: 'in_app', leagueId: 'league-1' })])

    await relayNotificationOutbox()

    expect(platformNotificationCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: 'user-1', leagueId: 'league-1', title: 'Claim won' }),
      }),
    )
    expect(writeback().status).toBe('sent')
  })

  it('posts a league_chat row as the league owner', async () => {
    stageRows([row({ channel: 'league_chat', userId: null, leagueId: 'league-1' })])

    await relayNotificationOutbox()

    // LeagueChatMessage.userId is required and FKs to AppUser, so a system post needs a real
    // author; the league owner is the convention lib/league/faqGenerator.ts already uses.
    expect(leagueChatMessageCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ leagueId: 'league-1', userId: 'commish-1' }),
      }),
    )
    expect(writeback().status).toBe('sent')
  })

  it('fails an unimplemented channel loudly instead of dropping it', async () => {
    stageRows([row({ channel: 'sms' })])

    const result = await relayNotificationOutbox()

    const data = writeback()
    expect(data.status).toBe('failed')
    expect(String(data.lastError)).toContain('sms')
    expect(result.skipped).toBe(1)
  })

  it('dispatches nothing on a dry run', async () => {
    stageRows([row()])

    const result = await relayNotificationOutbox({ dryRun: true })

    expect(outboxUpdateMany).not.toHaveBeenCalled()
    expect(sendNotificationEmail).not.toHaveBeenCalled()
    expect(result.claimed).toBe(1)
  })

  it('drains a waiver-result batch end to end', async () => {
    // The season case. processLeagueWaiversJob enqueues one user notification per claim plus a
    // league-chat announcement; the waivers cron fires every 5 minutes from week 1.
    stageRows([
      row({ id: 'w1', channel: 'email', userId: 'u1', title: 'Waiver claim won' }),
      row({ id: 'w2', channel: 'push', userId: 'u2', title: 'Waiver claim lost' }),
      row({ id: 'w3', channel: 'league_chat', userId: null, leagueId: 'l1', title: 'Waivers processed' }),
    ])

    const result = await relayNotificationOutbox()

    expect(result.sent).toBe(3)
    expect(result.failed).toBe(0)
    expect(outboxUpdate).toHaveBeenCalledTimes(3)
    for (const call of outboxUpdate.mock.calls) {
      expect((call[0] as { data: { status: string } }).data.status).toBe('sent')
    }
  })
})

it.each(['email', 'push'])('suppresses a queued %s during quiet hours without morning replay', async channel => {
 vi.useFakeTimers()
 try {
  vi.setSystemTime(new Date('2026-10-20T08:00:00Z'))
  settingsProfile.mockResolvedValue({ email: 'manager@example.com', timezone: 'America/New_York', notificationPreferences: { globalEnabled: true, quietHours: { enabled: true, startHour: 22, endHour: 7, allowCritical: false }, categories: { injury_alerts: { enabled: true, inApp: true, email: true, push: true, sms: false } } } })
  stageRows([row({ channel, metadata: { notificationCategory: 'injury_alerts', severity: 'high' } })])
  const result = await relayNotificationOutbox()
  expect(result.skipped).toBe(1)
  expect(result.retried).toBe(0)
  expect(sendNotificationEmail).not.toHaveBeenCalled()
  expect(sendPushToUser).not.toHaveBeenCalled()
  expect(writeback().lastError).toContain('quiet hours')
 } finally { vi.useRealTimers() }
})

describe('stale game retry suppression', () => {
  it.each(['email', 'push'])('drops legacy %s rows without expiry metadata', async channel => {
    stageRows([row({ channel, eventType: 'game_final', createdAt: new Date(Date.now() - 86400_000) })])
    await relayNotificationOutbox()
    expect(sendNotificationEmail).not.toHaveBeenCalled()
    expect(sendPushToUser).not.toHaveBeenCalled()
    expect(outboxUpdate.mock.calls.some(call => call[0].data.lastError === 'notification expired before delivery')).toBe(true)
  })
})

it('preserves fresh game email retries', async () => {
  stageRows([row({channel:'email',eventType:'game_period_end',createdAt:new Date()})])
  await relayNotificationOutbox()
  expect(sendNotificationEmail).toHaveBeenCalled()
  expect(writeback().status).toBe('sent')
})
