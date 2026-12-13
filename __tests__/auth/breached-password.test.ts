import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isPasswordBreached } from '@/lib/auth/breachedPassword'

/** Work order 2026-12-12 §7.7: k-anonymity breach lookup that only ever sends a 5-char prefix. */
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex').toUpperCase()
const pw = 'correcthorse1'
const h = sha1(pw)

beforeEach(() => { process.env.BREACHED_PASSWORD_CHECK_DISABLED = 'false' })
afterEach(() => { process.env.BREACHED_PASSWORD_CHECK_DISABLED = 'true' })

describe('isPasswordBreached', () => {
  it('sends only the 5-character hash prefix, padded, and matches the suffix locally', async () => {
    const fetchImpl = vi.fn(async () => new Response(`0000000000000000000000000000000000A:0\r\n${h.slice(5)}:42\r\n`))
    expect(await isPasswordBreached(pw, fetchImpl)).toBe(true)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`)
    expect(url).not.toContain(h.slice(5))
    expect(url).not.toContain(pw)
    expect((init.headers as Record<string, string>)['Add-Padding']).toBe('true')
  })

  it('a padding row with count 0 is not a breach', async () => {
    const fetchImpl = vi.fn(async () => new Response(`${h.slice(5)}:0\r\n`))
    expect(await isPasswordBreached(pw, fetchImpl)).toBe(false)
  })

  it('fails open on an error, a non-200 or a timeout, and when switched off', async () => {
    expect(await isPasswordBreached(pw, async () => { throw new Error('down') })).toBe(false)
    expect(await isPasswordBreached(pw, async () => new Response('', { status: 503 }))).toBe(false)
    vi.useFakeTimers()
    const hang = isPasswordBreached(pw, (_u, init) => new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(new Error('abort')))))
    await vi.advanceTimersByTimeAsync(2000)
    expect(await hang).toBe(false)
    vi.useRealTimers()
    process.env.BREACHED_PASSWORD_CHECK_DISABLED = 'true'
    const never = vi.fn()
    expect(await isPasswordBreached(pw, never as never)).toBe(false)
    expect(never).not.toHaveBeenCalled()
  })
})
