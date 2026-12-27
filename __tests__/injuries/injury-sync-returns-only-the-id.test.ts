// @vitest-environment node
/**
 * Saving an injury row used to make the database send the whole row back, with ESPN's ~12 KB payload in
 * it, on every one of ~860,000 saves a day. Nothing reads what comes back.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ upsert: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), feed: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsInjury: { upsert: h.upsert, findMany: h.findMany, updateMany: h.updateMany } } }))
import { syncEspnInjuriesToDb } from '@/lib/injuries/espnInjuries'

beforeEach(() => {
  h.upsert.mockReset().mockResolvedValue({ id: 'row' })
  vi.stubGlobal('fetch', h.feed)
})
afterEach(() => vi.unstubAllGlobals())

it('stores the ESPN payload and asks for nothing back but the id', async () => {
  const injury = {
    id: '77', status: 'Out', date: '2026-12-27T01:00Z', shortComment: 'Ankle.', details: { type: 'Ankle' },
    athlete: { id: '5', displayName: 'Some Player', position: { abbreviation: 'WR' } },
  }
  h.feed.mockResolvedValue(new Response(JSON.stringify({ injuries: [{ id: '1', displayName: 'Some Team', injuries: [injury] }] })))

  expect(await syncEspnInjuriesToDb({ sport: 'NFL' })).toMatchObject({ fetched: 1, written: 1, errors: [] })

  const saved = h.upsert.mock.calls[0][0]
  expect(saved.select).toEqual({ id: true })
  for (const half of [saved.create, saved.update]) {
    expect(half).toMatchObject({ playerName: 'Some Player', status: 'Out', team: 'Some Team', position: 'WR', raw: injury })
  }
})
