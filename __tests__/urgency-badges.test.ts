/**
 * Urgency counts on the Core tabs.
 *
 * ⚠ THE RULES THAT MATTER ARE ABOUT WHAT IS NOT SHOWN. A stale "1 offer" for an
 * offer already answered, a lineup badge from a read that failed, or a zero drawn
 * as a badge would each train people to ignore the tab bar.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ cacheFind: vi.fn(), cacheUpsert: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: { sportsDataCache: { findUnique: h.cacheFind, upsert: h.cacheUpsert } },
}))

import {
  URGENCY_TTL_MS,
  URGENCY_KEY_PREFIX,
  LINEUP_URGENCY_KEY_PREFIX,
  draftLeagueIds,
  getUrgencyBadges,
  lineupLeagueIds,
  readUrgencyLeagueIds,
  recordPendingOffers,
  type UrgencyCache,
} from '@/lib/core-app/urgencyBadges'

const NOW = new Date('2026-09-14T15:00:00Z')
const MIN = 60_000
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()

const LEAGUES = [
  { id: 'L1', platform: 'sleeper', lastSyncedAt: ago(5 * MIN), draftDate: null },
  { id: 'L2', platform: 'sleeper', lastSyncedAt: ago(5 * MIN), draftDate: null },
  { id: 'L3', platform: 'espn', lastSyncedAt: null, draftDate: null },
]

const cached = (c: Partial<UrgencyCache>) => h.cacheFind.mockResolvedValue({ data: { version: 1, lineup: null, offers: {}, ...c } })

beforeEach(() => {
  h.cacheFind.mockReset()
  h.cacheUpsert.mockReset()
  h.cacheFind.mockResolvedValue(null)
  h.cacheUpsert.mockResolvedValue({})
})

describe('lineupLeagueIds / draftLeagueIds', () => {
  it('a league with an empty slot or a ruled-out starter needs you', () => {
    expect(
      lineupLeagueIds([
        { id: 'a', emptyStarters: 1, hurtStarters: 0 },
        { id: 'b', emptyStarters: 0, hurtStarters: 2 },
        { id: 'c', emptyStarters: 0, hurtStarters: 0 },
      ]),
    ).toEqual(['a', 'b'])
  })

  it('counts a draft live now, or starting within a day — once per league', () => {
    const ids = draftLeagueIds(
      [
        { id: 'soon', draftDate: new Date(NOW.getTime() + 3 * 3_600_000) },
        { id: 'later', draftDate: new Date(NOW.getTime() + 3 * 24 * 3_600_000) },
        { id: 'past', draftDate: new Date(NOW.getTime() - 3_600_000) },
        { id: 'live', draftDate: new Date(NOW.getTime() + 3_600_000) },
      ],
      ['live'],
      NOW,
    )
    expect(ids.sort()).toEqual(['live', 'soon'])
  })
})

describe('getUrgencyBadges', () => {
  const run = (over: Partial<Parameters<typeof getUrgencyBadges>[0]> = {}) =>
    getUrgencyBadges({
      userId: 'u1',
      leagues: LEAGUES,
      liveDraftLeagueIds: [],
      now: NOW,
      loadLineupLeagues: vi.fn(async () => null),
      ...over,
    })

  it('does not count a paused external league as a sync task, but preserves lineup tasks', async () => {
    const badges = await run({ pausedSyncLeagueIds: new Set(['L3']), lineupLeagues: [{ id: 'L3', emptyStarters: 1 }] })
    expect(badges.sync).toBeNull()
    expect(badges.myTeam).toBe(1)
    expect((await run({ pausedSyncLeagueIds: new Set() })).sync).toBe(1)
  })

  it('on the home, uses the lineup facts already loaded and refreshes the cache', async () => {
    const load = vi.fn(async () => null)
    const badges = await run({
      lineupLeagues: [{ id: 'L1', emptyStarters: 1 }, { id: 'L2', hurtStarters: 1 }],
      loadLineupLeagues: load,
    })
    expect(badges.myTeam).toBe(2)
    expect(load).not.toHaveBeenCalled()
    const written = h.cacheUpsert.mock.calls[0]![0].update.data as UrgencyCache
    // No 34a chips or priority on these rows, so no league has a /leagues dot: an empty map, not null.
    expect(written.lineup).toEqual({ at: NOW.toISOString(), leagueIds: ['L1', 'L2'], marks: {} })
  })

  it('on another tab, reuses a fresh cache without recomputing', async () => {
    cached({ lineup: { at: ago(4 * MIN), leagueIds: ['L2'] } })
    const load = vi.fn(async () => null)
    expect((await run({ loadLineupLeagues: load })).myTeam).toBe(1)
    expect(load).not.toHaveBeenCalled()
  })

  it('recomputes once the cache is older than 10 minutes', async () => {
    cached({ lineup: { at: ago(URGENCY_TTL_MS + MIN), leagueIds: ['L2'] } })
    const load = vi.fn(async () => [{ id: 'L1', emptyStarters: 2 }, { id: 'L3', hurtStarters: 1 }])
    expect((await run({ loadLineupLeagues: load })).myTeam).toBe(2)
    expect(load).toHaveBeenCalledTimes(1)
  })

  /* A failed read is "we do not know" — never a zero, never a stale number. */
  it('shows no lineup badge when the cache is stale and the reload fails', async () => {
    cached({ lineup: { at: ago(URGENCY_TTL_MS + MIN), leagueIds: ['L1', 'L2'] } })
    expect((await run()).myTeam).toBeNull()
  })

  it('counts offers waiting only from scans within the last 10 minutes, and only in your leagues', async () => {
    cached({
      offers: {
        L1: { at: ago(2 * MIN), waiting: 2 },
        L2: { at: ago(URGENCY_TTL_MS + MIN), waiting: 1 },
        gone: { at: ago(MIN), waiting: 1 },
        L3: { at: ago(MIN), waiting: 0 },
      },
    })
    expect((await run()).trades).toBe(1)
  })

  it('counts stale leagues by the issues queue\'s own rule', async () => {
    expect((await run()).sync).toBe(1)
  })

  it('draws nothing at all for a zero', async () => {
    const badges = await run({
      leagues: LEAGUES.slice(0, 2),
      lineupLeagues: [{ id: 'L1', emptyStarters: 0 }],
    })
    expect(badges).toEqual({ myTeam: null, trades: null, draftHq: null, sync: null, lineupLeagueIds: [], offerLeagueIds: [], leagueMarks: {} })
  })

  it('names the leagues behind each count, for the league list — the same leagues the count is made of', async () => {
    cached({
      offers: {
        L1: { at: ago(2 * MIN), waiting: 2 },
        L2: { at: ago(URGENCY_TTL_MS + MIN), waiting: 1 },
        gone: { at: ago(MIN), waiting: 1 },
      },
    })
    const badges = await run({ lineupLeagues: [{ id: 'L2', hurtStarters: 1 }, { id: 'gone', emptyStarters: 1 }, { id: 'L1', emptyStarters: 0 }] })
    expect(badges.lineupLeagueIds).toEqual(['L2'])
    expect(badges.offerLeagueIds).toEqual(['L1'])
    expect(badges.myTeam).toBe(badges.lineupLeagueIds!.length)
    expect(badges.trades).toBe(badges.offerLeagueIds!.length)
  })

  it('an unknown lineup read names no leagues — null, not an empty list', async () => {
    const badges = await run({ loadLineupLeagues: async () => null })
    expect(badges.lineupLeagueIds).toBeNull()
  })
})

