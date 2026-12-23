// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
import { reuseSleeperReads, type SleeperRead } from '@/lib/league-history/sleeperH2HService'

describe('reuseSleeperReads', () => {
  it('asks once per path, also for reads started together', async () => {
    const source = vi.fn(async (path: string) => ({ path }))
    const read = reuseSleeperReads(source as unknown as SleeperRead)
    const [first, second] = await Promise.all([read('/a'), read('/a')])
    expect(second).toBe(first)
    await read('/a')
    await read('/b')
    expect(source.mock.calls.map(([path]) => path)).toEqual(['/a', '/b'])
  })

  it('does not keep a failed read', async () => {
    const source = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce([1])
    const read = reuseSleeperReads(source as unknown as SleeperRead)
    expect(await read('/a')).toBeNull()
    expect(await read('/a')).toEqual([1])
    expect(source).toHaveBeenCalledTimes(2)
  })
})
