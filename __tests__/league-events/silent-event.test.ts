/**
 * `skipNotifications` on a league event: the league still gets its activity row and its live refresh,
 * and nobody gets an inbox item, push, email or text. A league skin pick relies on it
 * (lib/league/execute-league-settings-patch.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ dispatch: vi.fn(), createEvent: vi.fn(), realtime: vi.fn() }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ id: 'L', name: 'Kingdom North', sport: 'NFL', userId: 'commish' })) },
    leagueEvent: { create: m.createEvent },
  },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.dispatch }))
vi.mock('@/lib/draft-notifications/DraftNotificationService', () => ({ getLeagueMemberAppUserIds: vi.fn(async () => ['member']) }))
vi.mock('@/lib/league-events/realtime-store', () => ({ leagueRealtimeStore: { publish: m.realtime } }))

import { publishLeagueFanoutEvent } from '@/lib/league-events/publisher'

const event = {
  leagueId: 'L',
  eventType: 'settings_changed',
  title: 'League settings updated',
  message: 'Settings were updated (general).',
  category: 'league_announcements' as const,
  visibility: 'all_members' as const,
  actorUserId: 'commish',
}

beforeEach(() => vi.clearAllMocks())

describe('a silent league event', () => {
  it('without the flag, every member is notified', async () => {
    await publishLeagueFanoutEvent(event)
    expect(m.dispatch).toHaveBeenCalledTimes(1)
    expect([...m.dispatch.mock.calls[0]![0].userIds].sort()).toEqual(['commish', 'member'])
  })

  it('with it, nobody is, and the activity row and live refresh still happen', async () => {
    await publishLeagueFanoutEvent({ ...event, skipNotifications: true })
    expect(m.dispatch).not.toHaveBeenCalled()
    expect(m.createEvent).toHaveBeenCalledTimes(1)
    expect(m.createEvent.mock.calls[0]![0].data).toMatchObject({ leagueId: 'L', eventType: 'settings_changed', visibility: 'league' })
    expect(m.realtime).toHaveBeenCalledTimes(1)
  })
})
