/** Which stored rows scripts/cleanup-stale-season-projections.ts would remove, and that it saves them first. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('../lib/prisma', () => ({ prisma: {} }))

import { apply, wrongRows, type StoredRow } from '@/scripts/cleanup-stale-season-projections'

const NOW = new Date('2026-12-30T17:00:00Z')
const row = (id: string, sport: string, season: number, day: string, over: Partial<StoredRow> = {}): StoredRow => ({
  id, sport, season, playerName: id, position: 'C', afProjection: 10, computedAt: new Date(`${day}T07:53:00Z`), rates: { goals: 0.4, time_on_ice: 1_300 }, ...over,
})
const ids = (rows: StoredRow[], now = NOW) => wrongRows(rows, now).map((r) => `${r.id}:${r.reason}`)

describe('the rows it picks', () => {
  it('are the ones filed under a season that has not begun, once the job writes the right one again', () => {
    expect(ids([row('new', 'NHL', 2026, '2026-12-30'), row('left', 'NHL', 2027, '2026-10-18')])).toEqual(['left:leftover_season'])
  })

  it('never include next season when that is what the job writes, as baseball does in winter', () => {
    expect(ids([row('a', 'MLB', 2026, '2026-11-02'), row('b', 'MLB', 2027, '2026-12-30')])).toEqual([])
  })

  it('never include a season that has begun, whichever was written last', () => {
    expect(ids([row('a', 'NBA', 2025, '2026-12-30'), row('b', 'NBA', 2026, '2026-12-29')])).toEqual([])
    expect(ids([row('a', 'NBA', 2026, '2027-10-30'), row('b', 'NBA', 2027, '2027-10-29')], new Date('2027-10-30T17:00:00Z'))).toEqual([])
  })

  it('are left when nothing newer has been written, because they are all the sport has', () => {
    expect(ids([row('only', 'NHL', 2027, '2026-10-18')])).toEqual([])
  })

  it('include a row built from numbers no player can have, judged by position', () => {
    const rows = [
      row('real', 'NHL', 2026, '2026-12-30'),
      row('kyrou', 'NHL', 2026, '2026-12-30', { rates: { time_on_ice: 8_444.5 } }),
      row('goalie', 'NHL', 2026, '2026-12-30', { position: 'G', rates: { time_on_ice: 3_929 } }),
      row('no-rates', 'NHL', 2026, '2026-12-30', { rates: null }),
    ]
    expect(ids(rows)).toEqual(['kyrou:impossible'])
  })

  it('never include football', () => {
    expect(ids([row('a', 'NFL', 2026, '2026-12-30'), row('b', 'NFL', 2027, '2026-10-18', { rates: { time_on_ice: 99_999 } })])).toEqual([])
  })
})

describe('--apply', () => {
  it('saves each batch before it deletes it, and deletes only what it saved', async () => {
    const log: string[] = []
    const found = wrongRows([row('new', 'NHL', 2026, '2026-12-30'), row('left', 'NHL', 2027, '2026-10-18'), row('rewritten', 'NHL', 2027, '2026-10-18')], NOW)
    const tx = {
      $queryRaw: async () => { log.push('lock'); return [{ id: 'left', row: '{"id":"left"}' }] },
      $executeRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
        if (!sql.join('?').includes('DELETE')) return 0
        log.push(`delete ${JSON.stringify(values[0])}`)
        return 1
      },
    }
    const db = { $transaction: async (work: (t: unknown) => Promise<unknown>) => work(tx) }
    expect(await apply(db as never, found, (rows) => log.push(`save ${rows.join()}`))).toBe(1)
    expect(log).toEqual(['lock', 'save {"id":"left"}', 'delete ["left"]'])
  })
})
