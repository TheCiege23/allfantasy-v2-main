import { describe, expect, it, vi } from 'vitest'

const xai = vi.hoisted(() => ({ xaiResponsesJson: vi.fn(), parseTextFromXaiResponse: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/xai-client', () => xai)
vi.mock('@/lib/player-identity/resolveNewsPlayer', () => ({ buildNewsPlayerIndex: vi.fn(async () => ({})) }))

import { runXNewsIngestion } from '@/lib/workers/x-news-ingestion'

/**
 * From 2026-09-16 the X news job wrote nothing while every run recorded success: a refused xAI call
 * returned [] and read as "no news" (work order 2026-12-12 §2e). A refusal must reach the run's errors.
 */
describe('runXNewsIngestion — a failed search is an error, not an empty result', () => {
  it('records a refused xAI call with its HTTP status and no secret', async () => {
    xai.xaiResponsesJson.mockResolvedValue({ ok: false, status: 503, details: 'xAI provider unavailable. Set XAI_API_KEY.' })
    const out = await runXNewsIngestion(['nfl'])
    expect(out.fetched).toBe(0)
    expect(out.errors.length).toBeGreaterThan(0)
    expect(out.errors[0]).toMatch(/nfl: xAI search failed \(HTTP 503\)/)
  })

  it.each([401, 403])('stops a refused pass at HTTP %i and retries on the next fire', async status => {
    xai.xaiResponsesJson.mockClear().mockResolvedValue({ ok: false, status, details: 'private provider text' })
    const result = await runXNewsIngestion(['nfl', 'nba'])
    expect(xai.xaiResponsesJson).toHaveBeenCalledTimes(1)
    expect(result.errors).toEqual([`nfl: xAI search failed (HTTP ${status}): provider access denied`])
    expect(result.deferredQueries).toBeGreaterThan(0)
    await runXNewsIngestion(['nfl'])
    expect(xai.xaiResponsesJson).toHaveBeenCalledTimes(2)
  })

  it('records an answer with no text output', async () => {
    xai.xaiResponsesJson.mockResolvedValue({ ok: true, status: 200, json: {} })
    xai.parseTextFromXaiResponse.mockReturnValue('')
    const out = await runXNewsIngestion(['nfl'])
    expect(out.errors[0]).toMatch(/no text output/)
  })
})
