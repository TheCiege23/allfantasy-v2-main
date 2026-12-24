import { describe, expect, it } from 'vitest'

// @ts-expect-error -- .mjs script, no types. Importable only because of its `invokedDirectly` guard.
import { selectJobs } from '../scripts/cron-dispatch.mjs'
// @ts-expect-error -- .mjs script, no types.
import { classifyCrons, readCronSchedule } from '../scripts/cron-tier.mjs'

type Job = { path: string; schedule: string }

const crons: Job[] = [
  { path: '/api/cron/compute-projections', schedule: '0 7 * * *' },
  { path: '/api/cron/import-injuries', schedule: '0 */6 * * *' },
  // One route, three modes: a bare one, a slow query and a fast query.
  { path: '/api/cron/stats', schedule: '40 6 * * *' },
  { path: '/api/cron/stats?multi=1', schedule: '0 8 * * *' },
  { path: '/api/cron/stats?live=1', schedule: '*/15 * * * *' },
  // Registered only with queries.
  { path: '/api/cron/games?sport=all', schedule: '0 7 * * *' },
  { path: '/api/cron/games?odds=1', schedule: '25 * * * *' },
  // Fast tier only.
  { path: '/api/cron/tick', schedule: '*/2 * * * *' },
]

const select = (path: string, from = crons): Job[] => selectJobs(from, { path })
const paths = (path: string) => select(path).map((j) => j.path)

describe('cron-dispatch --path', () => {
  it('sends the query string on a registered job instead of dropping it', () => {
    expect(paths('/api/cron/compute-projections?sport=MLB')).toEqual(['/api/cron/compute-projections?sport=MLB'])
  })

  it('keeps the registered path when no query is given', () => {
    expect(paths('/api/cron/compute-projections')).toEqual(['/api/cron/compute-projections'])
  })

  it('sends a registered query once, with the schedule it is registered under', () => {
    expect(select('/api/cron/games?odds=1')).toEqual([{ path: '/api/cron/games?odds=1', schedule: '25 * * * *' }])
    expect(select('/api/cron/stats?live=1')).toEqual([{ path: '/api/cron/stats?live=1', schedule: '*/15 * * * *' }])
  })

  it('sends an unregistered query once when the route has several modes', () => {
    expect(paths('/api/cron/games?sport=MLB')).toEqual(['/api/cron/games?sport=MLB'])
  })

  it('sends only the bare job when the bare path is itself registered', () => {
    expect(select('/api/cron/stats')).toEqual([{ path: '/api/cron/stats', schedule: '40 6 * * *' }])
  })

  it('runs every slow mode when a bare path names no single job', () => {
    expect(paths('/api/cron/games')).toEqual(['/api/cron/games?sport=all', '/api/cron/games?odds=1'])
  })

  it('still refuses a path the registry does not list as slow, query or not', () => {
    expect(select('/api/cron/not-registered')).toEqual([])
    expect(select('/api/cron/not-registered?sport=MLB')).toEqual([])
    expect(select('/api/cron/tick')).toEqual([])
    expect(select('/api/cron/tick?sport=MLB')).toEqual([])
  })
})

describe('cron-dispatch --path on the real cron-schedule.json', () => {
  const registry: Job[] = readCronSchedule()

  it.each(['/api/cron/import-schedules?odds=1', '/api/cron/import-player-game-stats?multiSport=1&days=2'])(
    'sends %s once, though its route is registered several times',
    (path) => {
      const base = path.split('?')[0]
      expect(registry.filter((c) => c.path.split('?')[0] === base).length).toBeGreaterThan(1)
      expect(select(path, registry)).toEqual(registry.filter((c) => c.path === path))
      expect(select(path, registry)).toHaveLength(1)
    },
  )

  it('re-fires exactly the stale job for every registered slow path, which is what the self-heal passes', () => {
    const slow: Job[] = classifyCrons(registry).slow
    expect(slow.length).toBeGreaterThan(0)
    for (const job of slow) expect(select(job.path, registry)).toEqual([job])
  })
})
