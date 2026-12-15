import { getNotificationDestination } from '@/lib/notification-center/NotificationRouteResolver'
import { describe, expect, it, vi } from 'vitest'
import { parseBatch, classify, tick } from '@/lib/league-import/backgroundBatch'

const db = vi.hoisted(() => ({
  $executeRaw: vi.fn().mockResolvedValue(1),
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  platformNotification: { upsert: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

describe('durable league batches', () => {
  it('accepts only unique public identifiers and drops untrusted options', () => {
    const item = { name: 'Team', sourceId: '123', force: true, token: 'discard' }
    const input = { id: '01234567-89ab-4def-89ab-012345678901', provider: 'sleeper', items: [item] }
    expect(parseBatch(input)?.items).toEqual([{ name: 'Team', sourceId: '123', previouslyDeleted: false }])
    expect(parseBatch({ ...input, items: [item, item] })).toBeNull()
    expect(parseBatch({ ...input, items: [{ ...item, sourceId: 'https://example.test/?secret=x' }] })).toBeNull()
    expect(parseBatch({ ...input, provider: 'yahoo' })).toBeNull()
  })
  it('distinguishes idempotent success from conflicting requests', () => {
    expect(classify(200, { leagueId: 'l' })).toBe('done')
    expect(classify(200, { skipped: true })).toBe('exists')
    expect(classify(409, { code: 'LEAGUE_PREVIOUSLY_DELETED' })).toBe('unconfirmed')
    expect(classify(409, { code: 'IMPORT_IN_PROGRESS' })).toBe('unconfirmed')
    expect(classify(403, { requiresAttestation: true })).toBe('needs-attestation')
    expect(classify(429, {})).toBe('provider-unavailable')
  })
})

it('continues past an expired lease without resending that league', async () => {
  db.$transaction.mockImplementation(fn => fn(db))
  const job = {
    id: 'j', owner_id: 'u', provider: 'sleeper', attempts: 0,
    items: [{ sourceId: '1' }, { sourceId: '2' }],
  }
  db.$queryRaw.mockResolvedValueOnce([{ ...job, outcomes: [], interrupted: true }])
    .mockResolvedValueOnce([{ ...job, outcomes: ['unconfirmed'], interrupted: false }])
    .mockResolvedValueOnce([])
  const commit = vi.fn().mockResolvedValue(Response.json({ leagueId: 'l2' }))
  await tick(commit)
  expect(commit).not.toHaveBeenCalled()
  expect(db.platformNotification.upsert).not.toHaveBeenCalled()
  await tick(commit)
  await tick(commit)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledWith('u', 'sleeper', job.items[1])
  expect(db.platformNotification.upsert).toHaveBeenCalledTimes(1)
  expect(db.platformNotification.upsert.mock.calls[0][0].create.meta).toMatchObject({ ready: 1, issues: 1 })
})

it('opens the correct import receipt and ignores external destinations and malformed IDs', () => {
  const notification = {
    type: 'import_complete', product: 'app', meta: { batchId: '01234567-89ab-4def-89ab-012345678901', href: 'https://example.org' },
  } as unknown as Parameters<typeof getNotificationDestination>[0]
  expect(getNotificationDestination(notification)?.href).toBe('/import?batch=01234567-89ab-4def-89ab-012345678901')
  expect(getNotificationDestination({ ...notification, meta: { batchId: '../admin' } })?.href).toBe('/dashboard')
})
