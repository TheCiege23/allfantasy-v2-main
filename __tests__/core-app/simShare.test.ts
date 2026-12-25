// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { __resetSimShareForTests, sharedRun } from '@/lib/core-app/simShare'

function gate<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((a, b) => {
    resolve = a
    reject = b
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.useFakeTimers()
  __resetSimShareForTests()
})
afterEach(() => vi.useRealTimers())

describe('sharedRun', () => {
  it('🛑 starts one run for everyone who asks while it is going', async () => {
    const g = gate<number>()
    const start = vi.fn(() => g.promise)
    const asked = [sharedRun('a', start), sharedRun('a', start), sharedRun('a', start)]
    g.resolve(7)
    await expect(Promise.all(asked)).resolves.toEqual([7, 7, 7])
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('never answers one question with another', async () => {
    const answers = await Promise.all([sharedRun('a', async () => 1), sharedRun('b', async () => 2)])
    expect(answers).toEqual([1, 2])
  })

  it('🛑 hands a finished run to a page that is just behind, then lets it go', async () => {
    const start = vi.fn(async () => 1)
    await sharedRun('a', start)
    await vi.advanceTimersByTimeAsync(59_000)
    await sharedRun('a', start)
    expect(start).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2_000)
    await sharedRun('a', start)
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('keeps a long run shared for as long as it takes', async () => {
    const g = gate<number>()
    const start = vi.fn(() => g.promise)
    void sharedRun('a', start)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    const late = sharedRun('a', start)
    g.resolve(1)
    await expect(late).resolves.toBe(1)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('🛑 tells everyone about a failure, and does not keep it', async () => {
    const g = gate<number>()
    const start = vi.fn(() => g.promise)
    const asked = [sharedRun('a', start), sharedRun('a', start)]
    g.reject(new Error('boom'))
    const seen = await Promise.allSettled(asked)
    expect(seen.map((s) => s.status)).toEqual(['rejected', 'rejected'])
    await expect(sharedRun('a', async () => 2)).resolves.toBe(2)
  })
})
