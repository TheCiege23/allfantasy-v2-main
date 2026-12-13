// @vitest-environment node
/**
 * The player-id review queue (build plan Phase 1). It is fed from a read path that Chimmy and the
 * roster screens hit constantly, so what matters most is what it does NOT write: matches, empty
 * Sleeper slots, and an id it already wrote recently.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ executeRaw: vi.fn(), log: vi.fn() }))

vi.mock('@/lib/prisma', () => ({ prisma: { $executeRaw: mocks.executeRaw } }))
vi.mock('@/lib/logging/structured', () => ({ logStructured: mocks.log }))

import {
  __resetPlayerIdReviewQueueForTests,
  queueUnmatchedPlayerIds,
  reviewDisplayName,
  reviewKindFor,
} from '@/lib/player-identity/playerIdReviewQueue'

/** The values a call inserted, read back from the tagged-template arguments. */
function insertedIds(call: unknown[]): string[] {
  const sql = call[1] as { values: unknown[] }
  return sql.values.filter((_, i) => i % 5 === 2) as string[]
}

const HOUR = 60 * 60 * 1000

beforeEach(() => {
  vi.clearAllMocks()
  __resetPlayerIdReviewQueueForTests()
  mocks.executeRaw.mockResolvedValue(1)
  delete process.env.PLAYER_ID_REVIEW_QUEUE
})

describe('what counts as a team defense', () => {
  it('reads ESPN negative ids, team codes and def: ids as defenses', () => {
    expect(reviewKindFor('espn', '-16026')).toBe('team_defense')
    expect(reviewKindFor('manual', 'CIN')).toBe('team_defense')
    expect(reviewKindFor('manual', 'nfl:def:ARI')).toBe('team_defense')
  })

  it('leaves player ids as players, including a negative id outside ESPN', () => {
    expect(reviewKindFor('fantrax', '06ps8')).toBe('player')
    expect(reviewKindFor('fleaflicker', '15626')).toBe('player')
    expect(reviewKindFor('mfl', '-12')).toBe('player')
  })
})

describe('display name', () => {
  it('prefers a known name, else the name inside a pasted Yahoo id', () => {
    expect(reviewDisplayName('-16026', 'Ravens D/ST')).toBe('Ravens D/ST')
    expect(reviewDisplayName('yahoo-paste:josh allen|QB|BUF', null)).toBe('josh allen')
    expect(reviewDisplayName('06ps8', null)).toBeNull()
  })
})

describe('queueUnmatchedPlayerIds', () => {
  it('writes each id once in one statement, skipping Sleeper empty slots and duplicates', async () => {
    const r = await queueUnmatchedPlayerIds('Sleeper', 'nfl', [
      { id: '0', name: null }, { id: '7592', name: null }, { id: '7592', name: null }, { id: ' ', name: null },
    ])
    expect(r).toEqual({ queued: 1, skipped: 3, ok: true })
    expect(mocks.executeRaw).toHaveBeenCalledTimes(1)
    const sql = mocks.executeRaw.mock.calls[0][1] as { values: unknown[] }
    expect(sql.values.slice(0, 5)).toEqual(['sleeper', 'NFL', '7592', null, 'player'])
  })

  it('does not write the same id again within 6 hours, and does after', async () => {
    const t0 = Date.UTC(2026, 11, 12)
    await queueUnmatchedPlayerIds('espn', 'NFL', [{ id: 'e9', name: null }], t0)
    await queueUnmatchedPlayerIds('espn', 'NFL', [{ id: 'e9', name: null }], t0 + 5 * HOUR)
    expect(mocks.executeRaw).toHaveBeenCalledTimes(1)
    await queueUnmatchedPlayerIds('espn', 'NFL', [{ id: 'e9', name: null }], t0 + 6 * HOUR)
    expect(mocks.executeRaw).toHaveBeenCalledTimes(2)
  })

  it('keys the throttle by platform and sport, not by id alone', async () => {
    await queueUnmatchedPlayerIds('espn', 'NFL', [{ id: '114', name: null }])
    await queueUnmatchedPlayerIds('manual', 'NBA', [{ id: '114', name: null }])
    expect(mocks.executeRaw).toHaveBeenCalledTimes(2)
  })

  it('never throws on a failed write, logs it, and retries on the next read', async () => {
    mocks.executeRaw.mockRejectedValueOnce(new Error('db down'))
    await expect(queueUnmatchedPlayerIds('espn', 'NFL', [{ id: 'e9', name: null }])).resolves.toEqual({ queued: 0, skipped: 1, ok: false })
    expect(mocks.log).toHaveBeenCalledWith('warn', 'player_id_review_queue', 'write_failed', expect.objectContaining({ ids: 1 }))
    await queueUnmatchedPlayerIds('espn', 'NFL', [{ id: 'e9', name: null }])
    expect(mocks.executeRaw).toHaveBeenCalledTimes(2)
  })

  it('splits a large batch into statements of at most 500 rows', async () => {
    const entries = Array.from({ length: 1201 }, (_, i) => ({ id: `id${i}`, name: null }))
    await queueUnmatchedPlayerIds('fantrax', 'NCAAB', entries)
    expect(mocks.executeRaw.mock.calls.map((c) => insertedIds(c).length)).toEqual([500, 500, 201])
  })

  it('writes nothing when switched off (the read-only report sets this)', async () => {
    process.env.PLAYER_ID_REVIEW_QUEUE = 'off'
    await queueUnmatchedPlayerIds('espn', 'NFL', [{ id: 'e9', name: null }])
    expect(mocks.executeRaw).not.toHaveBeenCalled()
  })
})
