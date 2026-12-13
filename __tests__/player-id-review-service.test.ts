// @vitest-environment node
/**
 * The admin side of the player-id review queue. A link writes a provider id onto a player record that
 * every reader then trusts, so these pin what it refuses as much as what it does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  executeRawUnsafe: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const tx = { $executeRawUnsafe: mocks.executeRawUnsafe, playerIdReviewItem: { update: mocks.update } }
  return {
    prisma: {
      playerIdReviewItem: { findUnique: mocks.findUnique, update: mocks.update },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  }
})

import { linkColumnFor, linkReviewItem, setReviewItemStatus } from '@/lib/player-identity/playerIdReviewService'

const NOW = new Date('2026-12-12T12:00:00Z')
const item = (over: Record<string, unknown> = {}) => ({
  id: 'item1', platform: 'fantrax', sport: 'NBA', providerPlayerId: '07ap6', displayName: 'Some Rookie',
  kind: 'player', status: 'open', seenCount: 3, firstSeenAt: NOW, lastSeenAt: NOW, linkedIdentityId: null,
  resolvedAt: null, resolvedByUserId: null, note: null, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.findUnique.mockResolvedValue(item())
  mocks.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => item(data))
  mocks.executeRawUnsafe.mockResolvedValue(1)
})

describe('linkColumnFor', () => {
  it('names the one registry column for each linkable platform, and none for the rest', () => {
    expect(linkColumnFor('Fantrax')).toBe('fantraxId')
    expect(linkColumnFor('fleaflicker')).toBe('fleaflickerId')
    expect(linkColumnFor('espn')).toBe('espnId')
    expect(linkColumnFor('mfl')).toBe('mflId')
    for (const p of ['sleeper', 'manual', 'yahoo', 'fantraxId; DROP TABLE x']) expect(linkColumnFor(p)).toBeNull()
  })
})

describe('linkReviewItem', () => {
  it('writes the id onto the player in the platform column, guarded in the UPDATE, then marks the entry linked', async () => {
    const result = await linkReviewItem('item1', 'pim-1', 'admin-1')
    expect(result.ok).toBe(true)
    const [sql, id, identityId, sport] = mocks.executeRawUnsafe.mock.calls[0]
    expect(sql).toContain('SET "fantraxId" = $1')
    expect(sql).toContain('p."fantraxId" IS NULL OR p."fantraxId" = $1')
    expect(sql).toContain('NOT EXISTS')
    expect([id, identityId, sport]).toEqual(['07ap6', 'pim-1', 'NBA'])
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'linked', linkedIdentityId: 'pim-1', resolvedByUserId: 'admin-1' }),
    }))
  })

  it('refuses, and leaves the entry open, when the guarded UPDATE changes nothing', async () => {
    mocks.executeRawUnsafe.mockResolvedValue(0)
    const result = await linkReviewItem('item1', 'pim-1', 'admin-1')
    expect(result).toMatchObject({ ok: false, status: 409 })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses platforms and kinds that cannot be linked, before touching the registry', async () => {
    mocks.findUnique.mockResolvedValueOnce(item({ platform: 'yahoo' }))
    expect(await linkReviewItem('item1', 'pim-1', null)).toMatchObject({ ok: false, status: 400 })
    mocks.findUnique.mockResolvedValueOnce(item({ platform: 'espn', kind: 'team_defense' }))
    expect(await linkReviewItem('item1', 'pim-1', null)).toMatchObject({ ok: false, status: 400 })
    mocks.findUnique.mockResolvedValueOnce(item({ status: 'ignored' }))
    expect(await linkReviewItem('item1', 'pim-1', null)).toMatchObject({ ok: false, status: 409 })
    mocks.findUnique.mockResolvedValueOnce(null)
    expect(await linkReviewItem('nope', 'pim-1', null)).toMatchObject({ ok: false, status: 404 })
    expect(mocks.executeRawUnsafe).not.toHaveBeenCalled()
  })
})

describe('setReviewItemStatus', () => {
  it('ignores an entry with a trimmed note, and reopens an ignored one', async () => {
    const ignored = await setReviewItemStatus('item1', 'ignored', 'admin-1', '  not a player  ')
    expect(ignored.ok).toBe(true)
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({ status: 'ignored', note: 'not a player', resolvedByUserId: 'admin-1' })

    mocks.findUnique.mockResolvedValueOnce(item({ status: 'ignored' }))
    const reopened = await setReviewItemStatus('item1', 'open', 'admin-1')
    expect(reopened.ok).toBe(true)
    expect(mocks.update.mock.calls[1][0].data).toEqual({ status: 'open', resolvedAt: null, resolvedByUserId: null })
  })

  it('will not reopen a linked entry', async () => {
    mocks.findUnique.mockResolvedValueOnce(item({ status: 'linked' }))
    expect(await setReviewItemStatus('item1', 'open', null)).toMatchObject({ ok: false, status: 409 })
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
