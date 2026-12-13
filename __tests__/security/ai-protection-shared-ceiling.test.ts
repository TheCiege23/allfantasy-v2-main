import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Work order 2026-12-12 §7.2: the AI limiter is shared across replicas, a platform-wide daily
 * ceiling stops runaway spend with one alert, and every refusal is logged without message text.
 */
const capture = vi.hoisted(() => vi.fn())
vi.mock('@/lib/error-tracking/capture', () => ({ captureException: capture }))

import { __resetSharedRateLimitForTests, __setTcpRedisForTests } from '@/lib/security/sharedRateLimit'
import {
  __resetAiCeilingAlertForTests,
  checkAiPlatformCeiling,
  checkAiRateLimitShared,
} from '@/lib/ai-protection/rate-limit'
import { runAiProtection } from '@/lib/ai-protection/withAiProtection'

function req(ip = '203.0.113.9') {
  return new Request('https://allfantasy.ai/api/chimmy', { headers: { 'x-real-ip': ip } }) as never
}

let store: Map<string, number>
beforeEach(() => {
  __resetSharedRateLimitForTests()
  __resetAiCeilingAlertForTests()
  delete process.env.UPSTASH_REDIS_REST_URL
  delete process.env.UPSTASH_REDIS_REST_TOKEN
  delete process.env.AI_PLATFORM_DAILY_CALL_CEILING
  capture.mockReset()
  store = new Map()
  __setTcpRedisForTests({
    call: async (cmd: string, key: string | number) => {
      if (cmd !== 'INCR') return 1
      const n = (store.get(String(key)) ?? 0) + 1
      store.set(String(key), n)
      return n
    },
  })
})
afterEach(() => {
  __resetSharedRateLimitForTests()
  vi.restoreAllMocks()
})

describe('AI protection, shared', () => {
  it("counts another replica's requests against the same user", async () => {
    store.set('af:rl:ai:chimmy:user:u1', 30) // chimmy allows 30 a minute
    const r = await checkAiRateLimitShared(req(), 'chimmy', { userId: 'u1', includeIpInKey: false })
    expect(r.allowed).toBe(false)
    expect(r.retryAfterSec).toBeGreaterThan(0)
  })

  it('stops everyone at the platform ceiling and alerts once a day', async () => {
    process.env.AI_PLATFORM_DAILY_CALL_CEILING = '2'
    const now = new Date('2026-12-13T10:00:00Z')
    expect((await checkAiPlatformCeiling('chimmy', now)).allowed).toBe(true)
    expect((await checkAiPlatformCeiling('chimmy', now)).allowed).toBe(true)
    const third = await checkAiPlatformCeiling('chimmy', now)
    expect(third).toMatchObject({ allowed: false, count: 3, limit: 2 })
    expect(third.retryAfterSec).toBe(14 * 3600)
    await checkAiPlatformCeiling('chimmy', now)
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('refuses with 429, logs the refusal with a hashed user and never the user id', async () => {
    process.env.AI_PLATFORM_DAILY_CALL_CEILING = '1'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const opts = { action: 'chimmy' as const, getUserId: async () => 'user-secret-id' }
    expect(await runAiProtection(req(), opts)).toBeNull()
    const res = await runAiProtection(req(), opts)
    expect(res?.status).toBe(429)
    const line = warn.mock.calls.find((c) => c[0] === '[ai-refusal]')
    expect(line).toBeDefined()
    expect(String(line![1])).toContain('platform_daily_ceiling')
    expect(String(line![1])).not.toContain('user-secret-id')
  })
})
