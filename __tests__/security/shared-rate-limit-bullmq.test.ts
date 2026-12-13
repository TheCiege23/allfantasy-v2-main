import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetSharedRateLimitForTests,
  __setTcpRedisForTests,
  consumeSharedRateLimit,
} from '@/lib/security/sharedRateLimit'

/**
 * Work order 2026-12-12 §7.1: with no Upstash REST store, the shared limit counts in the BullMQ Redis,
 * and a Redis that never answers (its client never gives up on a command) cannot stall the caller.
 */
const ENV = ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'] as const
beforeEach(() => {
  __resetSharedRateLimitForTests()
  for (const k of ENV) delete process.env[k]
})
afterEach(() => {
  __resetSharedRateLimitForTests()
  vi.useRealTimers()
})

describe('consumeSharedRateLimit on the BullMQ Redis', () => {
  it('counts in Redis, so another instance\'s attempts are spent too', async () => {
    const store = new Map<string, number>()
    const calls: string[] = []
    __setTcpRedisForTests({
      call: async (cmd: string, key: string | number) => {
        calls.push(cmd)
        if (cmd === 'INCR') { const n = (store.get(String(key)) ?? 0) + 1; store.set(String(key), n); return n }
        return 1
      },
    })
    store.set('af:rl:signup:1.2.3.4', 5) // five attempts already spent on another replica
    const r = await consumeSharedRateLimit('signup:1.2.3.4', 5, 600)
    expect(r).toEqual({ success: false, count: 6 })
    expect(calls).toEqual(['INCR'])
  })

  it('sets the window on the first hit', async () => {
    const calls: Array<[string, unknown[]]> = []
    __setTcpRedisForTests({ call: async (cmd: string, ...args: unknown[]) => { calls.push([cmd, args]); return cmd === 'INCR' ? 1 : 1 } })
    await consumeSharedRateLimit('pw-reset:9.9.9.9', 5, 600)
    expect(calls).toEqual([['INCR', ['af:rl:pw-reset:9.9.9.9']], ['EXPIRE', ['af:rl:pw-reset:9.9.9.9', 600]]])
  })

  it('falls back to the in-process count when Redis never answers, within the timeout', async () => {
    vi.useFakeTimers()
    __setTcpRedisForTests({ call: () => new Promise(() => {}) })
    const p = consumeSharedRateLimit('signup:5.5.5.5', 5, 600)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(p).resolves.toEqual({ success: true, count: 1 })
  })

  it('with no Redis at all, still limits per instance', async () => {
    __setTcpRedisForTests(null)
    for (let i = 0; i < 3; i++) await consumeSharedRateLimit('pw-reset-sms:+15550001', 3, 3600)
    expect(await consumeSharedRateLimit('pw-reset-sms:+15550001', 3, 3600)).toEqual({ success: false, count: 4 })
  })
})
