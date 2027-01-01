/**
 * Every sport in season is refreshed every night, on all 8 turns of the old rotation, and a sport the run
 * does not reach leaves a `sync_job_runs` row. Before this the NBA was missed on 12 of 29 December nights
 * behind college football, and nothing recorded it. See lib/af-projections/projectionSportOrder.ts.
 *
 * The clock, the budget, the 270 s guard, the order and the job-run writer are all the real ones. Only the
 * projection writer and the table are stand-ins, and the writer takes the time each sport takes in production.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { sport: string; status: string; errorMessage: string | null; metadata: Record<string, unknown> }

const table = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
const writeAfProjectionSnapshots = vi.fn()

vi.mock('server-only', () => ({}))
vi.mock('@/lib/af-projections/writeAfProjectionSnapshots', () => ({
  writeAfProjectionSnapshots: (...a: unknown[]) => writeAfProjectionSnapshots(...a),
}))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    syncJobRun: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        table.rows.push({ ...data })
        return { id: String(table.rows.length - 1) }
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(table.rows[Number(where.id)]!, data)
      },
      updateMany: async () => ({ count: 0 }),
    },
  },
}))

import { GET } from '@/app/api/cron/compute-projections/route'
import { projectionSportInSeason, projectionSportOrder } from '@/lib/af-projections/projectionSportOrder'
import { SUPPORTED_SPORTS } from '@/lib/sport-scope'

/** Median seconds per sport in production, 2026-12-02 to 12-31 (`sync_job_runs`, cron-compute-projections). */
const TYPICAL: Record<string, number> = { NFL: 62, NBA: 6, NHL: 10, MLB: 19, SOCCER: 18, NCAAB: 61, NCAAF: 122 }
const DAY_MS = 24 * 60 * 60 * 1000
const written = {
  written: 10, refused: 0, statLinesRead: 10, sourceSeason: 2026, targetSeason: 2026, scoringFormat: 'ppr',
  idpPreset: 'balanced', refusalsByReason: {}, basisCounts: {}, confidenceCounts: {}, errors: [],
}

let seconds: Record<string, number>
const slower = (by: number) => Object.fromEntries(Object.entries(TYPICAL).map(([s, v]) => [s, v * by]))
const eightNightsFrom = (day: string) =>
  Array.from({ length: 8 }, (_, i) => new Date(Date.parse(`${day}T07:50:00Z`) + i * DAY_MS))
const inSeasonOn = (night: Date) => SUPPORTED_SPORTS.map(String).filter((s) => projectionSportInSeason(s, night))
const sorted = (xs: string[]) => [...xs].sort()

