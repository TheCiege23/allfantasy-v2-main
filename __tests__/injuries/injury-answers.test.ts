import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** `injuryAnswers`: a digest of what `resolveInjuryFacts` would say, for a caller that saves what it built from it. */
const rows = vi.hoisted(() => ({ value: [] as Array<Record<string, unknown>> }))
const findMany = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: { sportsInjury: { findMany } } }))

import { injuryAnswers, resolveInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'

const NOW = new Date('2026-12-25T23:30:00Z')
const row = (over: Record<string, unknown> = {}) => ({
  playerName: 'Ann Example', status: 'Questionable', type: null, description: null, week: 16, position: 'WR', team: 'KC',
  source: 'rolling_insights', date: new Date('2026-12-24T00:00:00Z'), fetchedAt: new Date('2026-12-25T23:20:00Z'), ...over,
})
const statusOf = async (now = NOW) =>
  (await resolveInjuryFacts({ sport: 'NFL', players: [{ name: 'Ann Example', team: 'KC' }], now })).byPlayer.get('ann example')?.status

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  rows.value = [row()]
  findMany.mockReset().mockImplementation(async () => rows.value)
})
afterEach(() => {
  setSharedReadCacheForTests(false)
  vi.useRealTimers()
})

describe('injuryAnswers', () => {
  it('does not change when a feed stamps the same rows again, in any order', async () => {
    rows.value = [row(), row({ playerName: 'Bea Example', status: 'Out' })]
    const before = await injuryAnswers('NFL', NOW)
    rows.value = [...rows.value].reverse().map((r) => ({ ...r, fetchedAt: new Date('2026-12-25T23:29:00Z') }))
    expect(await injuryAnswers('nfl', NOW)).toBe(before)
  })

  it('changes with a designation, a new row, and a row that is gone', async () => {
    const seen = [await injuryAnswers('NFL', NOW)]
    rows.value = [row({ status: 'Out' })]
    seen.push(await injuryAnswers('NFL', NOW))
    rows.value = [row({ status: 'Out' }), row({ playerName: 'Bea Example' })]
    seen.push(await injuryAnswers('NFL', NOW))
    rows.value = []
    seen.push(await injuryAnswers('NFL', NOW))
    expect(new Set(seen).size).toBe(4)
  })

  it('🛑 changes when another source wins, though no designation was edited', async () => {
    const theirs = row({ source: 'api_sports', status: 'Out', date: null, fetchedAt: new Date('2026-12-23T00:00:00Z') })
    rows.value = [row(), theirs]
    expect(await statusOf()).toBe('Questionable')
    const before = await injuryAnswers('NFL', NOW)
    rows.value = [row(), { ...theirs, fetchedAt: new Date('2026-12-25T23:25:00Z') }]
    expect(await statusOf()).toBe('Out')
    expect(await injuryAnswers('NFL', NOW)).not.toBe(before)
  })

  it('changes when a claim, or the whole feed, grows too old to use', async () => {
    const at = (iso: string) => injuryAnswers('NFL', new Date(iso))
    expect(await at('2026-12-31T00:10:00Z')).not.toBe(await at('2026-12-30T23:50:00Z')) // the claim: a week
    expect(await at('2026-12-27T11:30:00Z')).not.toBe(await at('2026-12-27T11:10:00Z')) // the feed: 36 hours
  })

  it('🛑 never sees a new designation before resolveInjuryFacts does: both read one shared copy', async () => {
    setSharedReadCacheForTests(true)
    expect(await statusOf()).toBe('Questionable')
    const before = await injuryAnswers('NFL', NOW)
    rows.value = [row({ status: 'Out' })]

    const soon = new Date(NOW.getTime() + 60_000)
    vi.setSystemTime(soon)
    expect(await statusOf(soon)).toBe('Questionable')
    expect(await injuryAnswers('NFL', soon)).toBe(before)
    expect(findMany).toHaveBeenCalledTimes(1)

    const later = new Date(NOW.getTime() + 121_000)
    vi.setSystemTime(later)
    expect(await injuryAnswers('NFL', later)).not.toBe(before)
    expect(await statusOf(later)).toBe('Out')
    expect(findMany).toHaveBeenCalledTimes(2)
  })

  it('throws when the rows cannot be read, and does not ask for a sport with no source', async () => {
    findMany.mockRejectedValue(new Error('timeout'))
    await expect(injuryAnswers('NFL', NOW)).rejects.toThrow('timeout')
    findMany.mockClear()
    expect(await injuryAnswers('NCAAF', NOW)).toBe('no source')
    expect(findMany).not.toHaveBeenCalled()
  })
})
