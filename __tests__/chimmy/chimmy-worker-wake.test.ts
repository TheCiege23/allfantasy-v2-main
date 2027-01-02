// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { specialist } from '@/lib/ai/chimmySpecialist'

const http = vi.fn()
const payload = { text: 'A private draft note.' }
beforeEach(() => {
  vi.stubEnv('AI_FEATURES_ENABLED', 'true')
  vi.stubEnv('CHIMMY_ECONOMY', 'on')
  vi.stubGlobal('fetch', http)
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('sleeping Chimmy worker', () => {
  it('wakes it without private content and submits only once after a connection failure', async () => {
    http.mockRejectedValueOnce(new TypeError('connect timeout'))
      .mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(Response.json({ text: 'Ready' }))
    expect(await specialist('write', payload)).toEqual({ text: 'Ready' })
    expect(http).toHaveBeenCalledTimes(3)
    for (const [url, options] of http.mock.calls.slice(0, 2)) {
      expect(url.endsWith('/health')).toBe(true)
      expect(options.method).toBe('GET')
      expect(options.body).toBeUndefined()
    }
    expect(http.mock.calls[2][1]).toMatchObject({ method: 'POST', body: JSON.stringify(payload) })
  })
  it('does not retry a failed job, even if no response was received', async () => {
    http.mockResolvedValueOnce(new Response('{}')).mockRejectedValueOnce(new Error('interrupted'))
    expect(await specialist('extract', payload)).toBeNull()
    expect(http).toHaveBeenCalledTimes(2)
  })
  it('keeps busy or cancelled requests off the worker', async () => {
    http.mockResolvedValueOnce(new Response(null, { status: 503 }))
    expect(await specialist('rank', payload)).toBeNull()
    const stop = new AbortController()
    stop.abort()
    expect(await specialist('write', payload, stop.signal)).toBeNull()
    vi.stubEnv('AI_FEATURES_ENABLED', 'false')
    expect(await specialist('write', payload)).toBeNull()
    expect(http).toHaveBeenCalledTimes(1)
  })
})