describe('recordPendingOffers', () => {
  it('replaces the scanned leagues and keeps every other fresh league as it was', async () => {
    cached({ offers: { L1: { at: ago(3 * MIN), waiting: 1 }, L2: { at: ago(URGENCY_TTL_MS + MIN), waiting: 4 } } })
    await recordPendingOffers('u1', [{ leagueId: 'L3', waiting: 2 }], NOW)
    const written = h.cacheUpsert.mock.calls[0]![0].update.data as UrgencyCache
    expect(written.offers).toEqual({
      L1: { at: ago(3 * MIN), waiting: 1 },
      L3: { at: NOW.toISOString(), waiting: 2 },
    })
  })

  it('writes nothing when no scan answered', async () => {
    await recordPendingOffers('u1', [], NOW)
    expect(h.cacheUpsert).not.toHaveBeenCalled()
  })
})


describe('independent lineup and offer writes', () => {
  it.each(['offers', 'lineup'] as const)('preserves both fields when the %s write finishes last', async (late) => {
    const rows = new Map<string, unknown>()
    h.cacheFind.mockImplementation(async ({ where }: { where: { cacheKey: string } }) => {
      const data = rows.get(where.cacheKey)
      return data ? { data: JSON.parse(JSON.stringify(data)) } : null
    })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let pending = false
    h.cacheUpsert.mockImplementation(async (args: { where: { cacheKey: string }; update: { data: unknown } }) => {
      const isLineup = args.where.cacheKey.startsWith(LINEUP_URGENCY_KEY_PREFIX)
      if ((late === 'lineup') === isLineup && !pending) { pending = true; await gate }
      rows.set(args.where.cacheKey, JSON.parse(JSON.stringify(args.update.data)))
      return {}
    })
    const badges = (lineupLeagues?: Array<{ id: string; emptyStarters: number }>) => getUrgencyBadges({
      userId: 'u1', leagues: LEAGUES, liveDraftLeagueIds: [], now: NOW,
      lineupLeagues, loadLineupLeagues: async () => null,
    })
    const lateWrite = late === 'offers'
      ? recordPendingOffers('u1', [{ leagueId: 'L1', waiting: 1 }], NOW)
      : badges([{ id: 'L2', emptyStarters: 1 }])
    try {
      await vi.waitFor(() => expect(pending).toBe(true))
      if (late === 'offers') await badges([{ id: 'L2', emptyStarters: 1 }])
      else await recordPendingOffers('u1', [{ leagueId: 'L1', waiting: 1 }], NOW)
    } finally { release(); await lateWrite }
    expect(rows.has(`${URGENCY_KEY_PREFIX}u1`)).toBe(true)
    expect(rows.has(`${LINEUP_URGENCY_KEY_PREFIX}u1`)).toBe(true)
    const result = await badges()
    expect(result.myTeam).toBe(1)
    expect(result.trades).toBe(1)
  })
  it('reads fresh legacy lineup state during rollout but prefers the dedicated row', async () => {
    h.cacheFind.mockImplementation(async ({ where }: { where: { cacheKey: string } }) => ({ data: {
      version: 1, offers: {}, lineup: { at: NOW.toISOString(), leagueIds: where.cacheKey.startsWith(LINEUP_URGENCY_KEY_PREFIX) ? ['L1', 'L2'] : ['L1'] },
    } }))
    const result = await getUrgencyBadges({ userId: 'u1', leagues: LEAGUES,
      liveDraftLeagueIds: [], now: NOW, loadLineupLeagues: async () => null })
    expect(result.myTeam).toBe(2)
  })
})

describe('readUrgencyLeagueIds — the badge facts per league, read only', () => {
  it('names the fresh lineup and offer leagues and never recomputes or writes', async () => {
    cached({
      lineup: { at: ago(2 * MIN), leagueIds: ['L2'] },
      offers: { L1: { at: ago(MIN), waiting: 2 }, L3: { at: ago(MIN), waiting: 0 }, L2: { at: ago(URGENCY_TTL_MS + MIN), waiting: 1 } },
    })
    expect(await readUrgencyLeagueIds('u1', NOW)).toEqual({ lineupLeagueIds: ['L2'], offerLeagueIds: ['L1'], leagueMarks: null })
    expect(h.cacheUpsert).not.toHaveBeenCalled()
  })

  it('a stale lineup read is null — no flag from an old answer', async () => {
    cached({ lineup: { at: ago(URGENCY_TTL_MS + MIN), leagueIds: ['L2'] } })
    expect((await readUrgencyLeagueIds('u1', NOW)).lineupLeagueIds).toBeNull()
  })
})
