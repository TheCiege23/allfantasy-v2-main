/**
 * A week's slate, read from the stored schedule (NCAAB, soccer, MLB): which games hold the week open.
 *
 * Measured on production 2026-12-20: three NCAAB games postponed on 14-15 Nov and one still `scheduled` from 9 Nov
 * sat in a schedule synced that morning. Counted as unfinished, each held its week open for good.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { readWeekSlate } from '@/lib/redraft/weekFinalizer'

type G = { gameId: string; day: string; startTime: string | null; status: string; seasonType: 'regular'; eventName: null; replacedBy: null }
const game = (gameId: string, day: string, status: string): G => ({ gameId, day, startTime: `${day}T23:00:00Z`, status, seasonType: 'regular', eventName: null, replacedBy: null })

function db(sport: string, games: G[], syncedAt: string | null) {
  const byDay = new Map<string, G[]>()
  for (const g of games) byDay.set(g.day, [...(byDay.get(g.day) ?? []), g])
  return {
    sportsDataCache: {
      findUnique: vi.fn(async () => ({ cacheKey: `${sport}:rischedule:2026:meta`, data: syncedAt ? { syncedAt } : {} })),
      findMany: vi.fn(async ({ where }: { where: { cacheKey: { in: string[] } } }) =>
        where.cacheKey.in.flatMap((key) => {
          const day = key.split(':')[3]
          return byDay.has(day) ? [{ cacheKey: key, data: { games: byDay.get(day) } }] : []
        }),
      ),
    },
    playerGameStat: { findMany: vi.fn(async () => []) },
  } as never
}

const window = { start: new Date('2026-11-09T05:00:00Z'), end: new Date('2026-11-16T05:00:00Z') }
// `synced` is when the stored schedule was last re-read from the provider.
const slate = (sport: string, games: G[], synced: string | null) =>
  readWeekSlate(db(sport, games, synced), { sport, season: 2026, week: 2, seasonType: 'regular', dateWindow: window, now: new Date('2026-12-20T12:00:00Z') })

describe('the stored-schedule slate', () => {
  it('🛑 an NCAAB game still postponed in a schedule re-read more than three days later is a blank: the week can seal', async () => {
    const s = await slate('NCAAB', [game('a', '2026-11-13', 'completed'), game('b', '2026-11-14', 'postponed')], '2026-12-20T12:00:00Z')
    expect(s).toMatchObject({ games: 2, final: 1, unfinished: 0, cancelled: 1 })
  })

  it('🛑 a game still "scheduled" in a schedule re-read more than three days after its start was never played', async () => {
    const s = await slate('NCAAB', [game('a', '2026-11-13', 'completed'), game('c', '2026-11-09', 'scheduled')], '2026-12-20T12:00:00Z')
    expect(s).toMatchObject({ final: 1, unfinished: 0, cancelled: 1 })
  })

  it('[control] re-read within three days of the start, a "scheduled" game still holds the week open', async () => {
    const s = await slate('NCAAB', [game('a', '2026-11-13', 'completed'), game('c', '2026-11-15', 'scheduled')], '2026-11-16T12:00:00Z')
    expect(s).toMatchObject({ final: 1, unfinished: 1, cancelled: 0 })
  })

  it('[control] an NCAAB game postponed this week still holds it open: it can be made up before the week ends', async () => {
    const s = await slate('NCAAB', [game('a', '2026-11-13', 'completed'), game('b', '2026-11-14', 'postponed')], '2026-11-15T12:00:00Z')
    expect(s).toMatchObject({ final: 1, unfinished: 1, cancelled: 0 })
  })

  it('[control] a schedule with no recorded sync time proves nothing: the old "scheduled" game holds the week open', async () => {
    const s = await slate('NCAAB', [game('a', '2026-11-13', 'completed'), game('c', '2026-11-09', 'scheduled')], null)
    expect(s).toMatchObject({ final: 1, unfinished: 1, cancelled: 0 })
  })

  it('[control] a game in play holds the week open however old it is', async () => {
    const s = await slate('NCAAB', [game('d', '2026-11-10', 'in_progress')], '2026-12-20T12:00:00Z')
    expect(s).toMatchObject({ final: 0, unfinished: 1 })
  })
})
