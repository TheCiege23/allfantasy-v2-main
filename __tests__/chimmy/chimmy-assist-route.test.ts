// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from '@/app/api/chimmy/assist/route'
const { getSession, gate, worker, art, log } = vi.hoisted(() => ({
  getSession: vi.fn(), gate: vi.fn(), worker: vi.fn(), art: vi.fn(), log: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: getSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/ai-protection/costGate', () => ({ aiCostGate: gate }))
vi.mock('@/lib/ai/chimmySpecialist', () => ({ specialist: worker }))
vi.mock('@/lib/ai/chimmyArt', () => ({ artPrompt: () => 'fixed mascot', makeEmblem: art }))
vi.mock('@/lib/telemetry/llm-usage', () => ({ recordLlmCall: log }))

const request = (body: unknown, site = 'same-origin') => new Request('https://example.test/api/chimmy/assist', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-chimmy-tool': 'assist', 'sec-fetch-site': site },
  body: JSON.stringify(body),
})
beforeEach(() => {
  vi.stubEnv('HF_TOKEN', '')
  vi.stubEnv('AI_FEATURES_ENABLED', 'true')
  vi.stubEnv('CHIMMY_ECONOMY', 'on')
  getSession.mockResolvedValue({ user: { id: 'reader' } })
  gate.mockResolvedValue(null)
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

describe('Chimmy assist', () => {
  it('checks session, same-site requests, allowed tasks, input size and contact details before inference', async () => {
    const payload = { task: 'summary', text: 'Welcome to the league' }
    getSession.mockResolvedValueOnce(null)
    expect((await POST(request(payload))).status).toBe(401)
    expect((await POST(request(payload, 'cross-site'))).status).toBe(403)
    for (const data of [{ task: 'send' }, { text: 'x'.repeat(13000) }, { text: 'me@example.org' }]) {
      expect((await POST(request({ ...payload, ...data }))).status).toBe(400)
    }
    expect(gate).not.toHaveBeenCalled()
    expect(worker).not.toHaveBeenCalled()
  })
  it('does not reserve an image allowance without credentials or call the worker when disabled', async () => {
    expect(await (await GET()).json()).toEqual({ artwork: false })
    expect((await POST(request({ task: 'art', color: 0, animal: 0 }))).status).toBe(503)
    vi.stubEnv('CHIMMY_ECONOMY', 'off')
    expect((await POST(request({ task: 'health', text: 'Stable' }))).status).toBe(503)
    expect(gate).not.toHaveBeenCalled()
    expect(art).not.toHaveBeenCalled()
    expect(worker).not.toHaveBeenCalled()
  })
  it('enforces feature gates with the signed-in reader and returns a private draft', async () => {
    gate.mockResolvedValueOnce(new Response(null, { status: 429 }))
    const body = { task: 'draft', userId: 'other', text: 'A receiver adds depth' }
    expect((await POST(request(body))).status).toBe(429)
    expect(gate).toHaveBeenCalledWith(expect.anything(), 'draft_ai', 'reader')
    expect(worker).not.toHaveBeenCalled()
    worker.mockResolvedValueOnce({ text: 'A receiver adds depth.' })
    const answer = await POST(request(body))
    expect(answer.headers.get('cache-control')).toContain('no-store')
    expect(await answer.json()).toEqual({ text: 'A receiver adds depth.' })
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ provider: 'railway', userId: 'reader', ok: true }))
    worker.mockResolvedValueOnce({ text: 'He scored 4 points.' })
    expect((await POST(request({ ...body, text: 'He scored 40 points.' }))).status).toBe(503)
  })
  it('only returns import candidates found in submitted notes', async () => {
    const item = { label: 'league name', text: 'Coastal League' }
    worker.mockResolvedValueOnce({ entities: [item, { ...item, text: 'Different League' }, { ...item, label: 'owner' }] })
    const response = await POST(request({ task: 'extract', text: 'Coastal League' }))
    expect(await response.json()).toEqual({ entities: [item] })
  })
})
