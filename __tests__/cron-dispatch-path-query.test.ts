import { describe, expect, it } from 'vitest'

// @ts-expect-error -- .mjs script, no types. Importable only because of its `invokedDirectly` guard.
import { selectJobs } from '../scripts/cron-dispatch.mjs'
import { classifyCrons, readCronSchedule } from '../scripts/cron-tier.mjs'

const crons = [
  { path: '/api/cron/compute-projections', schedule: '0 7 * * *' },
  { path: '/api/cron/import-injuries', schedule: '0 */6 * * *' },
]

describe('cron-dispatch --path', () => {
  it('sends the query string on a registered job instead of dropping it', () => {
    const jobs = selectJobs(crons, { path: '/api/cron/compute-projections?sport=MLB' })
    expect(jobs.map((j: { path: string }) => j.path)).toEqual(['/api/cron/compute-projections?sport=MLB'])
  })

  it('keeps the registered path when no query is given', () => {
    const jobs = selectJobs(crons, { path: '/api/cron/compute-projections' })
    expect(jobs.map((j: { path: string }) => j.path)).toEqual(['/api/cron/compute-projections'])
  })

  it('still refuses a path the registry does not list, query or not', () => {
    expect(selectJobs(crons, { path: '/api/cron/not-registered?sport=MLB' })).toEqual([])
  })
})

/*
 * The real registry: `import-schedules` is declared five times, one mode each, and
 * `--path "/api/cron/import-schedules?odds=1"` sent the odds job five times in a row.
 */
describe('cron-dispatch --path on a route with several schedules', () => {
  const registry = readCronSchedule() as { path: string; schedule: string }[]
  const select = (path: string) =>
    selectJobs(registry, { path }).map((j: { path: string; schedule: string }) => `${j.schedule} ${j.path}`)

  it('sends the odds job once, on its own schedule', () => {
    expect(select('/api/cron/import-schedules?odds=1')).toEqual(['25 * * * * /api/cron/import-schedules?odds=1'])
  })

  it('selects exactly itself for every registered slow job', () => {
    const slow = classifyCrons(registry).slow as { path: string; schedule: string }[]
    expect(slow.length).toBeGreaterThan(0)
    for (const job of slow) expect(select(job.path)).toEqual([`${job.schedule} ${job.path}`])
  })

  it('sends a hand-written query once', () => {
    expect(select('/api/cron/import-schedules?sport=NBA')).toHaveLength(1)
    expect(select('/api/cron/import-schedules?sport=NBA')[0]).toContain('?sport=NBA')
  })

  it('a bare path registered only with modes still selects each mode once', () => {
    const modes = select('/api/cron/import-schedules')
    expect(modes).toHaveLength(5)
    expect(new Set(modes).size).toBe(5)
  })
})
