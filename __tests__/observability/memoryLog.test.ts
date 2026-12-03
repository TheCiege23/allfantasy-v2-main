import { afterEach, describe, expect, it, vi } from 'vitest'
import { startMemoryLog } from '@/lib/observability/memoryLog'

const g = globalThis as typeof globalThis & { __afMemoryLogTimer?: ReturnType<typeof setInterval> }

describe('startMemoryLog', () => {
  afterEach(() => {
    if (g.__afMemoryLogTimer) clearInterval(g.__afMemoryLogTimer)
    delete g.__afMemoryLogTimer
    vi.restoreAllMocks()
  })

  it('logs one [mem] breakdown immediately, splitting heap from native memory', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    await startMemoryLog(60_000)
    const lines = spy.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[mem]'))
    expect(lines).toHaveLength(1)
    for (const field of ['rssMb=', 'heapUsedMb=', 'externalMb=', 'arrayBuffersMb=', 'heapLimitMb=']) {
      expect(lines[0]).toContain(field)
    }
  })

  it('starts only one timer even when called again (hot reload, double register)', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    await startMemoryLog(60_000)
    const first = g.__afMemoryLogTimer
    await startMemoryLog(60_000)
    expect(g.__afMemoryLogTimer).toBe(first)
    expect(spy.mock.calls.filter((c) => String(c[0]).startsWith('[mem]'))).toHaveLength(1)
  })
})
