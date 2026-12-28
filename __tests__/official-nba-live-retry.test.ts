import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { fetchOfficialNbaSchedule } from '@/lib/workers/providers/officialNbaLive'

const dropped = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
const fetchMock = vi.fn()

/** Settles the call while the pause between the two tries runs on the fake clock. */
async function outcome() {
  const settled = fetchOfficialNbaSchedule().then(value => ({ value }), (error: Error) => ({ error: error.message }))
  await vi.advanceTimersByTimeAsync(1000)
  return settled
}

describe('official NBA feed: a dropped connection', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is asked once more, and the second answer is used', async () => {
    fetchMock.mockRejectedValueOnce(dropped()).mockResolvedValueOnce(new Response('{"ok":1}'))
    expect(await outcome()).toEqual({ value: { ok: 1 } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('fails after the second drop, and names the cause', async () => {
    fetchMock.mockImplementation(async () => { throw dropped() })
    expect(await outcome()).toEqual({ error: 'OFFICIAL_NBA_NETWORK_ECONNRESET' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not ask again after a refusal', async () => {
    fetchMock.mockImplementation(async () => new Response('no', { status: 403 }))
    expect(await outcome()).toEqual({ error: 'OFFICIAL_NBA_HTTP_403' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not ask again once the time is used up', async () => {
    const expired = new AbortController()
    expired.abort(new DOMException('timed out', 'TimeoutError'))
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(expired.signal)
    fetchMock.mockImplementation(async () => { throw expired.signal.reason })
    expect(await outcome()).toEqual({ error: 'timed out' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