/** One night of the real route. `reached` is every sport whose numbers were written. */
async function runNight(night: Date, query = '') {
  vi.setSystemTime(night)
  table.rows = []
  writeAfProjectionSnapshots.mockClear()
  let res: Response | undefined
  void GET(new Request(`https://example.test/api/cron/compute-projections${query}`) as never).then((r) => { res = r })
  await vi.advanceTimersByTimeAsync(280_000)
  expect(res, 'no answer by 280 s').toBeDefined()
  const rowsAtAnswer = table.rows.length
  await vi.advanceTimersByTimeAsync(1_200_000)
  const rows: Row[] = table.rows.map((r) => ({
    sport: String(r.jobScope), status: String(r.status), errorMessage: (r.errorMessage as string | null) ?? null,
    metadata: r.metadata as Record<string, unknown>,
  }))
  return {
    body: await res!.json(),
    reached: writeAfProjectionSnapshots.mock.calls.map((c) => (c[0] as { sport: string }).sport),
    rows,
    rowsAtAnswer,
    missed: rows.filter((r) => r.metadata.notReached === true),
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-29T07:50:00Z') })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  seconds = { ...TYPICAL }
  writeAfProjectionSnapshots.mockImplementation(
    ({ sport }: { sport: string }) =>
      new Promise((resolve) => setTimeout(() => resolve(written), seconds[sport]! * 1000)),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a typical night', () => {
  // One week and a day in each part of the year, so every sport is covered in and out of its season.
  it.each(['2026-09-14', '2026-12-29', '2027-03-08', '2027-05-10', '2027-07-05'])(
    'reaches every sport on all 8 turns from %s',
    async (day) => {
      const nights = eightNightsFrom(day)
      expect(new Set(nights.map((n) => Math.floor(n.getTime() / DAY_MS) % 8)).size).toBe(8)
      for (const night of nights) {
        const { reached, missed } = await runNight(night)
        const label = night.toISOString().slice(0, 10)
        expect(inSeasonOn(night).filter((s) => !reached.includes(s)), `${label}: in season and missed`).toEqual([])
        expect(sorted(reached), label).toEqual(sorted(SUPPORTED_SPORTS.map(String)))
        expect(missed, label).toEqual([])
      }
    },
  )

  it('takes NFL first on all 8 turns of its season', async () => {
    for (const night of eightNightsFrom('2026-12-29')) {
      expect((await runNight(night)).reached[0], night.toISOString()).toBe('NFL')
    }
  })
})

describe('a slow night, every sport 1.6 times as long', () => {
  it('still reaches every sport but one college sport, and both college sports get their turns', async () => {
    seconds = slower(1.6)
    const turns: Record<string, number> = { NCAAB: 0, NCAAF: 0 }
    let missedInARow = 0
    for (const night of eightNightsFrom('2026-12-29')) {
      const { reached, missed } = await runNight(night)
      for (const s of ['NFL', 'NBA', 'NHL', 'MLB', 'SOCCER']) expect(reached, night.toISOString()).toContain(s)
      expect(missed).toHaveLength(1)
      for (const s of Object.keys(turns)) if (reached.includes(s)) turns[s]! += 1
      missedInARow = reached.includes('NCAAF') ? 0 : missedInARow + 1
      expect(missedInARow, 'college football missed nights in a row').toBeLessThanOrEqual(3)
    }
    expect(turns).toEqual({ NCAAB: 6, NCAAF: 2 })
  })

  it('never misses the college sport in season for the one that is not', async () => {
    seconds = slower(1.6)
    for (const [day, playing] of [['2026-09-14', 'NCAAF'], ['2027-03-08', 'NCAAB']] as const) {
      for (const night of eightNightsFrom(day)) expect((await runNight(night)).reached, night.toISOString()).toContain(playing)
    }
  })
})

describe('a sport the run did not reach', () => {
  it('leaves a partial row in season that says what the time went to', async () => {
    seconds = slower(1.6)
    const { body, missed, rows, reached } = await runNight(new Date('2026-12-29T07:50:00Z'))
    expect(body.deferredForBudget).toContain('NCAAF')
    expect(rows).toHaveLength(7)
    expect(missed.map((r) => r.sport)).toEqual(['NCAAF'])
    expect(missed[0]!.status).toBe('partial')
    expect(missed[0]!.errorMessage).toContain('NCAAF was not refreshed this run')
    expect(missed[0]!.metadata).toMatchObject({ inSeason: true, reachedFirst: reached })
    expect(rows.filter((r) => r.status === 'success').map((r) => r.sport)).toEqual(reached)
  })

  it('leaves a waiting row out of season, which is not an alarm', async () => {
    seconds = slower(1.6)
    const { missed } = await runNight(new Date('2027-03-08T07:50:00Z'))
    expect(missed.map((r) => [r.sport, r.status])).toEqual([['NCAAF', 'waiting']])
  })

  it('does not hold up the answer, and does not count the sport still running as missed', async () => {
    seconds = { ...TYPICAL, NFL: 400 }
    const { body, rowsAtAnswer, missed, reached } = await runNight(new Date('2026-12-29T07:50:00Z'))
    expect(reached).toEqual(['NFL'])
    expect(rowsAtAnswer).toBe(1)
    expect(body.deferredForBudget).toHaveLength(7)
    expect(sorted(missed.map((r) => r.sport))).toEqual(sorted(['NBA', 'NHL', 'MLB', 'SOCCER', 'NCAAB', 'NCAAF']))
  })

  it('records nothing on a dry run', async () => {
    seconds = slower(1.6)
    const { body, rows } = await runNight(new Date('2026-12-29T07:50:00Z'), '?dryRun=1')
    expect(body.deferredForBudget).toContain('NCAAF')
    expect(rows).toEqual([])
  })
})

describe('the order itself', () => {
  it('does not let a sport out of season take the place of one being played', async () => {
    // 2026-12-22, the slowest night measured. Baseball, out of season, stood ahead of the NBA in the rotation.
    seconds = { NFL: 159, NBA: 16, NHL: 31, MLB: 90, SOCCER: 47, NCAAB: 160, NCAAF: 268 }
    const { reached, missed } = await runNight(new Date('2026-12-22T07:50:00Z'))
    expect(reached.slice(0, 4)).toEqual(['NFL', 'NHL', 'SOCCER', 'NBA'])
    expect(missed.map((r) => [r.sport, r.status])).toEqual([['NCAAB', 'partial'], ['NCAAF', 'partial']])
  })

  it('keeps every sport exactly once, and invents none', () => {
    for (const night of eightNightsFrom('2026-12-29')) {
      expect(sorted(projectionSportOrder(SUPPORTED_SPORTS.map(String), night))).toEqual(sorted(SUPPORTED_SPORTS.map(String)))
      expect(projectionSportOrder(['NHL'], night)).toEqual(['NHL'])
      expect(projectionSportOrder([], night)).toEqual([])
    }
  })
})
