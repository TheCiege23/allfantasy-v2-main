import { afterEach, describe, expect, it, vi } from 'vitest'

const next = vi.hoisted(() => ({ after: vi.fn() }))
vi.mock('next/server', () => ({ after: next.after }))
import { afterResponse } from '@/lib/core-app/afterResponse'

afterEach(() => next.after.mockReset())

describe('afterResponse', () => {
  it('inside a request, leaves the job for after the response', async () => {
    const job = vi.fn()
    afterResponse(job)
    expect(job).not.toHaveBeenCalled()
    await next.after.mock.calls[0]![0]()
    expect(job).toHaveBeenCalledTimes(1)
  })

  it('outside a request there is no response to wait for, so it runs now', () => {
    next.after.mockImplementation(() => { throw new Error('outside a request scope') })
    const job = vi.fn()
    afterResponse(job)
    expect(job).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['throws', () => { throw new Error('no') }],
    ['rejects', async () => { throw new Error('no') }],
  ])('a job that %s harms nobody, in a request or out of one', async (_name, job) => {
    afterResponse(job)
    await expect(next.after.mock.calls[0]![0]()).resolves.toBeUndefined()
    next.after.mockImplementation(() => { throw new Error('outside a request scope') })
    expect(() => afterResponse(job)).not.toThrow()
    await new Promise((r) => setTimeout(r, 5)) // An unhandled rejection would fail the run.
  })
})
