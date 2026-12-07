import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/cron/commissioner-staging/route'

const scheduler = vi.hoisted(() => ({
  leagues: vi.fn(),
  settle: vi.fn(),
  stories: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findMany: scheduler.leagues } } }))
vi.mock('@/lib/core-app/commissioner/parityWorkflowService', () => ({ settleDueParities: scheduler.settle }))
vi.mock('@/lib/storyline-studio/storylineService', () => ({
  isAutoPostSweepDisabled: () => false,
  runStorylineAutoPost: scheduler.stories,
}))

const secret = 'private-local-scheduler-test-key-0001'
const league = { id: 'stage-chqa-example', platform: 'allfantasy', settings: {} }
const request = (token = secret) => new Request('https://staging.example.test/api/cron/commissioner-staging', {
  method: 'POST', headers: { Authorization: 'Bearer ' + token },
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'staging')
  vi.stubEnv('COMMISSIONER_STAGING_CRON_SECRET', secret)
  vi.stubEnv('COMMISSIONER_STAGING_CRON_LEAGUE_IDS', league.id)
  scheduler.leagues.mockResolvedValue([league])
  scheduler.settle.mockResolvedValue({ updated: 1, failed: 0 })
  scheduler.stories.mockResolvedValue({ posted: 1, errors: [], budgetStopped: false })
})
afterEach(() => vi.unstubAllEnvs())

it('settles voting and posts stories for the same isolated staging leagues', async () => {
  const response = await POST(request())
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ leagues: 1, parity: { updated: 1 }, story: { posted: 1 } })
  expect(scheduler.settle.mock.calls[0][2]).toEqual([league.id])
  expect(await scheduler.stories.mock.calls[0][0].listLeagues()).toEqual([league])
})

it('requires its own credential and refuses to run in production', async () => {
  expect((await POST(request('other-secret'))).status).toBe(401)
  vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
  expect((await POST(request())).status).toBe(404)
  expect(scheduler.leagues).not.toHaveBeenCalled()
})

it('refuses an unset or partially matched staging league list before writing', async () => {
  vi.stubEnv('COMMISSIONER_STAGING_CRON_LEAGUE_IDS', 'ordinary-league')
  expect((await POST(request())).status).toBe(503)
  vi.stubEnv('COMMISSIONER_STAGING_CRON_LEAGUE_IDS', league.id + ',stage-chqa-missing')
  expect((await POST(request())).status).toBe(503)
  expect(scheduler.settle).not.toHaveBeenCalled()
  expect(scheduler.stories).not.toHaveBeenCalled()
})
