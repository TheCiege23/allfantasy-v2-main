import { expect, it, vi } from 'vitest'
import type { DispatchNotificationParams } from '@/lib/notifications/NotificationDispatcher'
import type { DeliveryChannelOutcome } from '@/lib/notifications/deliveryReceipt'
import { createDraftNotificationForUsers } from '@/lib/draft-notifications/DraftNotificationService'

const dispatch = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: dispatch }))
vi.mock('@/lib/draft-room/loadDraftQueueForUser', () => ({ loadDraftQueueForUser: vi.fn() }))

const outcome = (status: DeliveryChannelOutcome['status']) => ({ status, reason: 'fixture' })

it('counts reminder recipients with a successful channel once and excludes opt-outs and failures', async () => {
  dispatch.mockImplementationOnce(async ({ userIds, onDeliveryReceipt }: DispatchNotificationParams) => {
    for (const userId of userIds) {
      await onDeliveryReceipt?.({
        userId, completedAt: new Date().toISOString(),
        channels: {
          inApp: outcome(userId === 'both' ? 'stored' : 'suppressed'),
          email: outcome(userId === 'both' || userId === 'email' ? 'accepted' : 'suppressed'),
          push: outcome(userId === 'partial' ? 'partial' : 'suppressed'),
          sms: outcome(userId === 'failed' ? 'failed' : 'suppressed'),
        },
      })
    }
  })
  const count = await createDraftNotificationForUsers(
    ['both', 'email', 'partial', 'muted', 'failed'], 'draft_starting_soon', { leagueId: 'league' },
  )
  expect(count).toBe(3)
})

it('leaves other draft events and their channel policy alone', async () => {
  expect(await createDraftNotificationForUsers(['a', 'b'], 'draft_ended', { leagueId: 'league' })).toBe(2)
  expect(dispatch.mock.calls.at(-1)?.[0]).toMatchObject({ skipChannels: { email: true } })
  expect(dispatch.mock.calls.at(-1)?.[0].onDeliveryReceipt).toBeUndefined()
})
