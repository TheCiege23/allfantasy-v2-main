// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/chimmy/tools/route'

const { session, gate } = vi.hoisted(() => ({ session: vi.fn(), gate: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/ai-protection/costGate', () => ({ aiCostGate: gate }))

function request(action: string, body: string, type = 'application/json', extra = {}) {
  return new Request('https://www.allfantasy.ai/api/chimmy/tools', {
    method: 'POST', body, headers: {
      'content-type': type, 'x-chimmy-tool': action, cookie: 'private=1', ...extra,
    },
  })
}
const upstream = vi.fn()
beforeEach(() => {
  vi.stubGlobal('fetch', upstream)
  session.mockResolvedValue({ user: { id: 'a' } })
  gate.mockResolvedValue(null)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('Chimmy tools boundary', () => {
  it('requires a signed-in user', async () => {
    session.mockResolvedValue(null)
    expect((await POST(request('speak', '{}'))).status).toBe(401)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('rejects unknown operations, cross-site requests, malformed payloads and oversized streams', async () => {
    for (const [req, status] of [
      [request('../other', '{}'), 400],
      [request('search', '{}', 'application/json', { 'sec-fetch-site': 'cross-site' }), 403],
      [request('search', '{"text":"test"}'), 400],
      [request('speak', JSON.stringify({ text: 'a'.repeat(301) })), 400],
      [request('ocr', 'pic', 'image/svg+xml'), 415],
      [request('transcribe', 'x'.repeat(5242881), 'audio/webm'), 413],
    ] as const) expect((await POST(req)).status).toBe(status)
    expect(gate).not.toHaveBeenCalled()
    expect(upstream).not.toHaveBeenCalled()
  })

  it('applies audio plan and rate gates before any model call', async () => {
    gate.mockResolvedValue(new Response(null, { status: 429 }))
    const req = request('transcribe', 'clip', 'audio/webm;codecs=opus')
    expect((await POST(req)).status).toBe(429)
    expect(gate).toHaveBeenCalledWith(req, 'chimmy_voice', 'a')
    expect(upstream).not.toHaveBeenCalled()
  })

  it('sends only the payload to a fixed private origin and never caches results', async () => {
    upstream.mockResolvedValue(Response.json({ text: 'Friday' }))
    const body = JSON.stringify({ text: 'When?', rules: ['Friday'] })
    const req = request('search', body)
    const result = await POST(req)
    expect(gate).toHaveBeenCalledWith(req, 'chimmy_tools', 'a')
    const [target, init] = upstream.mock.calls[0]
    expect(target).toBe('http://chimmy-inference.railway.internal:8080/search')
    expect(init.redirect).toBe('error')
    expect(new Headers(init.headers).has('cookie')).toBe(false)
    expect(new TextDecoder().decode(init.body)).toBe(body)
    expect(result.headers.get('cache-control')).toContain('no-store')
    expect(await result.json()).toEqual({ text: 'Friday' })
  })

  it('does not expose private error details or retry elsewhere', async () => {
    upstream.mockResolvedValue(new Response('internal', { status: 500 }))
    const result = await POST(request('ocr', 'photo', 'image/png'))
    expect(result.status).toBe(503)
    expect(await result.text()).toBe('')
    expect(upstream).toHaveBeenCalledOnce()
  })
})
